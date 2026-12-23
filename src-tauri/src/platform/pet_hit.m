#import <AppKit/AppKit.h>

extern bool pet_accepts_point(double x, double y);

// AppKit delivers local movements over the pet and global movements over the
// underlying application. Neither monitor requests keyboard or input access.
static __weak NSWindow *pet;
static BOOL passthrough;
static void updateHit(void) {
    NSWindow *window = pet;
    if (!window) return;
    if (!passthrough && NSEvent.pressedMouseButtons) return;
    NSRect frame = window.frame;
    NSPoint point = NSEvent.mouseLocation;
    BOOL ignore = passthrough || !NSPointInRect(point, frame) ||
        !pet_accepts_point((point.x - NSMinX(frame)) / NSWidth(frame),
                           (NSMaxY(frame) - point.y) / NSHeight(frame));
    if (window.ignoresMouseEvents != ignore) window.ignoresMouseEvents = ignore;
}

void pet_track_window(NSWindow *window, bool through) {
    pet = window;
    passthrough = through;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        NSEventMask mask = NSEventMaskMouseMoved | NSEventMaskLeftMouseUp |
            NSEventMaskRightMouseUp | NSEventMaskOtherMouseUp;
        [NSEvent addGlobalMonitorForEventsMatchingMask:mask handler:^(NSEvent * __unused e) {
            updateHit();
        }];
        [NSEvent addLocalMonitorForEventsMatchingMask:mask handler:^NSEvent *(NSEvent *e) {
            if (e.type == NSEventTypeMouseMoved) updateHit();
            else dispatch_async(dispatch_get_main_queue(), ^{ updateHit(); });
            return e;
        }];
    });
    updateHit();
}
