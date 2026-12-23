use std::ptr::NonNull;

use block2::RcBlock;
use objc2::MainThreadMarker;
use objc2_app_kit::{
    NSApplicationDidChangeScreenParametersNotification, NSColor, NSNormalWindowLevel, NSScreen,
    NSStatusWindowLevel, NSWindow, NSWindowCollectionBehavior as Behavior,
};
use objc2_core_foundation::{CFRetained, CFUUID};
use objc2_foundation::{
    NSNotification, NSNotificationCenter, NSNumber, NSOperationQueue, NSPoint, NSRect, NSSize,
    NSString,
};
use tauri::{AppHandle, Manager, WebviewWindow};

use crate::AppState;

#[link(name = "ColorSync", kind = "framework")]
extern "C" {
    fn CGDisplayCreateUUIDFromDisplayID(display: u32) -> Option<NonNull<CFUUID>>;
}

#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGEventSourceButtonState(state_id: i32, button: u32) -> bool;
}

pub fn wait_for_drag_completion() {
    // Tauri queues the native drag and returns before the window finishes moving.
    const COMBINED_SESSION_STATE: i32 = 0;
    const LEFT_MOUSE_BUTTON: u32 = 0;
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(15);
    while unsafe { CGEventSourceButtonState(COMBINED_SESSION_STATE, LEFT_MOUSE_BUTTON) }
        && std::time::Instant::now() < deadline
    {
        std::thread::sleep(std::time::Duration::from_millis(16));
    }
    // AppKit can still apply the final window frame after the button goes up.
    std::thread::sleep(std::time::Duration::from_millis(400));
}

struct DisplayInfo {
    id: String,
    visible_frame: NSRect,
}

fn displays(mtm: MainThreadMarker) -> Vec<DisplayInfo> {
    NSScreen::screens(mtm)
        .iter()
        .filter_map(|screen| {
            let number = screen
                .deviceDescription()
                .objectForKey(&NSString::from_str("NSScreenNumber"))?
                .downcast::<NSNumber>()
                .ok()?
                .unsignedIntValue();
            let id = unsafe { CGDisplayCreateUUIDFromDisplayID(number) }
                .map(|uuid| unsafe { CFRetained::from_raw(uuid) })
                .and_then(|uuid| CFUUID::new_string(None, Some(&uuid)))
                .map(|uuid| uuid.to_string())
                .unwrap_or_else(|| number.to_string());
            Some(DisplayInfo {
                id,
                visible_frame: screen.visibleFrame(),
            })
        })
        .collect()
}

fn with_native_window<T>(
    window: &WebviewWindow,
    action: impl FnOnce(MainThreadMarker, &NSWindow) -> T,
) -> Option<T> {
    let mtm = MainThreadMarker::new()?;
    let native = window.ns_window().ok()?.cast::<NSWindow>();
    let native = unsafe { native.as_ref()? };
    Some(action(mtm, native))
}

fn bottom_right_frame(visible: NSRect, size: NSSize) -> NSRect {
    const RIGHT_MARGIN: f64 = 28.0;
    const BOTTOM_MARGIN: f64 = 18.0;
    NSRect::new(
        NSPoint::new(
            (visible.origin.x + visible.size.width - size.width - RIGHT_MARGIN)
                .max(visible.origin.x),
            visible.origin.y + BOTTOM_MARGIN,
        ),
        size,
    )
}

pub fn sync_click_through(window: &WebviewWindow) {
    let win = window.clone();
    let _ = window.run_on_main_thread(move || {
        let state = win.state::<AppState>();
        let enabled = state
            .settings
            .lock()
            .map(|settings| settings.click_through)
            .unwrap_or(false);
        let option_held = crate::input::input_hook::option_held();
        let ignore = enabled && !option_held;
        let _ = with_native_window(&win, |_, native| {
            extern "C" {
                fn pet_track_window(window: *const std::ffi::c_void, through: bool);
            }
            unsafe { pet_track_window((native as *const NSWindow).cast(), ignore) };
        });
    });
}

