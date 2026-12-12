import { CNO_ORIGIN } from '@/config/endpoints'

const origin = CNO_ORIGIN
const moviePath = /^\/watch\/(\d+)(?:-[^/]+)?\/?$/
const episodePath = /^\/watch\/show\/(\d+)(?:-[^/]+)?\/(\d+)\/(\d+)\/?$/

export function cnoWatchUrl({
  kind, tmdbId, title, season = 1, episode = 1, position = 0,
}: {
  kind: 'movie' | 'tv'
  tmdbId: number
  title?: string
  season?: number
  episode?: number
  position?: number
}): string {
  const slug = title?.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const key = slug ? `${tmdbId}-${slug}` : String(tmdbId)
  const path = kind === 'tv' ? `/watch/show/${key}/${season}/${episode}` : `/watch/${key}`
  return `${origin}${path}${position >= 1 ? `?t=${Math.floor(position)}` : ''}`
}

export function cnoPlayerHtml(url: string, autoplay: boolean): string {
  const safeUrl = url.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
  return `<!doctype html>
<html lang="en">
<head>
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <style>
    html, body { margin: 0; width: 100%; height: 100%; background: #000; overflow: hidden; }
    iframe { display: block; width: 100%; height: 100%; border: 0; }
  </style>
</head>
<body>
  <script>
    let port;
    let frameLoaded = false;
    window.addEventListener('message', (event) => {
      if (event.data !== 'fluxPlayback' || !event.ports[0] || port) return;
      port = event.ports[0];
      if (frameLoaded) port.postMessage('frame-loaded');
    });
    function emit(payload) {
      window.webkit?.messageHandlers.fluxPlayback?.postMessage(payload);
      port?.postMessage(payload);
    }
    function reportProgress(event) {
      const video = event.target;
      if (video.tagName !== 'VIDEO' || video.seeking || !Number.isFinite(video.duration) || video.duration <= 0) return;
      emit(JSON.stringify({
        path: video.ownerDocument.location.pathname,
        position: video.currentTime,
        duration: video.duration,
        event: event.type,
      }));
    }
    function reportEmbeddedProgress(event) {
      const page = event.currentTarget.document;
      const player = page.querySelector('iframe.pl-embed-frame, iframe.fx-embed-frame');
      if (event.source !== player?.contentWindow) return;
      try {
        const message = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
        if (!message || typeof message.type !== 'string') return;
        const progress = message.type === 'PLAYER_EVENT' ? message.data : message;
        if (!progress || (message.type !== 'PLAYER_EVENT' && !message.type.startsWith('cinesrc:'))) return;
        emit(JSON.stringify({
          path: page.location.pathname,
          position: progress.currentTime,
          duration: progress.duration,
          event: message.type === 'PLAYER_EVENT' ? progress.event : message.type.slice('cinesrc:'.length),
        }));
      } catch {
        // Embedded players can also send messages unrelated to playback.
      }
    }
    document.addEventListener('load', (event) => {
      const frame = event.target;
      if (frame.id !== 'player') return;
      const page = frame.contentDocument;
      if (page) {
        const initial = new URL(frame.src);
        const resume = initial.searchParams.get('t');
        // Canonical redirects from numeric or alternate slugs can drop the timestamp.
        if (!frameLoaded && resume && page.location.pathname !== initial.pathname && !page.location.search) {
          const canonical = new URL(page.location.href);
          canonical.searchParams.set('t', resume);
          frame.src = canonical.href;
          return;
        }
        for (const type of ['timeupdate', 'seeked', 'pause', 'ended']) {
          page.addEventListener(type, reportProgress, true);
        }
        page.defaultView.addEventListener('message', reportEmbeddedProgress);
      }
      frameLoaded = true;
      emit('frame-loaded');
    }, true);
  </script>
  <iframe id="player" title="CNO video player" src="${safeUrl}" allow="autoplay ${autoplay ? '*' : "'none'"}; fullscreen; picture-in-picture; encrypted-media" allowfullscreen></iframe>
</body>
</html>`
}

export function parseCnoProgress(raw: string, identity: { kind: 'movie' | 'tv'; tmdbId: number }) {
  try {
    const { path, position, duration, event } = JSON.parse(raw)
    if (typeof path !== 'string' || !Number.isFinite(position) || position < 0 || !Number.isFinite(duration) || duration <= 0) return null
    const match = (identity.kind === 'tv' ? episodePath : moviePath).exec(path)
    if (!match || Number(match[1]) !== identity.tmdbId) return null
    return {
      position: Math.min(position, duration),
      duration,
      event,
      season: match[2] === undefined ? undefined : Number(match[2]),
      episode: match[3] === undefined ? undefined : Number(match[3]),
    }
  } catch {
    return null
  }
}
