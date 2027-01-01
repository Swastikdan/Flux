/// AppKit playback surface and C ABI for the Rust player. The CAOpenGLLayer
/// view sits underneath GPUI's Metal view so controls paint over the video.
#import <AppKit/AppKit.h>
#import <IOKit/pwr_mgt/IOPMLib.h>
#import <OpenGL/OpenGL.h>
#import <OpenGL/gl3.h>
#import <QuartzCore/QuartzCore.h>
#include <dlfcn.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <memory>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#include "mpv_api.h"
#include "mpv/render_gl.h"

// MARK: - Events delivered to Rust

extern "C" {
/// kind: 1 number property, 2 flag property, 3 int property, 4 event,
///       5 error, 6 string property. Called on libmpv's event thread.
typedef void (*flux_event_fn)(void *context, int kind, const char *name, const char *text, double number);
}

enum PayloadKind {
  kPayloadPropertyNumber = 1,
  kPayloadPropertyFlag = 2,
  kPayloadPropertyInt = 3,
  kPayloadEvent = 4,
  kPayloadError = 5,
  kPayloadPropertyString = 6,
};

// MARK: - Playback core

// Queued redraws can outlive the player. Only the main queue touches the view
// and the Picture in Picture panel.
struct FrameSignal {
  std::atomic<bool> pending{false};
  NSView *view = nil;
  CALayer *layer = nil;
  NSPanel *pip = nil;
#ifdef FLUX_RENDER_OFF_MAIN
  // Hosts that run UI code on the main thread draw here instead, so a slow UI
  // pass never holds back a frame. The mutex covers `layer`.
  dispatch_queue_t renderQueue = dispatch_queue_create(
      "flux.render", dispatch_queue_attr_make_with_qos_class(DISPATCH_QUEUE_SERIAL, QOS_CLASS_USER_INTERACTIVE, 0));
  std::mutex layerMutex;
#endif
  void setLayer(CALayer *next) {
#ifdef FLUX_RENDER_OFF_MAIN
    std::lock_guard<std::mutex> guard(layerMutex);
#endif
    layer = next;
  }
};

static bool mpvFlag(mpv_handle *mpv, const char *name) {
  char *value = gApi.mpv_get_property_string(mpv, name);
  bool flag = value && strcmp(value, "yes") == 0;
  if (value) gApi.mpv_free(value);
  return flag;
}

struct FluxPlayer {
  mpv_handle *mpv = nullptr;
  mpv_render_context *render = nullptr;
  flux_event_fn callback = nullptr;
  void *callbackContext = nullptr;
  std::thread eventThread;
  std::atomic<bool> running{false};
  std::atomic<bool> stopping{false};
  std::shared_ptr<FrameSignal> frameSignal = std::make_shared<FrameSignal>();

  // Owned by the event thread until it has been joined.
  bool fileLoaded = false;
  IOPMAssertionID displayAssertion = kIOPMNullAssertionID;
  IOPMAssertionID wakeAssertion = kIOPMNullAssertionID;

  NSView *view = nil;
  CALayer *layer = nil;
  CGLPixelFormatObj pixelFormat = nullptr;
  CGLContextObj cglContext = nullptr;
  std::mutex renderMutex;

  void emit(int kind, const char *name, const char *text, double number) {
    if (callback) callback(callbackContext, kind, name ? name : "", text ? text : "", number);
  }

  void scheduleFrame() {
    auto signal = frameSignal;
    if (signal->pending.exchange(true)) return;
#ifdef FLUX_RENDER_OFF_MAIN
    dispatch_async(signal->renderQueue, ^{
      signal->pending.store(false);
      CALayer *renderLayer;
      {
        std::lock_guard<std::mutex> guard(signal->layerMutex);
        renderLayer = signal->layer;
      }
      [renderLayer display];
      // This thread has no run loop to commit the frame.
      [CATransaction flush];
    });
#else
    dispatch_async(dispatch_get_main_queue(), ^{
      signal->pending.store(false);
      NSView *target = signal->view;
      CALayer *renderLayer = signal->layer;
      if (target && renderLayer && !target.hidden) [renderLayer setNeedsDisplay];
    });
#endif
  }

  /// The displayed video size, or zero before a video is loaded.
  NSSize videoSize() {
    auto number = [&](const char *name) {
      char *text = gApi.mpv_get_property_string(mpv, name);
      double value = text ? atof(text) : 0;
      if (text) gApi.mpv_free(text);
      return value;
    };
    double width = number("video-params/dw"), height = number("video-params/dh");
    return width > 0 && height > 0 ? NSMakeSize(width, height) : NSZeroSize;
  }

  /// Takes the video view out of the Picture in Picture panel. `closing` is
  /// set when the panel is already closing itself.
  void exitPip(bool closing = false);
  void updateDisplayPower();
  void handleEvent(mpv_event *event);
  void createRenderContext(CGLContextObj context);
  void destroyRenderContext();
  void destroy();
};

@interface FluxGLLayer : CAOpenGLLayer {
  // This lock belongs to the layer, so it remains valid after player teardown.
  std::mutex _ownerMutex;
#ifdef FLUX_RENDER_OFF_MAIN
  // A resize draws on the main thread while the render queue may be drawing.
  std::recursive_mutex _displayMutex;
#endif
}
- (void)detachPlayer;
@property(nonatomic, assign) FluxPlayer *owner;
@property(nonatomic, assign) CGLPixelFormatObj sharedPixelFormat;
@property(nonatomic, assign) CGLContextObj sharedContext;
@end

@implementation FluxGLLayer

- (instancetype)init {
  self = [super init];
  if (self) {
    self.asynchronous = NO;
    self.opaque = YES;
    self.needsDisplayOnBoundsChange = YES;
  }
  return self;
}

- (void)dealloc {
  if (_sharedContext) {
    CGLReleaseContext(_sharedContext);
    _sharedContext = nullptr;
  }
  if (_sharedPixelFormat) {
    CGLReleasePixelFormat(_sharedPixelFormat);
    _sharedPixelFormat = nullptr;
  }
}

- (CGLPixelFormatObj)copyCGLPixelFormatForDisplayMask:(uint32_t)mask {
  if (_sharedPixelFormat) return CGLRetainPixelFormat(_sharedPixelFormat);
  return [super copyCGLPixelFormatForDisplayMask:mask];
}

- (void)releaseCGLPixelFormat:(CGLPixelFormatObj)pixelFormat {
  if (pixelFormat) CGLReleasePixelFormat(pixelFormat);
}

- (CGLContextObj)copyCGLContextForPixelFormat:(CGLPixelFormatObj)pixelFormat {
  if (_sharedContext) return CGLRetainContext(_sharedContext);
  return [super copyCGLContextForPixelFormat:pixelFormat];
}

