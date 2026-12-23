#import <QuartzCore/QuartzCore.h>
#import <AppKit/AppKit.h>

extern bool pet_accepts_point(double x, double y);

static __weak NSWindow *pet;
static BOOL passthrough;
static void updateHit(NSPoint point) {
    NSWindow *window = pet;
    if (!window) return;
    NSRect frame = window.frame;
    BOOL ignore = passthrough || !NSPointInRect(point, frame) ||
        !pet_accepts_point((point.x - NSMinX(frame)) / NSWidth(frame),
                           (NSMaxY(frame) - point.y) / NSHeight(frame));
    if (window.ignoresMouseEvents != ignore) {
        window.ignoresMouseEvents = ignore;
        [CATransaction flush];
    }
}

// NSMouseMoved events can be coalesced until after the next click. Observe
// movement before AppKit dispatch, never buttons, drags or keyboard input.
static CFMachPortRef motion;
static CGEventRef moved(CGEventTapProxy __unused proxy, CGEventType type, CGEventRef event, void *__unused context) {
    if (type == kCGEventMouseMoved) {
        if (!passthrough) updateHit(CGEventGetUnflippedLocation(event));
    } else if (type == kCGEventTapDisabledByTimeout || type == kCGEventTapDisabledByUserInput) {
        CGEventTapEnable(motion, true);
    }
    return event;
}

static void refresh(void) {
    if (passthrough || !NSEvent.pressedMouseButtons) updateHit(NSEvent.mouseLocation);
}

void pet_track_window(NSWindow *window, bool through) {
    pet = window;
    passthrough = through;
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        NSEventMask mask = NSEventMaskLeftMouseUp | NSEventMaskRightMouseUp | NSEventMaskOtherMouseUp;
        if (CGPreflightListenEventAccess()) {
            // When already trusted, keep motion ordered with respect to the
            // following down. Always return the event untouched. Never prompt.
            CGEventTapOptions options = AXIsProcessTrusted()
                ? kCGEventTapOptionDefault : kCGEventTapOptionListenOnly;
            motion = CGEventTapCreate(kCGHIDEventTap, kCGHeadInsertEventTap,
                options, CGEventMaskBit(kCGEventMouseMoved), moved, NULL);
        }
        if (motion) {
            CFRunLoopSourceRef source = CFMachPortCreateRunLoopSource(NULL, motion, -1);
            CFRunLoopAddSource(CFRunLoopGetMain(), source, kCFRunLoopCommonModes);
            CFRelease(source);
        } else {
            window.acceptsMouseMovedEvents = YES;
            mask |= NSEventMaskMouseMoved;
        }
        [NSEvent addGlobalMonitorForEventsMatchingMask:mask handler:^(NSEvent *e) {
            if (e.type == NSEventTypeMouseMoved) updateHit(NSEvent.mouseLocation);
            else refresh();
        }];
        [NSEvent addLocalMonitorForEventsMatchingMask:mask handler:^NSEvent *(NSEvent *e) {
            if (e.type == NSEventTypeMouseMoved) updateHit(NSEvent.mouseLocation);
            else dispatch_async(dispatch_get_main_queue(), ^{ refresh(); });
            return e;
        }];
    });
    refresh();
}
