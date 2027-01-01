#include "include/FluxMpv.h"
// JavaScript runs on the main thread here.
#define FLUX_RENDER_OFF_MAIN 1
#include "flux_mpv.mm"

// flux_player_load always unpauses. Preserve the requested initial pause
// state here, including when switching streams while paused.
int flux_video_open(FluxPlayer *player, const char *source, double start) {
  if (!source || (source[0] != '/' && strncmp(source, "https://", 8) && strncmp(source, "http://", 7)))
    return MPV_ERROR_INVALID_PARAMETER;
  auto options = "start=+" + std::to_string(start);
  const char *args[] = {"loadfile", source, "replace", "-1", start > 0 ? options.c_str() : nullptr, nullptr};
  return flux_player_command(player, args);
}

int flux_video_seek(FluxPlayer *player, double seconds) {
  auto target = std::to_string(seconds);
  const char *args[] = {"seek", target.c_str(), "absolute+exact", nullptr};
  return flux_player_command(player, args);
}

int flux_video_add_subtitle(FluxPlayer *player, const char *path) {
  const char *args[] = {"sub-add", path, "select", nullptr};
  return flux_player_command(player, args);
}