- (void)releaseCGLContext:(CGLContextObj)glContext {
  if (glContext) CGLReleaseContext(glContext);
}

#ifdef FLUX_RENDER_OFF_MAIN
- (void)display {
  std::lock_guard<std::recursive_mutex> guard(_displayMutex);
  [super display];
}
#endif

- (void)detachPlayer {
  std::lock_guard<std::mutex> guard(_ownerMutex);
  self.owner = nullptr;
}

- (BOOL)canDrawInCGLContext:(CGLContextObj)ctx
                pixelFormat:(CGLPixelFormatObj)pf
               forLayerTime:(CFTimeInterval)t
                displayTime:(const CVTimeStamp *)ts {
  std::lock_guard<std::mutex> guard(_ownerMutex);
  FluxPlayer *owner = self.owner;
  if (!owner) return NO;
  std::lock_guard<std::mutex> lock(owner->renderMutex);
  return owner->render != nullptr;
}

- (void)drawInCGLContext:(CGLContextObj)ctx
             pixelFormat:(CGLPixelFormatObj)pf
            forLayerTime:(CFTimeInterval)t
             displayTime:(const CVTimeStamp *)ts {
  std::lock_guard<std::mutex> guard(_ownerMutex);
  FluxPlayer *owner = self.owner;
  if (!owner) return;
  std::lock_guard<std::mutex> lock(owner->renderMutex);
  mpv_render_context *render = owner->render;
  if (!render) return;

  gApi.mpv_render_context_update(render);

  GLint viewport[4] = {0, 0, 0, 0};
  glGetIntegerv(GL_VIEWPORT, viewport);
  int width = viewport[2];
  int height = viewport[3];
  if (width <= 0 || height <= 0) {
    width = (int)llround(self.bounds.size.width * self.contentsScale);
    height = (int)llround(self.bounds.size.height * self.contentsScale);
  }
  if (width <= 0 || height <= 0) return;

  GLint framebuffer = 0;
  glGetIntegerv(GL_FRAMEBUFFER_BINDING, &framebuffer);
  mpv_opengl_fbo fbo = {(int)framebuffer, width, height, 0};
  int flip = 1;
  int block = 0;
  mpv_render_param params[] = {
      {MPV_RENDER_PARAM_OPENGL_FBO, &fbo},
      {MPV_RENDER_PARAM_FLIP_Y, &flip},
      {MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME, &block},
      {MPV_RENDER_PARAM_INVALID, nullptr},
  };
  gApi.mpv_render_context_render(render, params);
}

@end

@interface FluxVideoView : NSView
@property(nonatomic) NSSize sourceSize;
@property(nonatomic) BOOL hdrSource;
@property(nonatomic) int targetPeak;
- (void)updateOutput;
@property(nonatomic, assign) FluxPlayer *owner;
- (instancetype)initWithFrame:(NSRect)frame owner:(FluxPlayer *)owner;
@end

@implementation FluxVideoView

- (CALayer *)makeBackingLayer {
  return [[FluxGLLayer alloc] init];
}

- (instancetype)initWithFrame:(NSRect)frame owner:(FluxPlayer *)owner {
  self = [super initWithFrame:frame];
  if (self) {
    _owner = owner;
    self.wantsLayer = YES;
    self.layerContentsRedrawPolicy = NSViewLayerContentsRedrawDuringViewResize;
  }
  return self;
}

- (BOOL)isOpaque {
  return YES;
}

// GPUI's view sits above this one and owns every mouse and keyboard event.
- (NSView *)hitTest:(NSPoint)point {
  return nil;
}

- (BOOL)acceptsFirstResponder {
  return NO;
}

// Avoid allocating a full Retina drawable to upscale a smaller movie.
// Keep at least one pixel per point for libmpv's subtitle rasterizer.
- (void)updateScale {
  if (!self.window) return;
  CGFloat scale = self.window.backingScaleFactor;
  NSSize bounds = self.bounds.size;
  if (bounds.width > 0 && bounds.height > 0 && _sourceSize.width > 0 && _sourceSize.height > 0) {
    CGFloat native = MAX(_sourceSize.width / bounds.width, _sourceSize.height / bounds.height);
    scale = MIN(scale, MAX(1.0, native));
  }
  if (self.layer.contentsScale != scale) {
    self.layer.contentsScale = scale;
    [self.layer setNeedsDisplay];
  }
}

- (void)setFrameSize:(NSSize)size {
  [super setFrameSize:size];
  [self updateScale];
}

- (void)updateOutput {
  [self updateScale];
  FluxGLLayer *layer = (FluxGLLayer *)self.layer;
  if (!_owner || !self.window) return;
  BOOL edr = _hdrSource &&
      self.window.screen.maximumPotentialExtendedDynamicRangeColorComponentValue > 1.0;
  if (layer.wantsExtendedDynamicRangeContent != edr) {
    // Keep the encoded signal and the Core Animation color tag paired.
    CGColorSpaceRef space = edr ? CGColorSpaceCreateWithName(kCGColorSpaceITUR_2100_PQ) : nullptr;
    edr = space != nullptr;
    gApi.mpv_set_property_string(_owner->mpv, "target-prim", edr ? "bt.2020" : "auto");
    gApi.mpv_set_property_string(_owner->mpv, "target-trc", edr ? "pq" : "auto");
    layer.colorspace = space;
    layer.wantsExtendedDynamicRangeContent = edr;
    if (space) CGColorSpaceRelease(space);
  }
  // mpv uses 203 nits as diffuse white. Without an explicit peak it
  // assumes a 10,000-nit PQ display, clipping highlights on laptop panels.
  // Quantize headroom to avoid rebuilding shaders for tiny brightness changes.
  CGFloat headroom = self.window.screen.maximumExtendedDynamicRangeColorComponentValue;
  int peak = edr ? (int)llround(203.0 * floor(MAX(1.0, headroom) * 4) / 4) : 0;
  if (peak != _targetPeak) {
    _targetPeak = peak;
    gApi.mpv_set_property_string(_owner->mpv, "target-peak", peak ? std::to_string(peak).c_str() : "auto");
    [layer setNeedsDisplay];
  }
}

- (void)screenChanged:(NSNotification *)notification {
  [self updateOutput];
}

// PiP can move the same view to a different display, even at the same scale.
- (void)viewDidMoveToWindow {
  [super viewDidMoveToWindow];
  NSNotificationCenter *center = NSNotificationCenter.defaultCenter;
  [center removeObserver:self name:NSWindowDidChangeScreenNotification object:nil];
  [center removeObserver:self name:NSApplicationDidChangeScreenParametersNotification object:nil];
  if (self.window) {
    [center addObserver:self selector:@selector(screenChanged:)
                   name:NSApplicationDidChangeScreenParametersNotification object:nil];
    [center addObserver:self selector:@selector(screenChanged:)
                   name:NSWindowDidChangeScreenNotification object:self.window];
    [self updateOutput];
    [self.layer setNeedsDisplay];
  }
}

