#[cfg(target_os = "macos")]
pub mod macos_window;
#[cfg(windows)]
pub mod windows_display;

pub const BASE_WIDTH_65: f64 = 420.0;
pub const BASE_HEIGHT_65: f64 = 440.0;
pub const BASE_WIDTH_75: f64 = 460.0;
pub const BASE_HEIGHT_75: f64 = 450.0;
pub const BASE_WIDTH_108: f64 = 540.0;
pub const BASE_HEIGHT_108: f64 = 456.0;

pub fn window_dimensions(layout: &str, scale: f64) -> (f64, f64) {
    let (bw, bh) = match layout {
        "108" => (BASE_WIDTH_108, BASE_HEIGHT_108),
        "75" => (BASE_WIDTH_75, BASE_HEIGHT_75),
        _ => (BASE_WIDTH_65, BASE_HEIGHT_65),
    };
    let s = scale.clamp(0.4, 1.6);
    ((bw * s).round().max(180.0), (bh * s).round().max(180.0))
}

/// Clamps dragged pet coordinates against virtual display bounds while allowing partial edge peeking
/// without ever losing the grabbable center off-screen.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn clamp_pet_drag_position(
    x: i32,
    y: i32,
    win_w: i32,
    win_h: i32,
    v_left: i32,
    v_top: i32,
    v_width: i32,
    v_height: i32,
) -> (i32, i32) {
    let v_right = v_left + v_width.max(320);
    let v_bottom = v_top + v_height.max(240);
    let top_headroom = ((win_h as f64) * 0.16).round() as i32;
    let side_margin = ((win_w as f64) * 0.25).round() as i32;
    let min_visible_h = ((win_h as f64) * 0.56).round() as i32;

    let min_x = v_left - side_margin;
    let max_x = (v_right - win_w + side_margin).max(min_x);
    let min_y = v_top - top_headroom;
    let max_y = (v_bottom - min_visible_h).max(min_y);
    (x.clamp(min_x, max_x), y.clamp(min_y, max_y))
}
