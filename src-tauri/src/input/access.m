#import <AppKit/AppKit.h>
#import <IOKit/hidsystem/IOHIDLib.h>
#import <ApplicationServices/ApplicationServices.h>

bool pet_is_bundled(void) {
    @autoreleasepool {
        NSBundle *bundle = NSBundle.mainBundle;
        return bundle.bundleIdentifier.length && [bundle.bundleURL.pathExtension isEqual:@"app"];
    }
}

void pet_request_accessibility(void) {
    // The prompt is asynchronous. Its return value is not the user's decision.
    NSDictionary *options = @{(__bridge NSString *)kAXTrustedCheckOptionPrompt: @YES};
    AXIsProcessTrustedWithOptions((__bridge CFDictionaryRef)options);
}

void pet_request_listen(void) {
    IOHIDRequestAccess(kIOHIDRequestTypeListenEvent);
}

bool pet_open_privacy(bool input) {
    NSWorkspace *workspace = NSWorkspace.sharedWorkspace;
    NSString *anchor = input ? @"Privacy_ListenEvent" : @"Privacy_Accessibility";
    NSString *pane = [@"x-apple.systempreferences:com.apple.preference.security?" stringByAppendingString:anchor];
    return [workspace openURL:[NSURL URLWithString:pane]]
        || [workspace openURL:[NSURL URLWithString:@"x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension"]]
        || [workspace openURL:[NSURL fileURLWithPath:@"/System/Applications/System Settings.app"]];
}