- (void)viewDidChangeBackingProperties {
  [super viewDidChangeBackingProperties];
  [self updateOutput];
}

@end

// MARK: - Picture in Picture

/// Transparent container for Picture in Picture controls. Passes hits outside
/// interactive controls through so dragging and double-clicking the video still work.
@interface FluxPipOverlay : NSView
@end

@implementation FluxPipOverlay
- (BOOL)isFlipped {
  return YES;
}
- (NSView *)hitTest:(NSPoint)point {
  if (self.hidden || self.alphaValue <= 0.01) return nil;
  NSView *hit = [super hitTest:point];
  return hit == self ? nil : hit;
}
@end

/// The panel's content: drag anywhere to move, double-click to return the
/// video to the player window. Controls appear only while hovering.
@interface FluxPipContent : NSView
@property(nonatomic, strong) FluxPipOverlay *controlsOverlay;
@property(nonatomic, strong) NSButton *closeButton;
@property(nonatomic, strong) NSButton *returnButton;
@property(nonatomic, strong) NSButton *playPauseButton;
@property(nonatomic, strong) NSButton *backButton;
@property(nonatomic, strong) NSButton *forwardButton;
@property(nonatomic, strong) NSView *timeline;
@property(nonatomic, strong) NSTrackingArea *hoverTrackingArea;
@property(nonatomic, assign) BOOL controlsVisible;
@property(nonatomic, assign) BOOL scrubbing;
@property(nonatomic, copy) void (^onShowControls)(void);
- (void)setControlsVisible:(BOOL)visible animated:(BOOL)animated;
- (void)refreshHoverAnimated:(BOOL)animated;
@end

@implementation FluxPipContent
- (BOOL)isFlipped {
  return YES;
}
- (void)updateTrackingAreas {
  [super updateTrackingAreas];
  if (self.hoverTrackingArea) {
    [self removeTrackingArea:self.hoverTrackingArea];
  }
  NSTrackingAreaOptions options =
      NSTrackingMouseEnteredAndExited | NSTrackingActiveAlways | NSTrackingInVisibleRect;
  self.hoverTrackingArea = [[NSTrackingArea alloc] initWithRect:self.bounds
                                                        options:options
                                                          owner:self
                                                       userInfo:nil];
  [self addTrackingArea:self.hoverTrackingArea];
  [self refreshHoverAnimated:NO];
}
- (void)mouseEntered:(NSEvent *)event {
  [self setControlsVisible:YES animated:YES];
}
- (void)mouseExited:(NSEvent *)event {
  if (self.scrubbing) return;
  [self setControlsVisible:NO animated:YES];
}
- (void)refreshHoverAnimated:(BOOL)animated {
  BOOL inside = NO;
  if (self.window && self.window.isVisible) {
    NSPoint point = [self convertPoint:self.window.mouseLocationOutsideOfEventStream fromView:nil];
    inside = NSPointInRect(point, self.bounds) || self.scrubbing;
  }
  [self setControlsVisible:inside animated:animated];
}
- (void)setControlsVisible:(BOOL)visible animated:(BOOL)animated {
  FluxPipOverlay *overlay = self.controlsOverlay;
  if (!overlay) return;
  BOOL alreadyMatched = _controlsVisible == visible &&
                        (visible ? (overlay.alphaValue >= 0.99 && !overlay.hidden)
                                 : (overlay.alphaValue <= 0.01 && overlay.hidden));
  if (alreadyMatched) return;
  _controlsVisible = visible;
  if (visible) {
    if (self.onShowControls) self.onShowControls();
    overlay.hidden = NO;
  }
  if (animated) {
    __weak FluxPipContent *weakSelf = self;
    [NSAnimationContext runAnimationGroup:^(NSAnimationContext *ctx) {
      ctx.duration = visible ? 0.15 : 0.25;
      overlay.animator.alphaValue = visible ? 1.0 : 0.0;
    }
        completionHandler:^{
          FluxPipContent *strongSelf = weakSelf;
          if (strongSelf && !strongSelf.controlsVisible) overlay.hidden = YES;
        }];
  } else {
    overlay.alphaValue = visible ? 1.0 : 0.0;
    overlay.hidden = !visible;
  }
}
- (void)mouseDown:(NSEvent *)event {
  if (event.clickCount == 2) {
    [self.window close];
  } else {
    [self.window performWindowDragWithEvent:event];
  }
}
- (void)layout {
  [super layout];
  self.controlsOverlay.frame = self.bounds;
  CGFloat width = NSWidth(self.bounds), height = NSHeight(self.bounds);
  CGFloat unit = std::min({width / 200.0, height / 116.0, 1.0});
  CGFloat inset = 8 * unit;
  CGFloat corner = 30 * unit;
  CGFloat transport = std::clamp(std::min(width / 6.5, height / 3.8), 28.0, 60.0) * unit;
  CGFloat skip = std::round(transport * 0.78);
  CGFloat gap = 14 * unit;
  CGFloat centerX = width / 2, centerY = height / 2;
  self.closeButton.frame = NSMakeRect(inset, inset, corner, corner);
  self.returnButton.frame = NSMakeRect(width - corner - inset, inset, corner, corner);
  self.playPauseButton.frame = NSMakeRect(centerX - transport / 2, centerY - transport / 2, transport, transport);
  self.backButton.frame = NSMakeRect(centerX - transport / 2 - gap - skip, centerY - skip / 2, skip, skip);
  self.forwardButton.frame = NSMakeRect(centerX + transport / 2 + gap, centerY - skip / 2, skip, skip);
  CGFloat timelineHeight = 30 * unit;
  self.timeline.frame = NSMakeRect(inset, height - inset - timelineHeight, width - 2 * inset, timelineHeight);
}
@end

@interface FluxPipButton : NSButton
@end

@implementation FluxPipButton
- (BOOL)acceptsFirstMouse:(NSEvent *)event {
  return YES;
}
- (void)highlight:(BOOL)flag {
  [super highlight:flag];
  self.layer.backgroundColor = [NSColor colorWithWhite:(flag ? 0.30 : 0.12) alpha:0.92].CGColor;
}
@end

@interface FluxPipSlider : NSSlider
@property(nonatomic, readonly) BOOL scrubbing;
@end

@implementation FluxPipSlider
- (BOOL)acceptsFirstMouse:(NSEvent *)event {
  return YES;
}
- (FluxPipContent *)pipContent {
  NSView *view = self.superview;
  while (view) {
    if ([view isKindOfClass:[FluxPipContent class]]) return (FluxPipContent *)view;
    view = view.superview;
  }
  return nil;
}
- (void)mouseDown:(NSEvent *)event {
  FluxPipContent *content = [self pipContent];
  _scrubbing = YES;
  content.scrubbing = YES;
  [super mouseDown:event];
  _scrubbing = NO;
  content.scrubbing = NO;
  [self sendAction:self.action to:self.target];
  [content refreshHoverAnimated:YES];
}
@end

