use super::{BakedCursorPack, CursorRgbaFrame};
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use std::io::Cursor;

fn encode_rgba_to_png(frame: &CursorRgbaFrame) -> Result<Vec<u8>, String> {
    if frame.width == 0 || frame.height == 0 {
        return Err("empty cursor frame".into());
    }
    let expected = frame.width as usize * frame.height as usize * 4;
    if frame.rgba.len() != expected {
        return Err("cursor frame RGBA size mismatch".into());
    }
    let mut out = Cursor::new(Vec::new());
    {
        let mut encoder = png::Encoder::new(&mut out, frame.width as u32, frame.height as u32);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().map_err(|e| e.to_string())?;
        writer
            .write_image_data(&frame.rgba)
            .map_err(|e| e.to_string())?;
    }
    Ok(out.into_inner())
}

fn escape_xml(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn sanitize_identifier(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    cleaned.trim_matches('-').to_string()
}

fn append_cursor_dict(
    xml: &mut String,
    key: &str,
    frames: &[CursorRgbaFrame],
    points_size: f64,
    frame_duration: f64,
) -> Result<(), String> {
    let Some(first) = frames.first() else {
        return Err(format!("missing cursor frames for {key}"));
    };
    let png_bytes = if frames.len() == 1 {
        encode_rgba_to_png(first)?
    } else {
        // Mousecape stores multi-frame animations vertically stacked inside one image.
        let w = first.width as usize;
        let h = first.height as usize;
        let mut stacked = Vec::with_capacity(w * h * frames.len() * 4);
        for frame in frames {
            if frame.width as usize != w || frame.height as usize != h {
                return Err("animated cape frames must share dimensions".into());
            }
            stacked.extend_from_slice(&frame.rgba);
        }
        encode_rgba_to_png(&CursorRgbaFrame {
            width: first.width,
            height: first.height.saturating_mul(frames.len() as u16),
            hotspot_x: first.hotspot_x,
            hotspot_y: first.hotspot_y,
            rgba: stacked,
        })?
    };

    let scale = points_size / f64::from(first.width.max(1));
    let hx = (f64::from(first.hotspot_x) * scale).clamp(0.0, points_size - 1.0);
    let hy = (f64::from(first.hotspot_y) * scale).clamp(0.0, points_size - 1.0);
    let encoded = BASE64.encode(png_bytes);

    xml.push_str(&format!(
        "        <key>{}</key>\n        <dict>\n",
        escape_xml(key)
    ));
    xml.push_str(&format!(
        "            <key>FrameCount</key>\n            <integer>{}</integer>\n",
        frames.len()
    ));
    xml.push_str(&format!(
        "            <key>FrameDuration</key>\n            <real>{:.3}</real>\n",
        frame_duration
    ));
    xml.push_str(&format!(
        "            <key>HotSpotX</key>\n            <real>{:.2}</real>\n",
        hx
    ));
    xml.push_str(&format!(
        "            <key>HotSpotY</key>\n            <real>{:.2}</real>\n",
        hy
    ));
    xml.push_str(&format!(
        "            <key>PointsHigh</key>\n            <real>{:.1}</real>\n",
        points_size
    ));
    xml.push_str(&format!(
        "            <key>PointsWide</key>\n            <real>{:.1}</real>\n",
        points_size
    ));
    xml.push_str("            <key>Representations</key>\n            <array>\n");
    xml.push_str(&format!("                <data>{encoded}</data>\n"));
    xml.push_str("            </array>\n        </dict>\n");
    Ok(())
}

pub fn build_cape_bytes(pack: &BakedCursorPack) -> Result<Vec<u8>, String> {
    let points = f64::from(pack.size.clamp(24, 64));
    let id_suffix = sanitize_identifier(&pack.name);
    let identifier = if id_suffix.is_empty() {
        "com.taenggeu.pet.cursor".to_string()
    } else {
        format!("com.taenggeu.pet.cursor.{id_suffix}")
    };

    let mut xml = String::from(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
         <!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n\
         <plist version=\"1.0\">\n<dict>\n",
    );
    xml.push_str("    <key>Author</key>\n    <string>TaenggeuPet</string>\n");
    xml.push_str(&format!(
        "    <key>CapeName</key>\n    <string>{}</string>\n",
        escape_xml(&pack.name)
    ));
    xml.push_str("    <key>CapeVersion</key>\n    <real>1.0</real>\n");
    xml.push_str("    <key>Cloud</key>\n    <false/>\n");
    xml.push_str(&format!("    <key>Cursors</key>\n    <dict>\n"));

    let arrow = pack.arrow_frames.get(..1).ok_or("missing arrow cursor")?;
    let hand = pack.hand_frames.get(..1).ok_or("missing link cursor")?;
    for (key, frames) in [
        ("com.apple.coregraphics.Arrow", arrow),
        ("com.apple.coregraphics.ArrowS", arrow),
        ("com.apple.cursor.13", hand),
        ("com.apple.coregraphics.Wait", pack.wait_frames.as_slice()),
        // NSCursor's busyButClickableCursor reports CoreCursor type 4.
        ("com.apple.cursor.4", pack.app_starting_frames.as_slice()),
        (
            "com.apple.coregraphics.IBeam",
            pack.text_frames.get(..1).unwrap_or_default(),
        ),
        (
            "com.apple.coregraphics.IBeamS",
            pack.text_frames.get(..1).unwrap_or_default(),
        ),
    ] {
        if !frames.is_empty() {
            append_cursor_dict(&mut xml, key, frames, points, 0.16)?;
        }
    }

    xml.push_str("    </dict>\n");
    xml.push_str("    <key>HiDPI</key>\n    <true/>\n");
    xml.push_str(&format!(
        "    <key>Identifier</key>\n    <string>{}</string>\n",
        escape_xml(&identifier)
    ));
    xml.push_str("    <key>MinimumVersion</key>\n    <real>2.0</real>\n");
    xml.push_str("    <key>Version</key>\n    <real>2.0</real>\n");
    xml.push_str("</dict>\n</plist>\n");

    Ok(xml.into_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_valid_mousecape_plist_with_arrow_and_wait() {
        let frame = CursorRgbaFrame {
            width: 32,
            height: 32,
            hotspot_x: 2,
            hotspot_y: 2,
            rgba: vec![255u8; 32 * 32 * 4],
        };
        let pack = BakedCursorPack {
            signature: "test".into(),
            name: "Taenggeu & Fresh".into(),
            size: 36,
            #[cfg(target_os = "macos")]
            companion_idle_png: Vec::new(),
            #[cfg(target_os = "macos")]
            companion_pressed_png: Vec::new(),
            #[cfg(target_os = "macos")]
            companion_typing_png: Vec::new(),
            arrow_frames: vec![frame.clone()],
            hand_frames: vec![frame.clone()],
            wait_frames: vec![frame.clone(), frame.clone()],
            app_starting_frames: vec![frame.clone(), frame.clone()],
            text_frames: vec![frame],
        };
        let bytes = build_cape_bytes(&pack).expect("cape plist generated");
        let text = String::from_utf8(bytes).expect("utf8 plist");
        assert!(text.contains("Taenggeu &amp; Fresh"));
        assert!(text.contains("com.apple.coregraphics.Arrow"));
        assert!(text.contains("com.apple.cursor.13"));
        assert!(text.contains("com.apple.coregraphics.Wait"));
        assert!(text.contains("com.apple.coregraphics.ArrowS"));
        assert!(text.contains("com.apple.cursor.4"));
        assert!(text.contains("com.apple.coregraphics.IBeamS"));
        assert!(text.contains("<integer>2</integer>"));
    }
}
