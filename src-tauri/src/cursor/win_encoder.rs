use super::CursorRgbaFrame;

fn validate_frame(frame: &CursorRgbaFrame) -> Result<(usize, usize, u16, u16), String> {
    let w = frame.width as usize;
    let h = frame.height as usize;
    if w == 0 || h == 0 || w > 256 || h > 256 {
        return Err(format!("invalid cursor frame dimensions: {}x{}", w, h));
    }
    let expected_len = w * h * 4;
    if frame.rgba.len() != expected_len {
        return Err(format!(
            "cursor RGBA length mismatch: expected {expected_len}, got {}",
            frame.rgba.len()
        ));
    }
    let hx = frame.hotspot_x.min(frame.width.saturating_sub(1));
    let hy = frame.hotspot_y.min(frame.height.saturating_sub(1));
    Ok((w, h, hx, hy))
}

fn encode_dib_payload(frame: &CursorRgbaFrame) -> Result<Vec<u8>, String> {
    let (w, h, _, _) = validate_frame(frame)?;
    let xor_len = w * h * 4;
    let and_row_stride = w.div_ceil(32) * 4;
    let and_len = and_row_stride * h;
    let total = 40 + xor_len + and_len;
    let mut out = Vec::with_capacity(total);

    // BITMAPINFOHEADER (40 bytes)
    out.extend_from_slice(&40u32.to_le_bytes()); // biSize
    out.extend_from_slice(&(w as i32).to_le_bytes()); // biWidth
    out.extend_from_slice(&((h * 2) as i32).to_le_bytes()); // biHeight (XOR + AND)
    out.extend_from_slice(&1u16.to_le_bytes()); // biPlanes
    out.extend_from_slice(&32u16.to_le_bytes()); // biBitCount
    out.extend_from_slice(&0u32.to_le_bytes()); // biCompression = BI_RGB
    out.extend_from_slice(&((xor_len + and_len) as u32).to_le_bytes()); // biSizeImage
    out.extend_from_slice(&0i32.to_le_bytes()); // biXPelsPerMeter
    out.extend_from_slice(&0i32.to_le_bytes()); // biYPelsPerMeter
    out.extend_from_slice(&0u32.to_le_bytes()); // biClrUsed
    out.extend_from_slice(&0u32.to_le_bytes()); // biClrImportant

    // Bottom-up BGRA XOR mask
    for y in (0..h).rev() {
        let row = &frame.rgba[(y * w * 4)..((y + 1) * w * 4)];
        for px in row.chunks_exact(4) {
            out.push(px[2]); // B
            out.push(px[1]); // G
            out.push(px[0]); // R
            out.push(px[3]); // A
        }
    }

    // Bottom-up 1bpp AND mask (1 = transparent when alpha == 0)
    for y in (0..h).rev() {
        let mut row_bytes = vec![0u8; and_row_stride];
        let row = &frame.rgba[(y * w * 4)..((y + 1) * w * 4)];
        for (x, px) in row.chunks_exact(4).enumerate() {
            if px[3] == 0 {
                row_bytes[x / 8] |= 0x80u8 >> (x % 8);
            }
        }
        out.extend_from_slice(&row_bytes);
    }

    Ok(out)
}

pub fn encode_cur(frames: &[CursorRgbaFrame]) -> Result<Vec<u8>, String> {
    if frames.is_empty() || frames.len() > u16::MAX as usize {
        return Err("CUR requires at least 1 frame".into());
    }

    let mut payloads = Vec::with_capacity(frames.len());
    let mut metas = Vec::with_capacity(frames.len());
    for frame in frames {
        let meta = validate_frame(frame)?;
        let dib = encode_dib_payload(frame)?;
        metas.push(meta);
        payloads.push(dib);
    }

    let dir_size = 6 + frames.len() * 16;
    let total_bytes: usize = dir_size + payloads.iter().map(Vec::len).sum::<usize>();
    let mut out = Vec::with_capacity(total_bytes);

    // ICONDIR
    out.extend_from_slice(&0u16.to_le_bytes()); // idReserved
    out.extend_from_slice(&2u16.to_le_bytes()); // idType = 2 (.CUR)
    out.extend_from_slice(&(frames.len() as u16).to_le_bytes()); // idCount

    let mut offset = dir_size as u32;
    for ((w, h, hx, hy), dib) in metas.iter().zip(payloads.iter()) {
        out.push(if *w >= 256 { 0 } else { *w as u8 });
        out.push(if *h >= 256 { 0 } else { *h as u8 });
        out.push(0); // bColorCount
        out.push(0); // bReserved
        out.extend_from_slice(&hx.to_le_bytes());
        out.extend_from_slice(&hy.to_le_bytes());
        out.extend_from_slice(&(dib.len() as u32).to_le_bytes());
        out.extend_from_slice(&offset.to_le_bytes());
        offset += dib.len() as u32;
    }

    for dib in payloads {
        out.extend_from_slice(&dib);
    }
    Ok(out)
}