/// A small always-on-top window, on every Space and over fullscreen apps,
/// that shows the playing core's video view. Closing it hands the view back.
@interface FluxPipPanel : NSPanel <NSWindowDelegate>
@property(nonatomic, assign) FluxPlayer *owner;
@property(nonatomic, weak) NSWindow *playerWindow;
@property(nonatomic, strong) FluxPipSlider *scrubber;
@property(nonatomic, strong) NSTextField *elapsedLabel;
@property(nonatomic, strong) NSTextField *remainingLabel;
@property(nonatomic, strong) NSTimer *timelineTimer;
- (void)installControls:(FluxPipContent *)content;
- (void)updatePlaybackButton;
- (void)updateTimelineNow;
@end

static double mpvNumber(mpv_handle *mpv, const char *name) {
  char *value = gApi.mpv_get_property_string(mpv, name);
  double number = value ? atof(value) : 0;
  if (value) gApi.mpv_free(value);
  return std::isfinite(number) ? number : 0;
}

static NSString *pipTime(double seconds) {
  NSInteger total = (NSInteger)std::max(0.0, seconds);
  if (total >= 3600) {
    return [NSString stringWithFormat:@"%ld:%02ld:%02ld", total / 3600, total / 60 % 60, total % 60];
  }
  return [NSString stringWithFormat:@"%ld:%02ld", total / 60, total % 60];
}

static void pipButtonImage(NSButton *button, NSString *name, NSString *label, CGFloat size) {
  NSImageSymbolConfiguration *config = [NSImageSymbolConfiguration configurationWithPointSize:size weight:NSFontWeightSemibold];
  button.image = [[NSImage imageWithSystemSymbolName:name accessibilityDescription:label] imageWithSymbolConfiguration:config];
  button.toolTip = label;
  button.accessibilityLabel = label;
}

static NSButton *pipButton(id target, SEL action, NSString *symbol, NSString *label, CGFloat size, CGFloat radius) {
  NSButton *button = [FluxPipButton buttonWithTitle:@"" target:target action:action];
  button.bordered = NO;
  button.imagePosition = NSImageOnly;
  button.imageScaling = NSImageScaleProportionallyDown;
  button.contentTintColor = NSColor.whiteColor;
  button.wantsLayer = YES;
  button.layer.cornerRadius = radius;
  button.layer.borderWidth = 1;
  button.layer.borderColor = [NSColor colorWithWhite:1 alpha:0.17].CGColor;
  [button highlight:NO];
  pipButtonImage(button, symbol, label, size);
  return button;
}

@implementation FluxPipPanel
- (BOOL)canBecomeKeyWindow {
  return NO;
}
- (BOOL)canBecomeMainWindow {
  return NO;
}
- (void)windowWillClose:(NSNotification *)notification {
  if (self.owner) self.owner->exitPip(true);
}
- (void)installControls:(FluxPipContent *)content {
  content.appearance = [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua];
  FluxPipOverlay *overlay = [[FluxPipOverlay alloc] initWithFrame:content.bounds];
  overlay.wantsLayer = YES;
  overlay.alphaValue = 0.0;
  overlay.hidden = YES;
  content.controlsOverlay = overlay;
  [content addSubview:overlay];

  __weak FluxPipPanel *weakSelf = self;
  content.onShowControls = ^{
    [weakSelf updatePlaybackButton];
    [weakSelf updateTimelineNow];
  };

  content.closeButton = pipButton(self, @selector(closePip:), @"xmark", @"Close Picture in Picture", 13, 9);
  content.returnButton = pipButton(self, @selector(returnToPlayer:), @"pip.exit", @"Return to Player", 15, 9);
  content.playPauseButton = pipButton(self, @selector(togglePlayback:), @"pause.fill", @"Pause", 24, 16);
  content.backButton = pipButton(self, @selector(skipBackward:), @"gobackward.10", @"Back 10 seconds", 18, 12);
  content.forwardButton = pipButton(self, @selector(skipForward:), @"goforward.10", @"Forward 10 seconds", 18, 12);
  for (NSButton *button in @[content.closeButton, content.returnButton, content.backButton, content.playPauseButton, content.forwardButton]) {
    [overlay addSubview:button];
  }

  self.elapsedLabel = [NSTextField labelWithString:@"0:00"];
  self.remainingLabel = [NSTextField labelWithString:@"−0:00"];
  for (NSTextField *label in @[self.elapsedLabel, self.remainingLabel]) {
    label.font = [NSFont monospacedDigitSystemFontOfSize:11 weight:NSFontWeightMedium];
    label.textColor = [NSColor colorWithWhite:0.88 alpha:1];
    [label setContentCompressionResistancePriority:NSLayoutPriorityRequired forOrientation:NSLayoutConstraintOrientationHorizontal];
  }
  self.scrubber = [[FluxPipSlider alloc] initWithFrame:NSZeroRect];
  self.scrubber.vertical = NO;
  self.scrubber.controlSize = NSControlSizeSmall;
  self.scrubber.minValue = 0;
  self.scrubber.maxValue = 1;
  self.scrubber.continuous = YES;
  self.scrubber.target = self;
  self.scrubber.action = @selector(scrub:);
  self.scrubber.accessibilityLabel = @"Playback position";
  self.scrubber.trackFillColor = NSColor.whiteColor;
  [self.scrubber setContentHuggingPriority:NSLayoutPriorityDefaultLow forOrientation:NSLayoutConstraintOrientationHorizontal];

  NSStackView *timeline = [NSStackView stackViewWithViews:@[self.elapsedLabel, self.scrubber, self.remainingLabel]];
  timeline.translatesAutoresizingMaskIntoConstraints = YES;
  timeline.distribution = NSStackViewDistributionFill;
  timeline.alignment = NSLayoutAttributeCenterY;
  timeline.edgeInsets = NSEdgeInsetsMake(0, 10, 0, 10);
  timeline.spacing = 8;
  timeline.wantsLayer = YES;
  timeline.layer.cornerRadius = 10;
  timeline.layer.backgroundColor = [NSColor colorWithWhite:0.10 alpha:0.92].CGColor;
  timeline.layer.borderWidth = 1;
  timeline.layer.borderColor = [NSColor colorWithWhite:1 alpha:0.17].CGColor;
  content.timeline = timeline;
  [overlay addSubview:timeline];
  [content setNeedsLayout:YES];

  [self updatePlaybackButton];
  [self updateTimelineNow];
  __weak FluxPipPanel *weakPanel = self;
  self.timelineTimer = [NSTimer scheduledTimerWithTimeInterval:0.25 repeats:YES block:^(NSTimer *) {
    [weakPanel updateTimeline];
  }];
}
- (void)updatePlaybackButton {
  if (!self.owner) return;
  auto *mpv = self.owner->mpv;
  bool playing = !mpvFlag(mpv, "pause") && !mpvFlag(mpv, "eof-reached");
  FluxPipContent *content = (FluxPipContent *)self.contentView;
  pipButtonImage(content.playPauseButton, playing ? @"pause.fill" : @"play.fill", playing ? @"Pause" : @"Play", 24);
}
- (void)updateTimeLabels:(double)position duration:(double)duration {
  NSString *elapsed = pipTime(position);
  NSString *remaining = [@"−" stringByAppendingString:pipTime(duration - position)];
  if (![self.elapsedLabel.stringValue isEqualToString:elapsed]) self.elapsedLabel.stringValue = elapsed;
  if (![self.remainingLabel.stringValue isEqualToString:remaining]) self.remainingLabel.stringValue = remaining;
}
- (void)updateTimelineNow {
  if (!self.owner || self.scrubber.scrubbing) return;
  auto *mpv = self.owner->mpv;
  double duration = std::max(0.0, mpvNumber(mpv, "duration"));
  double position = std::clamp(mpvNumber(mpv, "time-pos"), 0.0, duration);
  self.scrubber.enabled = duration > 0 && mpvFlag(mpv, "seekable");
  self.scrubber.maxValue = duration > 0 ? duration : 1;
  self.scrubber.doubleValue = position;
  [self updateTimeLabels:position duration:duration];
}
- (void)updateTimeline {
  FluxPipContent *content = (FluxPipContent *)self.contentView;
  if (!content.controlsVisible && !self.scrubber.scrubbing) return;
  [self updateTimelineNow];
}
- (void)scrub:(FluxPipSlider *)slider {
  if (!self.owner || !slider.enabled) return;
  [self updateTimeLabels:slider.doubleValue duration:slider.maxValue];
  if (slider.scrubbing) return;
  auto seconds = std::to_string(slider.doubleValue);
  const char *command[] = {"seek", seconds.c_str(), "absolute+exact", nullptr};
  gApi.mpv_command(self.owner->mpv, command);
}
- (void)skipBackward:(id)sender {
  if (!self.owner) return;
  const char *command[] = {"seek", "-10", "relative+exact", nullptr};
  gApi.mpv_command(self.owner->mpv, command);
}
- (void)skipForward:(id)sender {
  if (!self.owner) return;
  const char *command[] = {"seek", "10", "relative+exact", nullptr};
  gApi.mpv_command(self.owner->mpv, command);
}
- (void)closePip:(id)sender {
  [self close];
}
- (void)togglePlayback:(id)sender {
  if (!self.owner) return;
  auto *mpv = self.owner->mpv;
  if (mpvFlag(mpv, "eof-reached")) {
    const char *command[] = {"seek", "0", "absolute+exact", nullptr};
    if (gApi.mpv_command(mpv, command) >= 0) gApi.mpv_set_property_string(mpv, "pause", "no");
  } else {
    const char *command[] = {"cycle", "pause", nullptr};
    gApi.mpv_command(mpv, command);
  }
}
- (void)returnToPlayer:(id)sender {
  NSWindow *window = self.playerWindow;
  [self close];
  [NSApp activate];
  if (window.isMiniaturized) [window deminiaturize:nil];
  [window makeKeyAndOrderFront:nil];
}
@end

