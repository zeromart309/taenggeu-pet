use super::{current_mood, overlay_should_be_visible, BakedCursorPack, CompanionMood};
use objc2::rc::Retained;
use objc2::{AnyThread, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSBackingStoreType, NSColor, NSEvent, NSImage, NSImageScaling, NSImageView, NSScreen,
    NSStatusWindowLevel, NSWindow, NSWindowCollectionBehavior as Behavior, NSWindowStyleMask,
};
use objc2_foundation::{NSData, NSPoint, NSRect, NSSize};
use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::AppHandle;

struct CachedImages {
    logical_size: f64,
    idle: Retained<NSImage>,
    pressed: Retained<NSImage>,
    typing: Retained<NSImage>,
}

struct OverlayHost {
    window: Retained<NSWindow>,
    image_view: Retained<NSImageView>,
    images: Option<CachedImages>,
    current_mood: CompanionMood,
    visible: bool,
    origin: Option<NSPoint>,
}

thread_local! {
    static OVERLAY_HOST: RefCell<Option<OverlayHost>> = const { RefCell::new(None) };
}

struct PackBytes {
    logical_size: f64,
    idle: Vec<u8>,
    pressed: Vec<u8>,
    typing: Vec<u8>,
}

static UPDATE_PENDING: AtomicBool = AtomicBool::new(false);

fn build_ns_image(bytes: &[u8], logical_size: f64) -> Option<Retained<NSImage>> {
    if bytes.is_empty() {
        return None;
    }
    let data = NSData::with_bytes(bytes);
    let image = NSImage::initWithData(NSImage::alloc(), &data)?;
    image.setSize(NSSize::new(logical_size, logical_size));
    Some(image)
}

fn ensure_host(mtm: MainThreadMarker) -> bool {
    OVERLAY_HOST.with(|cell| {
        if cell.borrow().is_some() {
            return true;
        }
        let initial_rect = NSRect::new(NSPoint::new(-200.0, -200.0), NSSize::new(40.0, 40.0));
        let window = unsafe {
            NSWindow::initWithContentRect_styleMask_backing_defer(
                NSWindow::alloc(mtm),
                initial_rect,
                NSWindowStyleMask::Borderless,
                NSBackingStoreType::Buffered,
                false,
            )
        };
        unsafe { window.setReleasedWhenClosed(false) };
        window.setOpaque(false);
        window.setBackgroundColor(Some(&NSColor::clearColor()));
        window.setHasShadow(false);
        window.setIgnoresMouseEvents(true);
        window.setLevel(NSStatusWindowLevel);
        window.setCollectionBehavior(
            Behavior::CanJoinAllSpaces | Behavior::Stationary | Behavior::FullScreenAuxiliary,
        );

        let view_rect = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(40.0, 40.0));
        let image_view = NSImageView::initWithFrame(NSImageView::alloc(mtm), view_rect);
        image_view.setImageScaling(NSImageScaling::ScaleProportionallyUpOrDown);
        window.setContentView(Some(&image_view));

        *cell.borrow_mut() = Some(OverlayHost {
            window,
            image_view,
            images: None,
            current_mood: CompanionMood::Idle,
            visible: false,
            origin: None,
        });
        true
    })
}

fn apply_pack_on_main(mtm: MainThreadMarker, pack: PackBytes) {
    if !ensure_host(mtm) {
        return;
    }
    let Some(idle) = build_ns_image(&pack.idle, pack.logical_size) else {
        return;
    };
    let pressed = build_ns_image(&pack.pressed, pack.logical_size).unwrap_or_else(|| idle.clone());
    let typing = build_ns_image(&pack.typing, pack.logical_size).unwrap_or_else(|| idle.clone());

    OVERLAY_HOST.with(|cell| {
        let mut borrow = cell.borrow_mut();
        let Some(host) = borrow.as_mut() else {
            return;
        };
        let size = NSSize::new(pack.logical_size, pack.logical_size);
        host.window.setContentSize(size);
        host.image_view.setFrameSize(size);
        let mood = current_mood();
        let active_image = match mood {
            CompanionMood::Idle => &idle,
            CompanionMood::Pressed => &pressed,
            CompanionMood::Typing => &typing,
        };
        host.image_view.setImage(Some(active_image));
        host.current_mood = mood;
        host.images = Some(CachedImages {
            logical_size: pack.logical_size,
            idle,
            pressed,
            typing,
        });
    });
}