pub fn encode_ani(frames: &[CursorRgbaFrame], jif_rate: u32) -> Result<Vec<u8>, String> {
    if frames.is_empty() {
        return Err("ANI requires at least 1 frame".into());
    }
    let mut icon_chunks = Vec::new();
    for frame in frames {
        let cur = encode_cur(std::slice::from_ref(frame))?;
        icon_chunks.extend_from_slice(b"icon");
        icon_chunks.extend_from_slice(&(cur.len() as u32).to_le_bytes());
        icon_chunks.extend_from_slice(&cur);
        if cur.len() % 2 == 1 {
            icon_chunks.push(0);
        }
    }

    // LIST 'fram' chunk payload = "fram" + icon chunks
    let list_payload_len = 4 + icon_chunks.len();

    // anih chunk (36 bytes)
    let mut anih = Vec::with_capacity(36);
    anih.extend_from_slice(&36u32.to_le_bytes()); // cbSizeof
    anih.extend_from_slice(&(frames.len() as u32).to_le_bytes()); // cFrames
    anih.extend_from_slice(&(frames.len() as u32).to_le_bytes()); // cSteps
    anih.extend_from_slice(&0u32.to_le_bytes()); // cx
    anih.extend_from_slice(&0u32.to_le_bytes()); // cy
    anih.extend_from_slice(&32u32.to_le_bytes()); // cBitCount
    anih.extend_from_slice(&1u32.to_le_bytes()); // cPlanes
    anih.extend_from_slice(&jif_rate.max(1).to_le_bytes()); // JifRate (1/60s ticks)
    anih.extend_from_slice(&1u32.to_le_bytes()); // flags = AF_ICON

    // RIFF payload = "ACON" (4) + ("anih" + len + 36) + ("LIST" + len + list_payload)
    let riff_payload_len = 4 + (8 + anih.len()) + (8 + list_payload_len);
    let mut out = Vec::with_capacity(8 + riff_payload_len);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(riff_payload_len as u32).to_le_bytes());
    out.extend_from_slice(b"ACON");

    out.extend_from_slice(b"anih");
    out.extend_from_slice(&(anih.len() as u32).to_le_bytes());
    out.extend_from_slice(&anih);

    out.extend_from_slice(b"LIST");
    out.extend_from_slice(&(list_payload_len as u32).to_le_bytes());
    out.extend_from_slice(b"fram");
    out.extend_from_slice(&icon_chunks);

    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_frame(w: u16, h: u16, hx: u16, hy: u16) -> CursorRgbaFrame {
        let mut rgba = vec![0u8; w as usize * h as usize * 4];
        // Set top-left pixel opaque warm yellow
        rgba[0] = 250;
        rgba[1] = 210;
        rgba[2] = 110;
        rgba[3] = 255;
        CursorRgbaFrame {
            width: w,
            height: h,
            hotspot_x: hx,
            hotspot_y: hy,
            rgba,
        }
    }

    #[test]
    fn encodes_valid_cur_header_hotspot_and_masks() {
        let cur = encode_cur(&[sample_frame(32, 32, 3, 5)]).expect("cur encoding succeeds");
        assert_eq!(&cur[0..6], &[0, 0, 2, 0, 1, 0]);
        assert_eq!(cur[6], 32);
        assert_eq!(cur[7], 32);
        assert_eq!(u16::from_le_bytes([cur[10], cur[11]]), 3);
        assert_eq!(u16::from_le_bytes([cur[12], cur[13]]), 5);
        let img_size = u32::from_le_bytes([cur[14], cur[15], cur[16], cur[17]]) as usize;
        let offset = u32::from_le_bytes([cur[18], cur[19], cur[20], cur[21]]) as usize;
        assert_eq!(offset, 22);
        assert_eq!(cur.len(), offset + img_size);
        // BITMAPINFOHEADER doubled height = 64
        assert_eq!(i32::from_le_bytes([cur[30], cur[31], cur[32], cur[33]]), 64);
    }

    #[test]
    fn encodes_valid_ani_riff_structure() {
        let frames = vec![sample_frame(32, 32, 2, 2), sample_frame(32, 32, 2, 2)];
        let ani = encode_ani(&frames, 10).expect("ani encoding succeeds");
        assert_eq!(&ani[0..4], b"RIFF");
        assert_eq!(&ani[8..12], b"ACON");
        assert_eq!(&ani[12..16], b"anih");
        let riff_len = u32::from_le_bytes([ani[4], ani[5], ani[6], ani[7]]) as usize;
        assert_eq!(riff_len + 8, ani.len());
    }
}