void FluxPlayer::exitPip(bool closing) {
  FluxPipPanel *panel = (FluxPipPanel *)frameSignal->pip;
  if (!panel) return;
  frameSignal->pip = nil;
  [panel.timelineTimer invalidate];
  panel.timelineTimer = nil;
  panel.owner = nullptr;
  [view removeFromSuperview];
  view.autoresizingMask = NSViewNotSizable;
  if (!closing) [panel close];
}

static void noopGenQueries(GLsizei n, GLuint *ids) {
  if (!ids) return;
  for (GLsizei i = 0; i < n; ++i) ids[i] = (GLuint)(i + 1);
}
static void noopDeleteQueries(GLsizei, const GLuint *) {}
static void noopBeginQuery(GLenum, GLuint) {}
static void noopEndQuery(GLenum) {}
static void noopQueryCounter(GLuint, GLenum) {}
static void noopGetQueryObjectiv(GLuint, GLenum pname, GLint *params) {
  if (params) *params = (pname == GL_QUERY_RESULT_AVAILABLE) ? GL_TRUE : 0;
}
static void noopGetQueryObjectuiv(GLuint, GLenum pname, GLuint *params) {
  if (params) *params = (pname == GL_QUERY_RESULT_AVAILABLE) ? GL_TRUE : 0;
}
static void noopGetQueryObjecti64v(GLuint, GLenum pname, GLint64 *params) {
  if (params) *params = (pname == GL_QUERY_RESULT_AVAILABLE) ? GL_TRUE : 0;
}
static void noopGetQueryObjectui64v(GLuint, GLenum pname, GLuint64 *params) {
  if (params) *params = (pname == GL_QUERY_RESULT_AVAILABLE) ? GL_TRUE : 0;
}

void FluxPlayer::createRenderContext(CGLContextObj) {
  std::lock_guard<std::mutex> lock(renderMutex);
  if (render || !mpv) return;

  mpv_opengl_init_params glInit = {
      [](void *, const char *name) -> void * {
        // Stub GL timer queries to no-ops so libmpv's gl_timer_start/stop never
        // triggers synchronous AppleMetalOpenGLRenderer Metal flushes per frame.
        if (name) {
          if (strcmp(name, "glGenQueries") == 0) return (void *)noopGenQueries;
          if (strcmp(name, "glDeleteQueries") == 0) return (void *)noopDeleteQueries;
          if (strcmp(name, "glBeginQuery") == 0) return (void *)noopBeginQuery;
          if (strcmp(name, "glEndQuery") == 0) return (void *)noopEndQuery;
          if (strcmp(name, "glQueryCounter") == 0) return (void *)noopQueryCounter;
          if (strcmp(name, "glGetQueryObjectiv") == 0) return (void *)noopGetQueryObjectiv;
          if (strcmp(name, "glGetQueryObjectuiv") == 0) return (void *)noopGetQueryObjectuiv;
          if (strcmp(name, "glGetQueryObjecti64v") == 0 || strcmp(name, "glGetQueryObjecti64vEXT") == 0) {
            return (void *)noopGetQueryObjecti64v;
          }
          if (strcmp(name, "glGetQueryObjectui64v") == 0 || strcmp(name, "glGetQueryObjectui64vEXT") == 0) {
            return (void *)noopGetQueryObjectui64v;
          }
        }
        return (void *)dlsym(RTLD_DEFAULT, name);
      },
      nullptr,
  };
  mpv_render_param params[] = {
      {MPV_RENDER_PARAM_API_TYPE, (void *)MPV_RENDER_API_TYPE_OPENGL},
      {MPV_RENDER_PARAM_OPENGL_INIT_PARAMS, &glInit},
      {MPV_RENDER_PARAM_INVALID, nullptr},
  };
  mpv_render_context *created = nullptr;
  int result = gApi.mpv_render_context_create(&created, mpv, params);
  if (result < 0) {
    emit(kPayloadError, "", (std::string("Could not start the video renderer: ") + gApi.mpv_error_string(result)).c_str(), 0);
    return;
  }
  render = created;
  gApi.mpv_render_context_set_update_callback(
      render, [](void *data) { static_cast<FluxPlayer *>(data)->scheduleFrame(); }, this);
  scheduleFrame();
  emit(kPayloadEvent, "render-ready", "", 0);
}

