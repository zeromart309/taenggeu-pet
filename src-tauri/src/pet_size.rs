use crate::{config, emit_settings, platform::window_dimensions, AppState};
use tauri::{LogicalSize, Manager, PhysicalPosition, WebviewWindow};

#[derive(serde::Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub enum Resize {
    Preview,
    Commit,
    Restore,
    Preset,
}

// Logical distances to each work-area edge from the fixed top-left corner.
fn bounds(window: &WebviewWindow) -> Result<[f64; 4], String> {
    #[cfg(target_os = "macos")]
    {
        crate::platform::macos_window::resize_bounds(window).ok_or("Missing screen".into())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let monitor = window
            .current_monitor()
            .map_err(|e| e.to_string())?
            .ok_or("Missing screen")?;
        let area = monitor.work_area();
        let (position, size) = if area.size.width == 0 || area.size.height == 0 {
            (*monitor.position(), *monitor.size())
        } else {
            (area.position, area.size)
        };
        let origin = window.outer_position().map_err(|e| e.to_string())?;
        let dpi = monitor.scale_factor();
        let x = (position.x - origin.x) as f64;
        let y = (position.y - origin.y) as f64;
        Ok([
            x / dpi,
            y / dpi,
            (x + size.width as f64) / dpi,
            (y + size.height as f64) / dpi,
        ])
    }
}

fn fit(
    layout: &str,
    scale: f64,
    [left, top, right, bottom]: [f64; 4],
    movable: bool,
) -> (f64, f64, f64) {
    let (w, h) = window_dimensions(layout, 1.0);
    let (max_w, max_h) = if movable {
        (right - left, bottom - top)
    } else {
        (right, bottom)
    };
    let limit = (max_w / w).min(max_h / h);
    let scale = config::clamp_scale(scale.min((limit * 100.).floor() / 100.));
    let (w, h) = window_dimensions(layout, scale);
    if movable {
        (
            scale,
            0f64.min(right - w).max(left),
            0f64.min(bottom - h).max(top),
        )
    } else {
        (scale, 0., 0.)
    }
}

#[tauri::command]
pub fn size_pet(window: WebviewWindow, scale: f64, mode: Resize) -> Result<f64, String> {
    if window.label() != "main" || !scale.is_finite() {
        return Err("Invalid resize".into());
    }
    let app = window.app_handle();
    let state = app.state::<AppState>();
    let (layout, saved, locked) = {
        let settings = state.settings.lock().map_err(|_| "settings lock")?;
        (
            settings.keyboard_layout.clone(),
            settings.scale,
            settings.position_locked,
        )
    };
    let (value, dx, dy) = if mode == Resize::Restore {
        (saved, 0., 0.)
    } else {
        fit(
            &layout,
            scale,
            bounds(&window)?,
            mode == Resize::Preset && !locked,
        )
    };
    let resize = |factor| {
        let (width, height) = window_dimensions(&layout, factor);
        window
            .set_size(LogicalSize::new(width, height))
            .map_err(|e| e.to_string())
    };
    if mode == Resize::Preview || mode == Resize::Restore {
        resize(value)?;
        return Ok(value);
    }
    let origin = window.outer_position().map_err(|e| e.to_string())?;
    let dpi = window.scale_factor().map_err(|e| e.to_string())?;
    let position = PhysicalPosition::new(
        origin.x + (dx * dpi).round() as i32,
        origin.y + (dy * dpi).round() as i32,
    );
    let commit = || {
        resize(value)?;
        if position != origin {
            window.set_position(position).map_err(|e| e.to_string())?;
        }
        let mut guard = state.settings.lock().map_err(|_| "settings lock")?;
        let mut next = guard.clone();
        next.scale = value;
        if !next.position_locked {
            next.x = Some(position.x);
            next.y = Some(position.y);
        }
        config::save_settings(app, &next)?;
        *guard = next.clone();
        drop(guard);
        emit_settings(app, &next);
        Ok(value)
    };
    commit().inspect_err(|_| {
        let _ = resize(saved);
        let _ = window.set_position(origin);
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn smallest_window_preserves_the_layout_ratio() {
        assert_eq!(window_dimensions("65", 0.4), (168., 176.));
        assert_eq!(window_dimensions("75", 0.4), (184., 180.));
        assert_eq!(window_dimensions("108", 0.4), (216., 182.));
    }
    #[test]
    fn fixed_corner_and_preset_edges() {
        let edges = [-800., -500., 448., 458.];
        assert_eq!(fit("65", 1.5, edges, false), (1.04, 0., 0.));
        assert_eq!(fit("65", 1.5, edges, true), (1.5, -182., -202.));
        assert_eq!(fit("108", 0.5, edges, false), (0.5, 0., 0.));
        assert_eq!(fit("75", 0.2, edges, false), (0.4, 0., 0.));
    }
}
