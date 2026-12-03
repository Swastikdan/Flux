// Online player window: a WKWebView hosting the Vidy embed in an iframe, the
// same wrapper the TV and mobile apps use. One window is reused per launch.
#import <AppKit/AppKit.h>
#import <WebKit/WebKit.h>

@interface FluxWebPlayerDelegate : NSObject <NSWindowDelegate>
@end

@implementation FluxWebPlayerDelegate
// Drop the web view on close so the stream stops instead of playing hidden.
- (void)windowWillClose:(NSNotification *)notification {
  ((NSWindow *)notification.object).contentView = [[NSView alloc] init];
}
@end

static NSWindow *FluxWebPlayerWindow = nil;
static FluxWebPlayerDelegate *FluxWebPlayerWindowDelegate = nil;

static NSString *FluxEscapeAttribute(NSString *value) {
  value = [value stringByReplacingOccurrencesOfString:@"&" withString:@"&amp;"];
  value = [value stringByReplacingOccurrencesOfString:@"\"" withString:@"&quot;"];
  return [value stringByReplacingOccurrencesOfString:@"<" withString:@"&lt;"];
}

extern "C" void flux_open_web_player(const char *url, const char *title) {
  @autoreleasepool {
    if (url == nullptr) return;
    NSString *src = FluxEscapeAttribute([NSString stringWithUTF8String:url]);
    NSString *name = title ? [NSString stringWithUTF8String:title] : @"Flux";
    NSString *html = [NSString stringWithFormat:
        @"<!doctype html><html><head><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
         "<style>html,body{margin:0;width:100%%;height:100%%;background:#000;overflow:hidden}"
         "iframe{display:block;width:100%%;height:100%%;border:0}</style></head><body>"
         "<iframe title=\"Vidy video player\" src=\"%@\" allow=\"encrypted-media; autoplay *; fullscreen *\" allowfullscreen></iframe>"
         "</body></html>", src];

    if (FluxWebPlayerWindow == nil) {
      NSRect frame = NSMakeRect(0, 0, 1280, 720);
      FluxWebPlayerWindow = [[NSWindow alloc]
          initWithContentRect:frame
                    styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable |
                              NSWindowStyleMaskResizable | NSWindowStyleMaskMiniaturizable
                      backing:NSBackingStoreBuffered
                        defer:NO];
      FluxWebPlayerWindow.releasedWhenClosed = NO;
      FluxWebPlayerWindow.backgroundColor = NSColor.blackColor;
      FluxWebPlayerWindow.collectionBehavior = NSWindowCollectionBehaviorFullScreenPrimary;
      FluxWebPlayerWindowDelegate = [[FluxWebPlayerDelegate alloc] init];
      FluxWebPlayerWindow.delegate = FluxWebPlayerWindowDelegate;
      [FluxWebPlayerWindow center];
    }

    WKWebViewConfiguration *config = [[WKWebViewConfiguration alloc] init];
    config.mediaTypesRequiringUserActionForPlayback = WKAudiovisualMediaTypeNone;
    if (@available(macOS 12.3, *)) config.preferences.elementFullscreenEnabled = YES;
    WKWebView *web = [[WKWebView alloc] initWithFrame:FluxWebPlayerWindow.contentView.bounds configuration:config];
    web.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    FluxWebPlayerWindow.contentView = web;
    FluxWebPlayerWindow.title = name;
    [web loadHTMLString:html baseURL:[NSURL URLWithString:@"https://flux.app/"]];
    [FluxWebPlayerWindow makeKeyAndOrderFront:nil];
  }
}
