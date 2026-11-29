use tauri::WebviewWindow;

pub fn configure_pet_window(_window: &WebviewWindow, _always_on_top: bool) {}

pub fn place_bottom_right(_window: &WebviewWindow, _preferred_display: Option<&str>) -> bool {
    false
}
