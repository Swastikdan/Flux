#pragma once
#include <stddef.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct FluxPlayer FluxPlayer;
typedef struct FluxPreview FluxPreview;
typedef void (*flux_event_fn)(void *, int, const char *, const char *, double);
FluxPlayer *flux_player_create(const char *, flux_event_fn, void *, char *, size_t);
int flux_player_attach(FluxPlayer *, void **);
int flux_player_set_property(FluxPlayer *, const char *, const char *);
char *flux_player_get_property(FluxPlayer *, const char *);
void flux_free(char *);
void flux_player_destroy(FluxPlayer *);
int flux_pip_enter(FluxPlayer *, void *);
void flux_pip_exit(FluxPlayer *);
int flux_pip_active(FluxPlayer *);
FluxPreview *flux_preview_create(const char *, const char *, char *, size_t);
int flux_preview_frame(FluxPreview *, double, int, int, int, void *);
void flux_preview_destroy(FluxPreview *);

int flux_video_open(FluxPlayer *, const char *, double);
int flux_video_seek(FluxPlayer *, double);
int flux_video_add_subtitle(FluxPlayer *, const char *);

#ifdef __cplusplus
}
#endif