fn update_overlay_on_main(mtm: MainThreadMarker) {
    if !overlay_should_be_visible() {
        OVERLAY_HOST.with(|cell| {
            if let Some(host) = cell.borrow_mut().as_mut() {
                if host.visible {
                    host.window.orderOut(None);
                    host.visible = false;
                }
            }
        });
        return;
    }

    let pointer = NSEvent::mouseLocation();
    let screens = NSScreen::screens(mtm);
    let Some(primary) = screens.firstObject() else {
        return;
    };
    let mood = current_mood();

    OVERLAY_HOST.with(|cell| {
        let mut borrow = cell.borrow_mut();
        let Some(host) = borrow.as_mut() else {
            return;
        };

        let Some(images) = host.images.as_ref() else {
            return;
        };
        let size = images.logical_size;

        if host.current_mood != mood {
            let next_img = match mood {
                CompanionMood::Idle => &images.idle,
                CompanionMood::Pressed => &images.pressed,
                CompanionMood::Typing => &images.typing,
            };
            host.image_view.setImage(Some(next_img));
            host.current_mood = mood;
        }

        // Anchor the painted shoulder to the arrow's tail, inside the transparent canvas.
        let mut origin_x = pointer.x + 10.0 - size * 0.32;
        let mut origin_y = pointer.y - 16.0 - size * 0.70;

        let active_frame = screens
            .iter()
            .find(|screen| {
                let frame = screen.frame();
                pointer.x >= frame.origin.x
                    && pointer.x <= frame.origin.x + frame.size.width
                    && pointer.y >= frame.origin.y
                    && pointer.y <= frame.origin.y + frame.size.height
            })
            .map(|s| s.frame())
            .unwrap_or_else(|| primary.frame());

        if origin_x + size * 0.86 > active_frame.origin.x + active_frame.size.width {
            origin_x = pointer.x - size * 0.79;
        }
        if origin_y + size * 0.12 < active_frame.origin.y {
            origin_y = pointer.y - size * 0.12 + 3.0;
        }

        let origin = NSPoint::new(origin_x, origin_y);
        if host.origin != Some(origin) {
            host.window.setFrameOrigin(origin);
            host.origin = Some(origin);
        }
        if !host.visible {
            host.window.orderFrontRegardless();
            host.visible = true;
        }
    });
}

pub fn start(app: AppHandle) {
    std::thread::spawn(move || loop {
        if overlay_should_be_visible() {
            sync_visibility(&app);
            std::thread::sleep(Duration::from_millis(10));
        } else {
            std::thread::sleep(Duration::from_millis(80));
        }
    });
}

pub fn apply_pack(app: &AppHandle, pack: &BakedCursorPack) -> Result<(), String> {
    let payload = PackBytes {
        logical_size: f64::from(pack.size.clamp(24, 64)),
        idle: pack.companion_idle_png.clone(),
        pressed: pack.companion_pressed_png.clone(),
        typing: pack.companion_typing_png.clone(),
    };
    app.run_on_main_thread(move || {
        if let Some(mtm) = MainThreadMarker::new() {
            apply_pack_on_main(mtm, payload);
            update_overlay_on_main(mtm);
        }
    })
    .map_err(|error| error.to_string())
}

pub fn sync_visibility(app: &AppHandle) {
    if UPDATE_PENDING.swap(true, Ordering::AcqRel) {
        return;
    }
    let result = app.run_on_main_thread(move || {
        UPDATE_PENDING.store(false, Ordering::Release);
        if let Some(mtm) = MainThreadMarker::new() {
            update_overlay_on_main(mtm);
        }
    });
    if result.is_err() {
        UPDATE_PENDING.store(false, Ordering::Release);
    }
}
