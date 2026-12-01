#pragma once

#include <cstddef>
#include <string>

#include "mpv/client.h"
#include "mpv/render.h"

// Shared runtime loader for the playback and headless preview cores.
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

  bool load(const std::string &path, std::string &error);
};

extern MpvApi gApi;
bool loadLibmpv(const std::string &path, std::string &error);
void copyError(const std::string &message, char *buffer, size_t length);
void applyOfflineOptions(mpv_handle *mpv);
