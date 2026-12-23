// Normalized, top-left coordinates keep the same mask through DPI and size changes.
use std::sync::RwLock;
use tauri::{Manager, WebviewWindow};

type Polygon = Vec<[f64; 2]>;
static REGIONS: RwLock<Vec<Polygon>> = RwLock::new(Vec::new());

fn contains(points: &Polygon, x: f64, y: f64) -> bool {
    let mut inside = false;
    let [mut ax, mut ay] = points[points.len() - 1];
    for &[bx, by] in points {
        if (ay > y) != (by > y) && x < ax + (y - ay) * (bx - ax) / (by - ay) {
            inside = !inside;
        }
        (ax, ay) = (bx, by);
    }
    inside
}

#[no_mangle]
pub extern "C" fn pet_accepts_point(x: f64, y: f64) -> bool {
    REGIONS.read().map_or(true, |regions| {
        regions.is_empty() || regions.iter().any(|p| contains(p, x, y))
    })
}

#[tauri::command]
pub fn pet_regions(window: WebviewWindow, regions: Vec<Polygon>) -> Result<(), String> {
    if window.label() != "main"
        || regions.len() > 64
        || regions.iter().any(|p| !(3..=128).contains(&p.len()))
    {
        return Err("Invalid hit regions".into());
    }
    *REGIONS.write().map_err(|_| "hit regions")? = regions;
    crate::sync_click_through(window.app_handle());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rotated_desk_leaves_empty_corners_open() {
        let desk = vec![[0.1, 0.6], [0.8, 0.8], [0.7, 0.9], [0.0, 0.7]];
        assert!(contains(&desk, 0.4, 0.75));
        assert!(!contains(&desk, 0.1, 0.88));
        assert!(!contains(&desk, 0.7, 0.61));
    }
}