void FluxPlayer::destroyRenderContext() {
  std::lock_guard<std::mutex> lock(renderMutex);
  if (render) {
    if (cglContext) CGLSetCurrentContext(cglContext);
    gApi.mpv_render_context_set_update_callback(render, nullptr, nullptr);
    gApi.mpv_render_context_free(render);
    CGLSetCurrentContext(nullptr);
    render = nullptr;
  }
  if (cglContext) {
    CGLReleaseContext(cglContext);
    cglContext = nullptr;
  }
  if (pixelFormat) {
    CGLReleasePixelFormat(pixelFormat);
    pixelFormat = nullptr;
  }
}

void FluxPlayer::updateDisplayPower() {
  bool playingVideo = fileLoaded && !mpvFlag(mpv, "pause") && !mpvFlag(mpv, "eof-reached")
                      && videoSize().width > 0 && !mpvFlag(mpv, "current-tracks/video/albumart");
  if (playingVideo) {
    if (displayAssertion != kIOPMNullAssertionID) return;
    constexpr IOPMAssertionLevel level = kIOPMAssertionLevelOn;
    if (IOPMAssertionCreateWithName(kIOPMAssertionTypePreventUserIdleDisplaySleep, level,
                                   CFSTR("Flux video playback"), &displayAssertion) == kIOReturnSuccess) {
      // Keeping an idle display awake and waking an already idle display are
      // separate requests. Wake once per start or resume.
      IOPMAssertionDeclareUserActivity(CFSTR("Flux started video playback"), kIOPMUserActiveLocal, &wakeAssertion);
    }
    return;
  }
  if (displayAssertion != kIOPMNullAssertionID) {
    IOPMAssertionRelease(displayAssertion);
    displayAssertion = kIOPMNullAssertionID;
  }
  if (wakeAssertion != kIOPMNullAssertionID) {
    IOPMAssertionRelease(wakeAssertion);
    wakeAssertion = kIOPMNullAssertionID;
  }
}

void FluxPlayer::handleEvent(mpv_event *event) {
  switch (event->event_id) {
    case MPV_EVENT_LOG_MESSAGE: {
      auto *message = (mpv_event_log_message *)event->data;
      if (message && message->level && strcmp(message->level, "error") == 0) {
        fprintf(stderr, "[Flux mpv] %s", message->text ? message->text : "Playback error\n");
      }
      break;
    }
    case MPV_EVENT_FILE_LOADED:
      fileLoaded = true;
      updateDisplayPower();
      emit(kPayloadEvent, "loaded", "", 0);
      break;
    case MPV_EVENT_VIDEO_RECONFIG: {
      updateDisplayPower();
      emit(kPayloadEvent, "video-reconfig", "", 0);
      auto signal = frameSignal;
      NSSize size = videoSize();
      char *gamma = gApi.mpv_get_property_string(mpv, "video-params/gamma");
      bool hdr = gamma && (strcmp(gamma, "pq") == 0 || strcmp(gamma, "hlg") == 0);
      if (gamma) gApi.mpv_free(gamma);
      dispatch_async(dispatch_get_main_queue(), ^{
        FluxVideoView *video = (FluxVideoView *)signal->view;
        video.sourceSize = size;
        video.hdrSource = hdr;
        [video updateOutput];
        if (signal->pip && size.width > 0) signal->pip.contentAspectRatio = size;
      });
      break;
    }
    case MPV_EVENT_PLAYBACK_RESTART:
      updateDisplayPower();
      emit(kPayloadEvent, "playback-restart", "", 0);
      break;
    case MPV_EVENT_END_FILE: {
      fileLoaded = false;
      updateDisplayPower();
      auto *end = (mpv_event_end_file *)event->data;
      if (!end) break;
      if (end->reason == MPV_END_FILE_REASON_EOF) {
        emit(kPayloadEvent, "ended", "", 0);
      } else if (end->reason == MPV_END_FILE_REASON_ERROR) {
        emit(kPayloadError, "", (std::string("Playback failed: ") + gApi.mpv_error_string(end->error)).c_str(), 0);
      } else {
        emit(kPayloadEvent, "stopped", "", 0);
      }
      break;
    }
    case MPV_EVENT_PROPERTY_CHANGE: {
      auto *property = (mpv_event_property *)event->data;
      if (!property || !property->name) break;
      if (property->format == MPV_FORMAT_NONE || !property->data) {
        // track-list and friends are observed without a value: Rust re-reads
        // the structured sub-properties it needs.
        emit(kPayloadEvent, (std::string("changed:") + property->name).c_str(), "", 0);
        break;
      }
      switch (property->format) {
        case MPV_FORMAT_DOUBLE:
          emit(kPayloadPropertyNumber, property->name, "", *(double *)property->data);
          break;
        case MPV_FORMAT_FLAG:
          emit(kPayloadPropertyFlag, property->name, "", *(int *)property->data != 0 ? 1 : 0);
          if (strcmp(property->name, "pause") == 0 || strcmp(property->name, "eof-reached") == 0) {
            updateDisplayPower();
            auto signal = frameSignal;
            dispatch_async(dispatch_get_main_queue(), ^{
              [(FluxPipPanel *)signal->pip updatePlaybackButton];
            });
          }
          break;
        case MPV_FORMAT_INT64:
          emit(kPayloadPropertyInt, property->name, "", (double)*(int64_t *)property->data);
          break;
        case MPV_FORMAT_STRING: {
          const char *text = *(char **)property->data;
          emit(kPayloadPropertyString, property->name, text ? text : "", 0);
          break;
        }
        default:
          break;
      }
      break;
    }
    case MPV_EVENT_SHUTDOWN:
      fileLoaded = false;
      updateDisplayPower();
      running.store(false);
      break;
    default:
      break;
  }
}

