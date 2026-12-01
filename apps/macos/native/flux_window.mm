#import <AppKit/AppKit.h>

/// Hides the pointer until the mouse moves (auto-hidden player chrome).
extern "C" void flux_hide_cursor_until_moved(void) {
  dispatch_async(dispatch_get_main_queue(), ^{
    [NSCursor setHiddenUntilMouseMoves:YES];
  });
}

/// The window's frame in global top-left screen points, for `screencapture -R`.
extern "C" int flux_window_frame(void *gpuiView, double *out) {
  NSView *view = (__bridge NSView *)gpuiView;
  NSWindow *window = view.window;
  NSScreen *primary = NSScreen.screens.firstObject;
  if (!window || !primary || !out) return -1;
  NSRect frame = window.frame;
  out[0] = frame.origin.x;
  out[1] = primary.frame.size.height - (frame.origin.y + frame.size.height);
  out[2] = frame.size.width;
  out[3] = frame.size.height;
  return 0;
}

extern "C" void flux_set_app_icon(const unsigned char *bytes, size_t len) {
    @autoreleasepool {
        NSData *data = [NSData dataWithBytes:bytes length:len];
        NSImage *image = [[NSImage alloc] initWithData:data];
        if (image) [NSApp setApplicationIconImage:image];
    }
}

// Self-test hook: delivers a synthetic mouse event to the window at a point
// in the GPUI view's top-left coordinates. kind: 0 move, 1 down, 2 up.
extern "C" void flux_debug_mouse(void *gpuiView, int kind, double x, double y) {
  @autoreleasepool {
    NSView *view = (__bridge NSView *)gpuiView;
    NSWindow *window = view.window;
    if (!window) return;
    NSPoint local = NSMakePoint(x, view.isFlipped ? y : view.bounds.size.height - y);
    NSPoint point = [view convertPoint:local toView:nil];
    // AppKit assigns button number zero to synthetic mouse events. A
    // Control-click follows GPUI's regular macOS secondary-click path.
    bool down = kind == 1 || kind == 3;
    NSEventType type = kind == 0 ? NSEventTypeMouseMoved : down ? NSEventTypeLeftMouseDown : NSEventTypeLeftMouseUp;
    NSEventModifierFlags modifiers = kind >= 3 ? NSEventModifierFlagControl : 0;
    NSEvent *event = [NSEvent mouseEventWithType:type location:point modifierFlags:modifiers timestamp:NSProcessInfo.processInfo.systemUptime windowNumber:window.windowNumber context:nil eventNumber:0 clickCount:kind == 0 ? 0 : 1 pressure:down ? 1.0 : 0.0];
    [window sendEvent:event];
  }
}
