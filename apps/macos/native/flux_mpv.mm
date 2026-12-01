/// libmpv bridge for the GPUI player.
///
/// libmpv embed for the Mac app
/// with its N-API layer replaced by a small C ABI that Rust calls directly:
///
/// - the same runtime `dlopen` loader, so a Homebrew or bundled libmpv works;
/// - the same `NSOpenGLView` render surface, inserted *below* GPUI's Metal view
///   , so GPUI paints
///   its controls over the video in one window;
/// - the same observed properties and event mapping, delivered through a C
///   callback instead of a N-API threadsafe function;
/// - plus a headless second core that renders seek previews in software, so
///   preview scrubbing never touches the playing core.
///
/// The player only opens local filesystem paths. Network protocols, ytdl,
/// scripts and user config are disabled on both cores.
#import <AppKit/AppKit.h>
#import <OpenGL/OpenGL.h>
#import <OpenGL/gl3.h>
#import <QuartzCore/QuartzCore.h>
#include <dlfcn.h>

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

#include "mpv/client.h"
#include "mpv/render.h"
#include "mpv/render_gl.h"

// MARK: - libmpv entry points (loaded at runtime)

struct MpvApi {
  void *handle = nullptr;

  mpv_handle *(*mpv_create)(void) = nullptr;
  int (*mpv_initialize)(mpv_handle *) = nullptr;
  void (*mpv_terminate_destroy)(mpv_handle *) = nullptr;
  void (*mpv_wakeup)(mpv_handle *) = nullptr;
  const char *(*mpv_error_string)(int) = nullptr;
  char *(*mpv_get_property_string)(mpv_handle *, const char *) = nullptr;
  int (*mpv_set_property_string)(mpv_handle *, const char *, const char *) = nullptr;
  int (*mpv_set_property)(mpv_handle *, const char *, mpv_format, void *) = nullptr;
  int (*mpv_command)(mpv_handle *, const char **) = nullptr;
  int (*mpv_observe_property)(mpv_handle *, uint64_t, const char *, mpv_format) = nullptr;
  mpv_event *(*mpv_wait_event)(mpv_handle *, double) = nullptr;
  void (*mpv_free)(void *) = nullptr;

  int (*mpv_render_context_create)(mpv_render_context **, mpv_handle *, mpv_render_param *) = nullptr;
  void (*mpv_render_context_free)(mpv_render_context *) = nullptr;
  void (*mpv_render_context_set_update_callback)(mpv_render_context *, mpv_render_update_fn, void *) = nullptr;
  int (*mpv_render_context_render)(mpv_render_context *, mpv_render_param *) = nullptr;
  uint64_t (*mpv_render_context_update)(mpv_render_context *) = nullptr;

