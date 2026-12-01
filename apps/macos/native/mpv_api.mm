#include "mpv_api.h"

#include <cstdio>
#include <dlfcn.h>
#include <mutex>

bool MpvApi::load(const std::string &path, std::string &error) {
  handle = dlopen(path.c_str(), RTLD_NOW | RTLD_LOCAL);
  if (!handle) {
    const char *reason = dlerror();
    error = reason ? reason : "Could not load libmpv";
    return false;
  }
#define FLUX_LOAD_SYMBOL(field)                        \
  do {                                                 \
    *(void **)(&field) = dlsym(handle, #field);          \
    if (!field) {                                      \
      error = "libmpv is missing " #field;              \
      dlclose(handle);                                 \
      *this = MpvApi{};                                 \
      return false;                                    \
    }                                                  \
  } while (0)
  FLUX_LOAD_SYMBOL(mpv_create);
  FLUX_LOAD_SYMBOL(mpv_initialize);
  FLUX_LOAD_SYMBOL(mpv_terminate_destroy);
  FLUX_LOAD_SYMBOL(mpv_wakeup);
  FLUX_LOAD_SYMBOL(mpv_error_string);
  FLUX_LOAD_SYMBOL(mpv_get_property_string);
  FLUX_LOAD_SYMBOL(mpv_set_property_string);
  FLUX_LOAD_SYMBOL(mpv_set_property);
  FLUX_LOAD_SYMBOL(mpv_command);
  FLUX_LOAD_SYMBOL(mpv_observe_property);
  FLUX_LOAD_SYMBOL(mpv_wait_event);
  FLUX_LOAD_SYMBOL(mpv_free);
  FLUX_LOAD_SYMBOL(mpv_render_context_create);
  FLUX_LOAD_SYMBOL(mpv_render_context_free);
  FLUX_LOAD_SYMBOL(mpv_render_context_set_update_callback);
  FLUX_LOAD_SYMBOL(mpv_render_context_render);
  FLUX_LOAD_SYMBOL(mpv_render_context_update);
#undef FLUX_LOAD_SYMBOL
  return true;
}

MpvApi gApi;
static std::once_flag gApiOnce;
static std::string gApiError;

bool loadLibmpv(const std::string &path, std::string &error) {
  std::call_once(gApiOnce, [&]() { gApi.load(path, gApiError); });
  if (!gApi.handle) error = gApiError.empty() ? "libmpv is not loaded" : gApiError;
  return gApi.handle != nullptr;
}

void copyError(const std::string &message, char *buffer, size_t length) {
  if (!buffer || length == 0) return;
  snprintf(buffer, length, "%s", message.c_str());
}

/// Options shared by the playback and preview cores: local files only, no
/// user configuration, no scripts, nothing that could reach the network.
void applyOfflineOptions(mpv_handle *mpv) {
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