void FluxPlayer::destroy() {
  if (stopping.exchange(true)) return;
  running.store(false);
  if (mpv) gApi.mpv_wakeup(mpv);
  if (eventThread.joinable()) eventThread.join();
  fileLoaded = false;
  updateDisplayPower();
  callback = nullptr;

  auto teardown = ^{
    exitPip();
    frameSignal->view = nil;
    frameSignal->setLayer(nil);
    if ([view isKindOfClass:[FluxVideoView class]]) {
      ((FluxVideoView *)view).owner = nullptr;
    }
    if ([layer isKindOfClass:[FluxGLLayer class]]) {
      [(FluxGLLayer *)layer detachPlayer];
    }
    destroyRenderContext();
    if (view) {
      [view removeFromSuperview];
      view = nil;
    }
    layer = nil;
  };
  if ([NSThread isMainThread]) teardown();
  else dispatch_sync(dispatch_get_main_queue(), teardown);

  if (mpv) {
    gApi.mpv_terminate_destroy(mpv);
    mpv = nullptr;
  }
}

// MARK: - C ABI

extern "C" {

FluxPlayer *flux_player_create(const char *libmpvPath, flux_event_fn callback, void *context, char *error,
                                 size_t errorLength) {
  std::string loadError;
  if (!libmpvPath || !loadLibmpv(libmpvPath, loadError)) {
    copyError(loadError.empty() ? "No libmpv path" : loadError, error, errorLength);
    return nullptr;
  }
  auto *player = new FluxPlayer();
  player->callback = callback;
  player->callbackContext = context;
  player->mpv = gApi.mpv_create();
  if (!player->mpv) {
    delete player;
    copyError("Could not create the libmpv player", error, errorLength);
    return nullptr;
  }

  mpv_handle *mpv = player->mpv;
  applyOfflineOptions(mpv);
  // Local playback only needs a short demux queue. With the network
  // cache enabled mpv uses the larger time target, bounded for high bitrates.
  gApi.mpv_set_property_string(mpv, "demuxer-readahead-secs", "3");
  gApi.mpv_set_property_string(mpv, "cache-secs", "20");
  gApi.mpv_set_property_string(mpv, "demuxer-max-bytes", "67108864");
  gApi.mpv_set_property_string(mpv, "demuxer-max-back-bytes", "8388608");
  gApi.mpv_set_property_string(mpv, "cache-pause", "yes");
  gApi.mpv_set_property_string(mpv, "vo", "libmpv");
  gApi.mpv_set_property_string(mpv, "ao", "coreaudio");
  gApi.mpv_set_property_string(mpv, "hwdec", "auto-safe");
  // Match the drawable depth even when the source is 10-bit HDR.
  gApi.mpv_set_property_string(mpv, "dither-depth", "8");
  // Avoid waiting for the frame's target time on AppKit's main thread.
  gApi.mpv_set_property_string(mpv, "video-timing-offset", "0");
  gApi.mpv_set_property_string(mpv, "keep-open", "yes");
  gApi.mpv_set_property_string(mpv, "idle", "yes");
  gApi.mpv_set_property_string(mpv, "pause", "yes");
  // Local playback: pick up sidecar subtitles (`Movie.en.srt` beside
  // `Movie.mkv`) the way a file browser user expects; no external audio.
  gApi.mpv_set_property_string(mpv, "sub-auto", "fuzzy");
  gApi.mpv_set_property_string(mpv, "audio-file-auto", "no");
  gApi.mpv_set_property_string(mpv, "title", "Flux");
  gApi.mpv_set_property_string(mpv, "hr-seek", "yes");

  int result = gApi.mpv_initialize(mpv);
  if (result < 0) {
    copyError(std::string("Could not initialise libmpv: ") + gApi.mpv_error_string(result), error, errorLength);
    gApi.mpv_terminate_destroy(mpv);
    delete player;
    return nullptr;
  }

  for (const auto &[name, format] : std::vector<std::pair<const char *, mpv_format>>{
           {"time-pos", MPV_FORMAT_DOUBLE},
           {"duration", MPV_FORMAT_DOUBLE},
           {"pause", MPV_FORMAT_FLAG},
           {"paused-for-cache", MPV_FORMAT_FLAG},
           {"demuxer-cache-time", MPV_FORMAT_DOUBLE},
           {"volume", MPV_FORMAT_DOUBLE},
           {"mute", MPV_FORMAT_FLAG},
           {"speed", MPV_FORMAT_DOUBLE},
           {"aid", MPV_FORMAT_INT64},
           {"sid", MPV_FORMAT_INT64},
           {"sub-delay", MPV_FORMAT_DOUBLE},
           {"sub-pos", MPV_FORMAT_DOUBLE},
           {"sub-visibility", MPV_FORMAT_FLAG},
           {"eof-reached", MPV_FORMAT_FLAG},
           {"media-title", MPV_FORMAT_STRING},
           {"track-list", MPV_FORMAT_NONE},
           {"chapter-list", MPV_FORMAT_NONE},
       }) {
    gApi.mpv_observe_property(mpv, 0, name, format);
  }

  player->running.store(true);
  player->eventThread = std::thread([player]() {
    while (player->running.load() && !player->stopping.load()) {
      mpv_event *event = gApi.mpv_wait_event(player->mpv, -1.0);
      if (!event || event->event_id == MPV_EVENT_NONE) continue;
      player->handleEvent(event);
    }
  });
  return player;
}

/// Puts the video surface into the window that owns `gpuiView`, directly
/// below it, filling the window and following its size. Main thread only.
/// Creates the video view and its libmpv render context. The view is not put
/// in any hierarchy: the caller hands it to GPUI (`NativeView`), which owns its
/// frame, order and visibility. `outView` stays valid while the player lives.
int flux_player_attach(FluxPlayer *player, void **outView) {
  if (!player || !outView) return -1;
  if (![NSThread isMainThread]) return -2;
  // CAOpenGLLayer can present packed RGB10_A2 with red and blue reversed
  // on Apple Silicon. Keep RGBA8 for both SDR and PQ-tagged EDR output.
  CGLPixelFormatAttribute attributes[] = {
      kCGLPFAAccelerated,
      kCGLPFADoubleBuffer,
      kCGLPFAOpenGLProfile,
      (CGLPixelFormatAttribute)kCGLOGLPVersion_3_2_Core,
      kCGLPFAColorSize,
      (CGLPixelFormatAttribute)24,
      kCGLPFAAlphaSize,
      (CGLPixelFormatAttribute)8,
      kCGLPFAAllowOfflineRenderers,
      kCGLPFASupportsAutomaticGraphicsSwitching,
      (CGLPixelFormatAttribute)0,
  };
  CGLPixelFormatObj pixelFormat = nullptr;
  GLint count = 0;
  if (CGLChoosePixelFormat(attributes, &pixelFormat, &count) != kCGLNoError || !pixelFormat) return -4;
  CGLContextObj context = nullptr;
  if (CGLCreateContext(pixelFormat, nullptr, &context) != kCGLNoError || !context) {
    CGLReleasePixelFormat(pixelFormat);
    return -4;
  }

  FluxVideoView *video = [[FluxVideoView alloc] initWithFrame:NSMakeRect(0, 0, 640, 360) owner:player];
  FluxGLLayer *layer = (FluxGLLayer *)video.layer;
  layer.owner = player;
  layer.sharedPixelFormat = CGLRetainPixelFormat(pixelFormat);
  layer.sharedContext = CGLRetainContext(context);
  layer.contentsScale = NSScreen.mainScreen ? NSScreen.mainScreen.backingScaleFactor : 2.0;

  player->pixelFormat = pixelFormat;
  player->cglContext = context;
  player->view = video;
  player->layer = layer;
  player->frameSignal->view = video;
  player->frameSignal->setLayer(layer);
  *outView = (__bridge void *)video;

  CGLSetCurrentContext(context);
  player->createRenderContext(context);
  CGLSetCurrentContext(nullptr);
  return player->render ? 0 : -5;
}

int flux_player_load(FluxPlayer *player, const char *path, double startSeconds) {
  if (!player || !path || (path[0] != '/' && strncmp(path, "http://", 7) != 0 && strncmp(path, "https://", 8) != 0)) return MPV_ERROR_INVALID_PARAMETER;
  std::string options;
  if (startSeconds > 0) options = "start=+" + std::to_string(startSeconds);
  gApi.mpv_set_property_string(player->mpv, "pause", "no");
  const char *command[] = {"loadfile", path, "replace", "-1", options.empty() ? nullptr : options.c_str(), nullptr};
  return gApi.mpv_command(player->mpv, command);
}

int flux_player_command(FluxPlayer *player, const char **args) {
  if (!player || !args) return MPV_ERROR_INVALID_PARAMETER;
  return gApi.mpv_command(player->mpv, args);
}

int flux_player_set_property(FluxPlayer *player, const char *name, const char *value) {
  if (!player || !name || !value) return MPV_ERROR_INVALID_PARAMETER;
  return gApi.mpv_set_property_string(player->mpv, name, value);
}

/// Returned strings are released with `flux_free`.
char *flux_player_get_property(FluxPlayer *player, const char *name) {
  if (!player || !name) return nullptr;
  return gApi.mpv_get_property_string(player->mpv, name);
}

void flux_free(char *value) {
  if (value && gApi.mpv_free) gApi.mpv_free(value);
}

const char *flux_error_string(int code) {
  return gApi.mpv_error_string ? gApi.mpv_error_string(code) : "libmpv is not loaded";
}

void flux_player_redraw(FluxPlayer *player) {
  if (player) player->scheduleFrame();
}

/// Moves the video view, which must not be in any view hierarchy, into a new
/// Picture in Picture panel at the bottom right of `nearView`'s screen. Main
/// thread only.
int flux_pip_enter(FluxPlayer *player, void *nearView) {
  if (!player || !player->view || ![NSThread isMainThread]) return -1;
  if (player->frameSignal->pip) return 0;
  if (player->view.superview) return -2;
  NSSize video = player->videoSize();
  if (video.width <= 0) video = NSMakeSize(16, 9);
  CGFloat width = 400, height = std::round(width * video.height / video.width);
  if (height > 400) {
    height = 400;
    width = std::round(height * video.width / video.height);
  }
  NSWindow *main = ((__bridge NSView *)nearView).window;
  NSScreen *screen = main.screen ?: NSScreen.mainScreen;
  NSRect visible = screen.visibleFrame;
  NSRect frame = NSMakeRect(NSMaxX(visible) - width - 20, NSMinY(visible) + 20, width, height);

  FluxPipPanel *panel = [[FluxPipPanel alloc]
      initWithContentRect:frame
                styleMask:NSWindowStyleMaskTitled | NSWindowStyleMaskClosable | NSWindowStyleMaskResizable |
                          NSWindowStyleMaskFullSizeContentView | NSWindowStyleMaskNonactivatingPanel
                  backing:NSBackingStoreBuffered
                    defer:NO];
  panel.owner = player;
  panel.playerWindow = main;
  panel.delegate = panel;
  panel.title = @"Picture in Picture";
  panel.titleVisibility = NSWindowTitleHidden;
  panel.titlebarAppearsTransparent = YES;
  [panel standardWindowButton:NSWindowCloseButton].hidden = YES;
  [panel standardWindowButton:NSWindowMiniaturizeButton].hidden = YES;
  [panel standardWindowButton:NSWindowZoomButton].hidden = YES;
  panel.releasedWhenClosed = NO;
  panel.hidesOnDeactivate = NO;
  panel.floatingPanel = YES;
  panel.level = NSFloatingWindowLevel;
  panel.collectionBehavior = NSWindowCollectionBehaviorCanJoinAllSpaces |
                             NSWindowCollectionBehaviorFullScreenAuxiliary;
  panel.contentAspectRatio = video;
  panel.contentMinSize = NSMakeSize(200, std::round(200 * video.height / video.width));
  panel.backgroundColor = NSColor.blackColor;

  FluxPipContent *content = [[FluxPipContent alloc] initWithFrame:NSMakeRect(0, 0, width, height)];
  panel.contentView = content;
  player->view.frame = content.bounds;
  player->view.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
  [content addSubview:player->view];
  [panel installControls:content];
  player->frameSignal->pip = panel;
  [panel orderFrontRegardless];
  [content refreshHoverAnimated:NO];
  player->scheduleFrame();
  return 0;
}

/// Takes the video view out of the panel and closes it. Main thread only.
void flux_pip_exit(FluxPlayer *player) {
  if (player && [NSThread isMainThread]) player->exitPip();
}

int flux_pip_active(FluxPlayer *player) {
  return player && player->frameSignal->pip ? 1 : 0;
}

/// The panel's frame in top-left screen points, for self-test screenshots.
int flux_pip_frame(FluxPlayer *player, double *out) {
  NSPanel *panel = player ? player->frameSignal->pip : nil;
  NSScreen *primary = NSScreen.screens.firstObject;
  if (!panel || !primary || !out) return -1;
  NSRect frame = panel.frame;
  out[0] = frame.origin.x;
  out[1] = primary.frame.size.height - (frame.origin.y + frame.size.height);
  out[2] = frame.size.width;
  out[3] = frame.size.height;
  return 0;
}

void flux_player_destroy(FluxPlayer *player) {
  if (!player) return;
  player->destroy();
  delete player;
}

}  // extern "C"
