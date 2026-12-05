use super::{current_mood, overlay_should_be_visible, BakedCursorPack, CompanionMood};
use objc2::rc::Retained;
use objc2::{AnyThread, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSBackingStoreType, NSColor, NSEvent, NSImage, NSImageScaling, NSImageView, NSScreen,
    NSStatusWindowLevel, NSWindow, NSWindowCollectionBehavior as Behavior, NSWindowStyleMask,
};
use objc2_foundation::{NSData, NSPoint, NSRect, NSSize};
use std::cell::RefCell;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::AppHandle;

struct CachedImages {
    logical_size: f64,
    frames: HashMap<CompanionMood, Vec<Retained<NSImage>>>,
}

struct OverlayHost {
    window: Retained<NSWindow>,
    image_view: Retained<NSImageView>,
    images: Option<CachedImages>,
    current_mood: CompanionMood,
    pose_started: Instant,
    last_activity: Instant,
    last_pointer: Option<NSPoint>,
    press_anchor: Option<NSPoint>,
    current_frame: Option<usize>,
    press_offset: f64,
    visible: bool,
    origin: Option<NSPoint>,
}

thread_local! {
    static OVERLAY_HOST: RefCell<Option<OverlayHost>> = const { RefCell::new(None) };
}

struct PackBytes {
    logical_size: f64,
    frames: HashMap<CompanionMood, Vec<Vec<u8>>>,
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
            pose_started: Instant::now(),
            last_activity: Instant::now(),
            last_pointer: None,
            press_anchor: None,
            current_frame: None,
            press_offset: 0.0,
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
    let frames: HashMap<_, Vec<_>> = pack
        .frames
        .into_iter()
        .map(|(mood, frames)| {
            let frames = frames
                .iter()
                .filter_map(|bytes| build_ns_image(bytes, pack.logical_size))
                .collect();
            (mood, frames)
        })
        .collect();
    if frames.get(&CompanionMood::Idle).is_none_or(Vec::is_empty) {
        return;
    }

    OVERLAY_HOST.with(|cell| {
        let mut borrow = cell.borrow_mut();
        let Some(host) = borrow.as_mut() else {
            return;
        };
        let size = NSSize::new(pack.logical_size, pack.logical_size);
        host.window.setContentSize(size);
        host.image_view.setFrameSize(size);
        host.current_frame = None;
        host.images = Some(CachedImages {
            logical_size: pack.logical_size,
            frames,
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
                    host.press_anchor = None;
                    host.last_pointer = None;
                    host.press_offset = 0.0;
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

        let now = Instant::now();
        if host.last_pointer != Some(pointer) || mood != CompanionMood::Idle {
            host.last_activity = now;
        }
        host.last_pointer = Some(pointer);

        let mut mood = mood;
        if mood == CompanionMood::Pressed {
            let anchor = host.press_anchor.get_or_insert(pointer);
            if (pointer.x - anchor.x).hypot(pointer.y - anchor.y) > 3.0 {
                mood = CompanionMood::Dragging;
            }
        } else {
            host.press_anchor = None;
            if mood == CompanionMood::Idle
                && host.last_activity.elapsed() >= Duration::from_secs(18)
            {
                mood = CompanionMood::Sleep;
            }
        }

        if host.current_mood != mood {
            host.current_mood = mood;
            host.pose_started = now;
            host.current_frame = None;
        }
        if let Some(frames) = images
            .frames
            .get(&mood)
            .filter(|frames| !frames.is_empty())
            .or_else(|| images.frames.get(&CompanionMood::Idle))
        {
            let index = (host.pose_started.elapsed().as_secs_f64() * 6.0) as usize % frames.len();
            if host.current_frame != Some(index) {
                host.image_view.setImage(Some(&frames[index]));
                host.current_frame = Some(index);
            }
        }

        let target_offset = if matches!(mood, CompanionMood::Pressed | CompanionMood::Dragging) {
            3.0
        } else {
            0.0
        };
        host.press_offset += (target_offset - host.press_offset) * 0.24;
        if (target_offset - host.press_offset).abs() < 0.05 {
            host.press_offset = target_offset;
        }

        // Anchor the painted shoulder to the arrow's tail, inside the transparent canvas.
        let mut origin_x = pointer.x + 7.0 - size * 0.27;
        let mut origin_y = pointer.y - 11.0 - size * 0.82;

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

        // Move toward the actual pointer on either side of a screen edge.
        let origin = NSPoint::new(
            origin_x + (pointer.x - origin_x - size * 0.48).signum() * host.press_offset,
            origin_y + (pointer.y - origin_y - size * 0.47).signum() * host.press_offset,
        );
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
        frames: pack.companion_frames.clone(),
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
