#include "mpv_api.h"

#include <chrono>
#include <cmath>
#include <mutex>
#include <thread>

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

extern "C" {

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
  if (!preview || !pixels || width <= 0 || height <= 0 || stride / 4 < width || !std::isfinite(seconds)) {
    return MPV_ERROR_INVALID_PARAMETER;
  }
  std::lock_guard<std::mutex> lock(preview->mutex);
  if (!preview->mpv || !preview->render) return MPV_ERROR_UNINITIALIZED;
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
  bool frameReady = false;
  for (int attempt = 0; attempt < 200; attempt++) {
    uint64_t flags = gApi.mpv_render_context_update(preview->render);
    if (flags & MPV_RENDER_UPDATE_FRAME) {
      frameReady = true;
      break;
    }
    std::this_thread::sleep_for(std::chrono::milliseconds(5));
  }
  if (!frameReady) return MPV_ERROR_GENERIC;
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
  std::lock_guard<std::mutex> lock(preview->mutex);
  if (!preview->mpv) return nullptr;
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