pub fn configure_pet_window(window: &WebviewWindow, always_on_top: bool) {
    let win = window.clone();
    let _ = window.run_on_main_thread(move || {
        let _ = with_native_window(&win, |_, native| {
            native.setOpaque(false);
            native.setBackgroundColor(Some(&NSColor::clearColor()));
            native.setHasShadow(false);

            let mut behavior = native.collectionBehavior();
            behavior.remove(Behavior::MoveToActiveSpace | Behavior::Managed | Behavior::Transient);
            behavior.insert(Behavior::CanJoinAllSpaces | Behavior::Stationary);
            behavior.remove(
                Behavior::FullScreenPrimary
                    | Behavior::FullScreenAuxiliary
                    | Behavior::FullScreenNone,
            );
            behavior.insert(Behavior::FullScreenAuxiliary);
            native.setCollectionBehavior(behavior);
            set_pet_level(native, always_on_top);
        });
    });
}

pub fn set_always_on_top(window: &WebviewWindow, always_on_top: bool) {
    let win = window.clone();
    let _ = window.run_on_main_thread(move || {
        let _ = with_native_window(&win, |_, native| {
            set_pet_level(native, always_on_top);
        });
    });
}

fn set_pet_level(native: &NSWindow, always_on_top: bool) {
    native.setLevel(if always_on_top {
        NSStatusWindowLevel
    } else {
        NSNormalWindowLevel
    });
}

pub fn place_bottom_right(window: &WebviewWindow, preferred_display: Option<&str>) -> bool {
    with_native_window(window, |mtm, native| {
        let connected = displays(mtm);
        let target = preferred_display
            .and_then(|id| connected.iter().find(|d| d.id == id))
            .or_else(|| connected.first());
        let Some(display) = target else {
            return false;
        };
        let frame = bottom_right_frame(display.visible_frame, native.frame().size);
        native.setFrameOrigin(frame.origin);
        true
    })
    .unwrap_or(false)
}

pub fn clamp_to_screens(window: &WebviewWindow) {
    let win = window.clone();
    let _ = window.run_on_main_thread(move || {
        let _ = with_native_window(&win, |mtm, native| {
            let connected = displays(mtm);
            if connected.is_empty() {
                return;
            }
            let frame = native.frame();
            let cx = frame.origin.x + frame.size.width * 0.5;
            let cy = frame.origin.y + frame.size.height * 0.5;

            let visible_on_any = connected.iter().any(|d| {
                cx >= d.visible_frame.origin.x - frame.size.width * 0.2
                    && cx <= d.visible_frame.origin.x + d.visible_frame.size.width + frame.size.width * 0.2
                    && cy >= d.visible_frame.origin.y - frame.size.height * 0.2
                    && cy <= d.visible_frame.origin.y + d.visible_frame.size.height + frame.size.height * 0.2
            });

            if !visible_on_any {
                if let Some(primary) = connected.first() {
                    let target = bottom_right_frame(primary.visible_frame, frame.size);
                    native.setFrameOrigin(target.origin);
                }
            }
        });
    });
}

pub fn register_display_change_observer(app: &AppHandle) {
    let handle = app.clone();
    let observer = RcBlock::new(move |_: NonNull<NSNotification>| {
        if let Some(win) = handle.get_webview_window("main") {
            let preferred = handle
                .state::<AppState>()
                .settings
                .lock()
                .ok()
                .and_then(|s| s.display_id.clone());
            if preferred.is_some() {
                let _ = place_bottom_right(&win, preferred.as_deref());
            } else {
                clamp_to_screens(&win);
            }
        }
    });
    unsafe {
        NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
            Some(NSApplicationDidChangeScreenParametersNotification),
            None,
            Some(&NSOperationQueue::mainQueue()),
            &observer,
        );
    }
    std::mem::forget(observer);
}

// Use one AppKit coordinate space even when adjacent screens have different backing scales.
pub fn resize_bounds(window: &WebviewWindow) -> Option<[f64; 4]> {
    with_native_window(window, |_, native| {
        let area = native.screen()?.visibleFrame();
        let frame = native.frame();
        let left = area.origin.x - frame.origin.x;
        let bottom = frame.origin.y + frame.size.height - area.origin.y;
        Some([left, bottom - area.size.height, left + area.size.width, bottom])
    })?
}

// A single AppKit frame change avoids showing the intermediate size at the old origin.
pub fn resize_frame(window: &WebviewWindow, width: f64, height: f64, dx: f64, dy: f64) -> Option<()> {
    with_native_window(window, |_, native| {
        let old = native.frame();
        let frame = NSRect::new(
            NSPoint::new(old.origin.x + dx, old.origin.y + old.size.height - height - dy),
            NSSize::new(width, height),
        );
        native.setFrame_display(frame, true);
    })
}