  bool load(const std::string &path, std::string &error) {
    handle = dlopen(path.c_str(), RTLD_NOW | RTLD_LOCAL);
    if (!handle) {
      const char *reason = dlerror();
      error = reason ? reason : "Could not load libmpv";
      return false;
    }
#define FLUX_LOAD_SYMBOL(field, name)                \
  do {                                                \
    *(void **)(&field) = dlsym(handle, name);         \
    if (!field) {                                     \
      error = std::string("libmpv is missing ") + name; \
      dlclose(handle);                                \
      *this = MpvApi{};                               \
      return false;                                   \
    }                                                 \
  } while (0)
    FLUX_LOAD_SYMBOL(mpv_create, "mpv_create");
    FLUX_LOAD_SYMBOL(mpv_initialize, "mpv_initialize");
    FLUX_LOAD_SYMBOL(mpv_terminate_destroy, "mpv_terminate_destroy");
    FLUX_LOAD_SYMBOL(mpv_wakeup, "mpv_wakeup");
    FLUX_LOAD_SYMBOL(mpv_error_string, "mpv_error_string");
    FLUX_LOAD_SYMBOL(mpv_get_property_string, "mpv_get_property_string");
    FLUX_LOAD_SYMBOL(mpv_set_property_string, "mpv_set_property_string");
    FLUX_LOAD_SYMBOL(mpv_set_property, "mpv_set_property");
    FLUX_LOAD_SYMBOL(mpv_command, "mpv_command");
    FLUX_LOAD_SYMBOL(mpv_observe_property, "mpv_observe_property");
    FLUX_LOAD_SYMBOL(mpv_wait_event, "mpv_wait_event");
    FLUX_LOAD_SYMBOL(mpv_free, "mpv_free");
    FLUX_LOAD_SYMBOL(mpv_render_context_create, "mpv_render_context_create");
    FLUX_LOAD_SYMBOL(mpv_render_context_free, "mpv_render_context_free");
    FLUX_LOAD_SYMBOL(mpv_render_context_set_update_callback, "mpv_render_context_set_update_callback");
    FLUX_LOAD_SYMBOL(mpv_render_context_render, "mpv_render_context_render");
    FLUX_LOAD_SYMBOL(mpv_render_context_update, "mpv_render_context_update");
#undef FLUX_LOAD_SYMBOL
    return true;
  }
};

static MpvApi gApi;
static std::once_flag gApiOnce;
static std::string gApiError;

static bool loadLibmpv(const std::string &path, std::string &error) {
  std::call_once(gApiOnce, [&]() { gApi.load(path, gApiError); });
  if (!gApi.handle) error = gApiError.empty() ? "libmpv is not loaded" : gApiError;
  return gApi.handle != nullptr;
}

static void copyError(const std::string &message, char *buffer, size_t length) {
  if (!buffer || length == 0) return;
  snprintf(buffer, length, "%s", message.c_str());
}

/// Options shared by the playback and preview cores: local files only, no
/// user configuration, no scripts, nothing that could reach the network.
static void applyOfflineOptions(mpv_handle *mpv) {
  gApi.mpv_set_property_string(mpv, "config", "no");
  gApi.mpv_set_property_string(mpv, "load-scripts", "no");
  gApi.mpv_set_property_string(mpv, "ytdl", "no");
  gApi.mpv_set_property_string(mpv, "osc", "no");
  gApi.mpv_set_property_string(mpv, "input-default-bindings", "no");
  gApi.mpv_set_property_string(mpv, "input-vo-keyboard", "no");
  gApi.mpv_set_property_string(mpv, "save-position-on-quit", "no");
  gApi.mpv_set_property_string(mpv, "resume-playback", "no");
  gApi.mpv_set_property_string(mpv, "access-references", "no");
  gApi.mpv_set_property_string(mpv, "load-unsafe-playlists", "no");
  gApi.mpv_set_property_string(mpv, "cache", "no");
  gApi.mpv_set_property_string(mpv, "terminal", "no");
}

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
  NSPanel *pip = nil;
};

struct FluxPlayer {
  mpv_handle *mpv = nullptr;
  mpv_render_context *render = nullptr;
  flux_event_fn callback = nullptr;
  void *callbackContext = nullptr;
  std::thread eventThread;
  std::atomic<bool> running{false};
  std::atomic<bool> stopping{false};
  std::shared_ptr<FrameSignal> frameSignal = std::make_shared<FrameSignal>();

  NSView *view = nil;
  std::mutex renderMutex;

  void emit(int kind, const char *name, const char *text, double number) {
    if (callback) callback(callbackContext, kind, name ? name : "", text ? text : "", number);
  }

