#[cfg(any(windows, test))]
use tauri::PhysicalPosition as Pos;

#[derive(serde::Deserialize)]
#[cfg_attr(not(any(windows, test)), allow(dead_code))]
pub struct Drag {
    x: f64,
    y: f64,
    dx: f64,
    dy: f64,
}

#[cfg(any(windows, test))]
impl Drag {
    // Convert only the local offset. Virtual screen origins may be negative
    // and adjacent monitors need not share a scale.
    fn target(&self, origin: Pos<i32>, scale: f64, cursor: Option<Pos<f64>>) -> Pos<i32> {
        match cursor {
            Some(p) => Pos::new(
                (p.x - self.x * scale).round() as i32,
                (p.y - self.y * scale).round() as i32,
            ),
            None => Pos::new(
                origin.x + (self.dx * scale).round() as i32,
                origin.y + (self.dy * scale).round() as i32,
            ),
        }
    }
}

#[cfg(any(windows, test))]
fn moved(origin: Pos<i32>, end: Pos<i32>, scale: f64) -> bool {
    f64::from(end.x - origin.x).hypot(f64::from(end.y - origin.y)) > 5.0 * scale
}

// SWP_ASYNCWINDOWPOS may leave the first read at the old coordinates.
#[cfg(any(windows, test))]
fn confirmed(
    target: Pos<i32>,
    read: impl Fn() -> Result<Pos<i32>, String>,
) -> Result<bool, String> {
    for _ in 0..12 {
        if read()? == target {
            return Ok(true);
        }
        std::thread::sleep(std::time::Duration::from_millis(8));
    }
    Ok(false)
}

// Tao posts WM_NCLBUTTONDOWN asynchronously. WebView2 can lose pointer
// capture before the system move loop starts, or consume the release.
// Follow the physical primary button off the UI thread instead. Only read
// back our own moves, never infer a gesture from unrelated Moved events.
#[cfg(windows)]
pub fn follow(
    window: &tauri::WebviewWindow,
    drag: Drag,
    locked: impl Fn() -> bool,
) -> Result<Option<Pos<i32>>, String> {
    use std::time::{Duration, Instant};
    use windows_sys::Win32::UI::{
        Input::KeyboardAndMouse::{GetAsyncKeyState, VK_ESCAPE, VK_LBUTTON, VK_RBUTTON},
        WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON},
    };
    let primary = if unsafe { GetSystemMetrics(SM_SWAPBUTTON) } == 0 {
        VK_LBUTTON
    } else {
        VK_RBUTTON
    };
    let held = |key: u16| unsafe { GetAsyncKeyState(i32::from(key)) < 0 };
    let position = || window.outer_position().map_err(|e| e.to_string());
    let scale = || window.scale_factor().map_err(|e| e.to_string());
    let origin = position()?;
    let initial_scale = scale()?;
    let start = Instant::now();
    let mut last = origin;
    let mut first = true;
    loop {
        if locked() || held(VK_ESCAPE) || start.elapsed() > Duration::from_secs(60) {
            if last != origin {
                window.set_position(origin).map_err(|e| e.to_string())?;
            }
            return Ok(None);
        }
        let down = held(primary);
        if !first && !down {
            break;
        }
        // A short drag can already be over when IPC arrives. Preserve the
        // displacement recorded while pressed, never sample after release.
        let cursor = if down {
            Some(window.cursor_position().map_err(|e| e.to_string())?)
        } else {
            None
        };
        let target = drag.target(origin, scale()?, cursor);
        if target != last {
            window.set_position(target).map_err(|e| e.to_string())?;
            last = target;
        }
        first = false;
        if !down {
            break;
        }
        std::thread::sleep(Duration::from_millis(10));
    }
    if last == origin || !confirmed(last, position)? {
        return Ok(None);
    }
    let end = crate::platform::windows_display::clamped_position(window, last);
    if end != last {
        window.set_position(end).map_err(|e| e.to_string())?;
        if !confirmed(end, position)? {
            return Ok(None);
        }
    }
    Ok(moved(origin, end, initial_scale).then_some(end))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn waits_for_own_move_and_rejects_unrelated_positions() {
        let target = Pos::new(-320, 40);
        let old = Pos::new(-420, 40);
        let unrelated = Pos::new(10, 10);
        let reads = std::cell::Cell::new(0);
        assert!(confirmed(target, || {
            let i = reads.get();
            reads.set(i + 1);
            Ok([old, unrelated, target][i])
        })
        .unwrap());
        assert!(!confirmed(target, || Ok(unrelated)).unwrap());
        assert!(confirmed(target, || Err("window closed".into())).is_err());
    }

    #[test]
    fn short_release_and_held_drag_agree_at_each_dpi() {
        let origin = Pos::new(-1920, -240);
        let drag = Drag {
            x: 100.,
            y: 80.,
            dx: 8.,
            dy: -4.,
        };
        for scale in [1., 1.25, 1.5, 2.] {
            let cursor = Pos::new(-1920. + 108. * scale, -240. + 76. * scale);
            let end = drag.target(origin, scale, Some(cursor));
            assert_eq!(end, drag.target(origin, scale, None));
            assert!(moved(origin, end, scale));
            assert!(!moved(origin, origin, scale));
            assert!(!moved(
                origin,
                Pos::new(-1920 + (5. * scale) as i32, -240),
                scale
            ));
        }
    }
}
