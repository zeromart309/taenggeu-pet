use crate::platform::clamp_pet_drag_position;
use std::mem::size_of;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{window::Monitor, PhysicalPosition, WebviewWindow};
use windows_sys::Win32::Foundation::{POINT, RECT};
use windows_sys::Win32::Graphics::Gdi::{EnumDisplayDevicesW, DISPLAY_DEVICEW};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, VK_LBUTTON, VK_MBUTTON, VK_RBUTTON,
};
use windows_sys::Win32::UI::WindowsAndMessaging::EDD_GET_DEVICE_INTERFACE_NAME;
use windows_sys::Win32::UI::WindowsAndMessaging::{GetCursorPos, GetWindowRect};

pub fn configure_pet_window(window: &WebviewWindow, always_on_top: bool) {
    let _ = window.set_decorations(false);
    let _ = window.set_shadow(false);
    let _ = window.set_skip_taskbar(true);
    let _ = window.set_always_on_top(always_on_top);
}

pub fn place_bottom_right(window: &WebviewWindow, preferred_display: Option<&str>) -> bool {
    let preferred = preferred_display
        .and_then(|id| {
            window
                .available_monitors()
                .ok()?
                .into_iter()
                .find(|monitor| {
                    monitor.name().is_some_and(|name| {
                        name.eq_ignore_ascii_case(id) || matches_device_path(name, id)
                    })
                })
        })
        .or_else(|| window.primary_monitor().ok().flatten())
        .or_else(|| window.current_monitor().ok().flatten());
    let (Some(monitor), Ok(size), Ok(current_scale)) =
        (preferred, window.outer_size(), window.scale_factor())
    else {
        return false;
    };

    let work = monitor.work_area();
    let (origin, work_size) = if work.size.width > 0 && work.size.height > 0 {
        (work.position, work.size)
    } else {
        (*monitor.position(), *monitor.size())
    };
    let scale = monitor.scale_factor();
    let ratio = scale / current_scale;
    let x = origin.x
        + work_size
            .width
            .saturating_sub((f64::from(size.width) * ratio + 28.0 * scale).round() as u32)
            as i32;
    let y = origin.y
        + work_size
            .height
            .saturating_sub((f64::from(size.height) * ratio + 16.0 * scale).round() as u32)
            as i32;
    window.set_position(PhysicalPosition::new(x, y)).is_ok()
}

fn matches_device_path(name: &str, id: &str) -> bool {
    let device_name: Vec<u16> = name.encode_utf16().chain([0]).collect();
    let mut device = DISPLAY_DEVICEW {
        cb: size_of::<DISPLAY_DEVICEW>() as u32,
        ..Default::default()
    };
    let found = unsafe {
        EnumDisplayDevicesW(
            device_name.as_ptr(),
            0,
            &mut device,
            EDD_GET_DEVICE_INTERFACE_NAME,
        )
    };
    let path = device
        .DeviceID
        .split(|&unit| unit == 0)
        .next()
        .unwrap_or_default();
    found != 0 && !path.is_empty() && String::from_utf16_lossy(path).eq_ignore_ascii_case(id)
}

pub fn clamp_to_screens(window: &WebviewWindow) {
    if let Ok(position) = window.outer_position() {
        let target = clamped_position(window, position);
        if target != position {
            let _ = window.set_position(target);
        }
    }
}

pub fn clamped_position(
    window: &WebviewWindow,
    position: PhysicalPosition<i32>,
) -> PhysicalPosition<i32> {
    let (Ok(size), Ok(monitors)) = (window.outer_size(), window.available_monitors()) else {
        return position;
    };
    let width = size.width as i32;
    let height = size.height as i32;
    let center_x = position.x + width / 2;
    let center_y = position.y + height / 2;
    let distance = |monitor: &Monitor| {
        let origin = monitor.position();
        let size = monitor.size();
        let right = origin.x + size.width as i32 - 1;
        let bottom = origin.y + size.height as i32 - 1;
        let dx = f64::from(center_x) - f64::from(center_x.clamp(origin.x, right));
        let dy = f64::from(center_y) - f64::from(center_y.clamp(origin.y, bottom));
        dx * dx + dy * dy
    };
    let Some(monitor) = monitors
        .iter()
        .filter(|monitor| monitor.size().width > 0 && monitor.size().height > 0)
        .min_by(|a, b| distance(a).total_cmp(&distance(b)))
    else {
        return position;
    };
    let origin = monitor.position();
    let bounds = monitor.size();
    let (x, y) = clamp_pet_drag_position(
        position.x,
        position.y,
        width,
        height,
        origin.x,
        origin.y,
        bounds.width as i32,
        bounds.height as i32,
    );
    PhysicalPosition::new(x, y)
}

static THROUGH: AtomicBool = AtomicBool::new(false);
static IGNORED: AtomicBool = AtomicBool::new(false);

pub fn track_point(window: &WebviewWindow, cursor: POINT) {
    let through = THROUGH.load(Ordering::Relaxed);
    if !through
        && [VK_LBUTTON, VK_MBUTTON, VK_RBUTTON]
            .iter()
            .any(|key| unsafe { GetAsyncKeyState(i32::from(*key)) } < 0)
    {
        return;
    }
    let Ok(hwnd) = window.hwnd() else { return };
    let mut rect = RECT::default();
    if unsafe { GetWindowRect(hwnd.0, &mut rect) } == 0 {
        return;
    }
    let ignore = through
        || !crate::pet_hit::pet_accepts_point(
            f64::from(cursor.x - rect.left) / f64::from((rect.right - rect.left).max(1)),
            f64::from(cursor.y - rect.top) / f64::from((rect.bottom - rect.top).max(1)),
        );
    if IGNORED.swap(ignore, Ordering::Relaxed) != ignore
        && window.set_ignore_cursor_events(ignore).is_err()
    {
        IGNORED.store(!ignore, Ordering::Relaxed);
    }
}

pub fn sync_click_through(window: &WebviewWindow, click_through: bool, alt_held: bool) {
    THROUGH.store(click_through && !alt_held, Ordering::Relaxed);
    let mut cursor = POINT::default();
    if unsafe { GetCursorPos(&mut cursor) } != 0 {
        track_point(window, cursor);
    }
}