  void scheduleFrame() {
    auto signal = frameSignal;
    if (signal->pending.exchange(true)) return;
    dispatch_async(dispatch_get_main_queue(), ^{
      signal->pending.store(false);
      NSView *target = signal->view;
      if (target && !target.hidden) [target setNeedsDisplay:YES];
    });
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
  void handleEvent(mpv_event *event);
  void createRenderContext(CGLContextObj context);
  void destroyRenderContext();
  void destroy();
};

@interface FluxGLView : NSOpenGLView
@property(nonatomic, assign) FluxPlayer *owner;
- (instancetype)initWithFrame:(NSRect)frame owner:(FluxPlayer *)owner;
@end

@implementation FluxGLView

- (instancetype)initWithFrame:(NSRect)frame owner:(FluxPlayer *)owner {
  NSOpenGLPixelFormatAttribute attributes[] = {
      NSOpenGLPFAAccelerated,
      NSOpenGLPFADoubleBuffer,
      NSOpenGLPFAOpenGLProfile,
      (NSOpenGLPixelFormatAttribute)NSOpenGLProfileVersion3_2Core,
      NSOpenGLPFAColorSize,
      (NSOpenGLPixelFormatAttribute)24,
      NSOpenGLPFAAlphaSize,
      (NSOpenGLPixelFormatAttribute)8,
      (NSOpenGLPixelFormatAttribute)0,
  };
  NSOpenGLPixelFormat *format = [[NSOpenGLPixelFormat alloc] initWithAttributes:attributes];
  self = [super initWithFrame:frame pixelFormat:format];
  if (self) {
    _owner = owner;
    self.wantsBestResolutionOpenGLSurface = YES;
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

// Picture in Picture moves this view between windows; the GL context must
// follow it to the new window's surface.
- (void)viewDidMoveToWindow {
  [super viewDidMoveToWindow];
  if (self.window) {
    [[self openGLContext] setView:self];
    [[self openGLContext] update];
    [self setNeedsDisplay:YES];
  }
}

- (void)prepareOpenGL {
  [super prepareOpenGL];
  NSOpenGLContext *context = [self openGLContext];
  [context makeCurrentContext];
  GLint swapInterval = 1;
  [context setValues:&swapInterval forParameter:NSOpenGLContextParameterSwapInterval];
  if (self.owner) self.owner->createRenderContext([context CGLContextObj]);
}

- (void)reshape {
  [super reshape];
  [[self openGLContext] update];
  [self setNeedsDisplay:YES];
}

- (void)drawRect:(NSRect)dirtyRect {
  FluxPlayer *owner = self.owner;
  if (!owner) return;
  NSOpenGLContext *context = [self openGLContext];
  [context makeCurrentContext];
  CGLContextObj cgl = [context CGLContextObj];
  CGLLockContext(cgl);

  NSRect backing = [self convertRectToBacking:self.bounds];
  int width = (int)llround(backing.size.width);
  int height = (int)llround(backing.size.height);
  if (width <= 0 || height <= 0) {
    CGLUnlockContext(cgl);
    return;
  }

  glViewport(0, 0, width, height);
  glClearColor(0.0f, 0.0f, 0.0f, 1.0f);
  glClear(GL_COLOR_BUFFER_BIT);

  mpv_render_context *render = owner->render;
  if (render) {
    GLint framebuffer = 0;
    glGetIntegerv(GL_FRAMEBUFFER_BINDING, &framebuffer);
    mpv_opengl_fbo fbo = {(int)framebuffer, width, height, 0};
    int flip = 1;
    mpv_render_param params[] = {
        {MPV_RENDER_PARAM_OPENGL_FBO, &fbo},
        {MPV_RENDER_PARAM_FLIP_Y, &flip},
        {MPV_RENDER_PARAM_INVALID, nullptr},
    };
    gApi.mpv_render_context_render(render, params);
  }
  CGLFlushDrawable(cgl);
  CGLUnlockContext(cgl);
}

@end

// MARK: - Picture in Picture

/// The panel's content: drag anywhere to move, double-click to return the
/// video to the player window.
@interface FluxPipContent : NSView
@end

@implementation FluxPipContent
- (BOOL)isFlipped {
  return YES;
}
- (void)mouseDown:(NSEvent *)event {
  if (event.clickCount == 2) {
    [self.window performClose:nil];
  } else {
    [self.window performWindowDragWithEvent:event];
  }
}
@end

/// A small always-on-top window, on every Space and over fullscreen apps,
/// that shows the playing core's video view. Closing it hands the view back.
@interface FluxPipPanel : NSPanel <NSWindowDelegate>
@property(nonatomic, assign) FluxPlayer *owner;
@end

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
@end

void FluxPlayer::exitPip(bool closing) {
  NSPanel *panel = frameSignal->pip;
  if (!panel) return;
  frameSignal->pip = nil;
  ((FluxPipPanel *)panel).owner = nullptr;
  [view removeFromSuperview];
  view.autoresizingMask = NSViewNotSizable;
  if (!closing) [panel close];
}

void FluxPlayer::createRenderContext(CGLContextObj) {
  std::lock_guard<std::mutex> lock(renderMutex);
  if (render || !mpv) return;

  mpv_opengl_init_params glInit = {
      [](void *, const char *name) -> void * { return (void *)dlsym(RTLD_DEFAULT, name); },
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
    FluxGLView *glView = [view isKindOfClass:[FluxGLView class]] ? (FluxGLView *)view : nil;
    if (glView) [[glView openGLContext] makeCurrentContext];
    gApi.mpv_render_context_set_update_callback(render, nullptr, nullptr);
    gApi.mpv_render_context_free(render);
    [NSOpenGLContext clearCurrentContext];
    render = nullptr;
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
      emit(kPayloadEvent, "loaded", "", 0);
      break;
    case MPV_EVENT_VIDEO_RECONFIG: {
      emit(kPayloadEvent, "video-reconfig", "", 0);
      auto signal = frameSignal;
      NSSize size = videoSize();
      dispatch_async(dispatch_get_main_queue(), ^{
        if (signal->pip && size.width > 0) signal->pip.contentAspectRatio = size;
      });
      break;
    }
    case MPV_EVENT_PLAYBACK_RESTART:
      emit(kPayloadEvent, "playback-restart", "", 0);
      break;
    case MPV_EVENT_END_FILE: {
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
  callback = nullptr;

  auto teardown = ^{
    exitPip();
    frameSignal->view = nil;
    destroyRenderContext();
    if (view) {
      [(FluxGLView *)view setOwner:nullptr];
      [view removeFromSuperview];
      view = nil;
    }
  };
  if ([NSThread isMainThread]) teardown();
  else dispatch_sync(dispatch_get_main_queue(), teardown);

  if (mpv) {
    gApi.mpv_terminate_destroy(mpv);
    mpv = nullptr;
  }
}

// MARK: - Headless preview core

/// A second libmpv core that never outputs audio or presents frames. It seeks
/// to a requested time and renders that frame through the software render API
/// into a caller-owned buffer. Nothing it does reaches the playback core, and
/// nothing is written to disk.
struct FluxPreview {
  mpv_handle *mpv = nullptr;
  mpv_render_context *render = nullptr;
  std::mutex mutex;  // one request at a time
  bool loaded = false;
  int videoWidth = 0;
  int videoHeight = 0;

  /// Waits for one of the given events, or an error, for up to `timeout`.
  bool waitFor(mpv_event_id wanted, double timeout) {
    auto deadline = std::chrono::steady_clock::now() + std::chrono::duration<double>(timeout);
    while (std::chrono::steady_clock::now() < deadline) {
      double left = std::chrono::duration<double>(deadline - std::chrono::steady_clock::now()).count();
      mpv_event *event = gApi.mpv_wait_event(mpv, left > 0 ? left : 0);
      if (!event || event->event_id == MPV_EVENT_NONE) continue;
      if (event->event_id == wanted) return true;
      if (event->event_id == MPV_EVENT_END_FILE) {
        auto *end = (mpv_event_end_file *)event->data;
        if (end && end->reason == MPV_END_FILE_REASON_ERROR) return false;
      }
      if (event->event_id == MPV_EVENT_SHUTDOWN) return false;
    }
    return false;
  }
};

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
  // A bounded read-ahead cache keeps long-GOP seeks and slower USB or
  // network-mounted volumes from stalling. It is deliberately small: enough
  // to cover a seek and the next few seconds, far below a typical external
  // player's cache.
  gApi.mpv_set_property_string(mpv, "cache", "yes");
  gApi.mpv_set_property_string(mpv, "demuxer-max-bytes", "67108864");
  gApi.mpv_set_property_string(mpv, "demuxer-max-back-bytes", "33554432");
  gApi.mpv_set_property_string(mpv, "demuxer-readahead-secs", "20");
  gApi.mpv_set_property_string(mpv, "cache-pause", "yes");
  gApi.mpv_set_property_string(mpv, "vo", "libmpv");
  gApi.mpv_set_property_string(mpv, "ao", "coreaudio");
  gApi.mpv_set_property_string(mpv, "hwdec", "auto-safe");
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
  FluxGLView *video = [[FluxGLView alloc] initWithFrame:NSMakeRect(0, 0, 640, 360) owner:player];
  NSOpenGLContext *context = [video openGLContext];
  if (!context) return -4;
  player->view = video;
  player->frameSignal->view = video;
  *outView = (__bridge void *)video;
  // AppKit may defer prepareOpenGL until the first draw, but libmpv must
  // already have a render context when the caller starts loading a video.
  [context makeCurrentContext];
  player->createRenderContext([context CGLContextObj]);
  [NSOpenGLContext clearCurrentContext];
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
  panel.delegate = panel;
  panel.title = @"Picture in Picture";
  panel.titleVisibility = NSWindowTitleHidden;
  panel.titlebarAppearsTransparent = YES;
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
  player->frameSignal->pip = panel;
  [panel orderFrontRegardless];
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

/// Hides the pointer until the mouse moves (auto-hidden player chrome).
void flux_hide_cursor_until_moved(void) {
  dispatch_async(dispatch_get_main_queue(), ^{
    [NSCursor setHiddenUntilMouseMoves:YES];
  });
}

FluxPreview *flux_preview_create(const char *libmpvPath, const char *path, char *error, size_t errorLength) {
  std::string loadError;
  if (!libmpvPath || !loadLibmpv(libmpvPath, loadError)) {
    copyError(loadError, error, errorLength);
    return nullptr;
  }
  if (!path || path[0] != '/') {
    copyError("Previews need an absolute file path", error, errorLength);
    return nullptr;
  }
  auto *preview = new FluxPreview();
  preview->mpv = gApi.mpv_create();
  if (!preview->mpv) {
    delete preview;
    copyError("Could not create the preview core", error, errorLength);
    return nullptr;
  }
  mpv_handle *mpv = preview->mpv;
  applyOfflineOptions(mpv);
  gApi.mpv_set_property_string(mpv, "vo", "libmpv");
  gApi.mpv_set_property_string(mpv, "ao", "null");
  gApi.mpv_set_property_string(mpv, "aid", "no");
  gApi.mpv_set_property_string(mpv, "sid", "no");
  gApi.mpv_set_property_string(mpv, "sub-auto", "no");
  gApi.mpv_set_property_string(mpv, "audio-file-auto", "no");
  gApi.mpv_set_property_string(mpv, "pause", "yes");
  gApi.mpv_set_property_string(mpv, "keep-open", "always");
  gApi.mpv_set_property_string(mpv, "idle", "yes");
  gApi.mpv_set_property_string(mpv, "hwdec", "no");
  gApi.mpv_set_property_string(mpv, "hr-seek", "no");
  gApi.mpv_set_property_string(mpv, "vd-lavc-skiploopfilter", "all");
  gApi.mpv_set_property_string(mpv, "vd-lavc-fast", "yes");
  gApi.mpv_set_property_string(mpv, "vd-lavc-threads", "2");
  gApi.mpv_set_property_string(mpv, "demuxer-readahead-secs", "0");

  int result = gApi.mpv_initialize(mpv);
  if (result >= 0) {
    int advanced = 0;
    mpv_render_param params[] = {
        {MPV_RENDER_PARAM_API_TYPE, (void *)MPV_RENDER_API_TYPE_SW},
        {MPV_RENDER_PARAM_ADVANCED_CONTROL, &advanced},
        {MPV_RENDER_PARAM_INVALID, nullptr},
    };
    result = gApi.mpv_render_context_create(&preview->render, mpv, params);
  }
  if (result >= 0) {
    const char *command[] = {"loadfile", path, "replace", nullptr};
    result = gApi.mpv_command(mpv, command);
  }
  if (result < 0) {
    copyError(std::string("Could not start previews: ") + gApi.mpv_error_string(result), error, errorLength);
    if (preview->render) gApi.mpv_render_context_free(preview->render);
    gApi.mpv_terminate_destroy(mpv);
    delete preview;
    return nullptr;
  }
  return preview;
}

/// Renders the frame nearest `seconds` (keyframe-accurate, which is what
/// scrubbing wants) as BGR0 into `pixels` (`stride * height` bytes). Returns 0
/// on success. Blocking; call it off the UI thread.
int flux_preview_frame(FluxPreview *preview, double seconds, int width, int height, int stride, void *pixels) {
  if (!preview || !pixels || width <= 0 || height <= 0) return MPV_ERROR_INVALID_PARAMETER;
  std::lock_guard<std::mutex> lock(preview->mutex);
  if (!preview->loaded) {
    if (!preview->waitFor(MPV_EVENT_FILE_LOADED, 10.0)) return MPV_ERROR_LOADING_FAILED;
    preview->loaded = true;
  }
  std::string target = std::to_string(seconds < 0 ? 0 : seconds);
  const char *command[] = {"seek", target.c_str(), "absolute+keyframes", nullptr};
  int result = gApi.mpv_command(preview->mpv, command);
  if (result < 0) return result;
  if (!preview->waitFor(MPV_EVENT_PLAYBACK_RESTART, 4.0)) return MPV_ERROR_GENERIC;

  // The decoded frame reaches the render context shortly after the restart.
  for (int attempt = 0; attempt < 200; attempt++) {
    uint64_t flags = gApi.mpv_render_context_update(preview->render);
    if (flags & MPV_RENDER_UPDATE_FRAME) break;
    std::this_thread::sleep_for(std::chrono::milliseconds(5));
  }
  int size[2] = {width, height};
  size_t strideValue = (size_t)stride;
  mpv_render_param params[] = {
      {MPV_RENDER_PARAM_SW_SIZE, size},
      {MPV_RENDER_PARAM_SW_FORMAT, (void *)"bgr0"},
      {MPV_RENDER_PARAM_SW_STRIDE, &strideValue},
      {MPV_RENDER_PARAM_SW_POINTER, pixels},
      {MPV_RENDER_PARAM_INVALID, nullptr},
  };
  return gApi.mpv_render_context_render(preview->render, params);
}

char *flux_preview_get_property(FluxPreview *preview, const char *name) {
  if (!preview || !name) return nullptr;
  return gApi.mpv_get_property_string(preview->mpv, name);
}

void flux_preview_destroy(FluxPreview *preview) {
  if (!preview) return;
  {
    std::lock_guard<std::mutex> lock(preview->mutex);
    if (preview->render) gApi.mpv_render_context_free(preview->render);
    if (preview->mpv) gApi.mpv_terminate_destroy(preview->mpv);
    preview->render = nullptr;
    preview->mpv = nullptr;
  }
  delete preview;
}

}  // extern "C"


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
