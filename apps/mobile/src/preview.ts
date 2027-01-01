import { FluxStorage } from 'app-fluxstorage'

// Keep player policy in the OTA bundle. Android owns the WebView and its security settings.
export const previewOptions = {
  orientation: 'landscape',
  backIcon: '←',
  backLabel: 'Back',
  backSize: 48,
  backInset: 8,
  backIconSize: 22,
  backBackground: '#2C2C2E',
  backBorder: '#3C3C3F',
  backForeground: '#FCFCFC',
  backIconPath:
    'M20 11.25C20.4142 11.25 20.75 11.5858 20.75 12C20.75 12.4142 20.4142 12.75 20 12.75H10.75L10.75 18C10.75 18.3033 10.5673 18.5768 10.287 18.6929C10.0068 18.809 9.6842 18.7448 9.4697 18.5303L3.4697 12.5303C3.32905 12.3897 3.25003 12.1989 3.25003 12C3.25003 11.8011 3.32905 11.6103 3.4697 11.4697L9.4697 5.46966C9.6842 5.25516 10.0068 5.191 10.287 5.30708C10.5673 5.42317 10.75 5.69664 10.75 5.99999L10.75 11.25H20Z',
  blockedDomains: [
    'doubleclick.net', 'googlesyndication.com', 'googleadservices.com',
    'google-analytics.com', 'googletagmanager.com', 'adservice.google.com',
    'connect.facebook.net', 'adsrvr.org', 'popads.net',
    'popcash.net', 'adsterra.com', 'exoclick.com',
  ],
}

// Only the trusted top document can change its title. Do not expose a native
// scripting bridge, Pebbly credentials or the user's local library to frames.
// Players refuse to stream to a page without a referrer, so they get the placeholder origin.
function frameDocument({ url, title, script = '' }: {
  url: string
  title: string
  script?: string
}) {
  return `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${new URL(url).origin}; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'">
<style>html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#000}iframe{position:fixed;inset:0;width:100%;height:100%;border:0}#loader{position:fixed;inset:0;display:flex;align-items:center;justify-content:center;background:#000;z-index:10;transition:opacity .2s ease}#loader.ready{opacity:0;pointer-events:none}#loader i{width:28px;height:28px;border:2.5px solid rgba(252,252,252,.22);border-top-color:#fcfcfc;border-radius:50%;animation:spin .8s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){#loader{transition:none}#loader i{animation:none}}</style>
<div id="loader" aria-label="Loading"><i></i></div>
<iframe title="${title}" allowfullscreen allow="autoplay; encrypted-media; fullscreen" referrerpolicy="strict-origin-when-cross-origin" src="${url.replace(/&/g, '&amp;')}"></iframe>
<script>
const frame = document.querySelector('iframe');
const loader = document.getElementById('loader');
const hideLoader = () => loader && loader.classList.add('ready');
frame.addEventListener('load', hideLoader, { once: true });
setTimeout(hideLoader, 15000);
${script}</script>`
}

// Reports playback progress to the app through the document title.
const progressScript = `let last = -Infinity;
window.addEventListener('message', e => {
  if (e.origin !== 'https://www.vidy.st' || e.source !== frame.contentWindow) return;
  let data = e.data;
  if (typeof data === 'string') {
    if (data.length > 4096) return;
    try { data = JSON.parse(data); } catch { return; }
  }
  if (data?.type === 'PLAYER_EVENT') data = data.data ?? data;
  if (!['timeupdate','pause','ended'].includes(data?.event)) return;
  const { currentTime, duration, event } = data;
  if (!Number.isFinite(currentTime) || currentTime < 0 || !Number.isFinite(duration) ||
      duration <= 0 || duration > 604800) return;
  const now = performance.now();
  if (event === 'timeupdate' && now - last < 4000) return;
  last = now;
  document.title = 'flux:' + JSON.stringify({
    position: event === 'ended' ? duration : Math.min(currentTime, duration),
    duration, event
  });
});
`

export function previewDocument(url: string) {
  if (!/^https:\/\/www\.vidy\.st\/(movie\/\d+|tv\/\d+\/\d+\/\d+)\?[a-zA-Z0-9&=._-]+$/.test(url)) {
    throw new Error('Unexpected playback provider.')
  }
  return frameDocument({ url, title: 'Video preview', script: progressScript })
}

export function trailerDocument(key: string) {
  if (!/^[\w-]+$/.test(key)) throw new Error('Unexpected trailer.')
  return frameDocument({
    url: `https://www.youtube-nocookie.com/embed/${key}?autoplay=1&rel=0&playsinline=1`,
    title: 'Trailer',
  })
}

export function openPreview(url: string, save: (position: number, duration: number, sync: boolean) => void,
  close: (failed: boolean) => void, mediaTitle = 'Flux') {
  let synced = 0
  let pending: { position: number; duration: number } | undefined
  FluxStorage.openPreview(previewDocument(url), JSON.stringify({ ...previewOptions, mediaTitle }), (raw) => {
    if (raw === 'error' || raw === 'closed') {
      if (pending) save(pending.position, pending.duration, true)
      close(raw === 'error')
      return
    }
    if (raw.length > 250) return
    try {
      const { position, duration, event } = JSON.parse(raw)
      if (!Number.isFinite(position) || !Number.isFinite(duration) ||
          position < 0 || position > duration || duration <= 0 || duration > 604800) return
      const sync = event !== 'timeupdate' || Date.now() - synced >= 15000
      if (sync) synced = Date.now()
      pending = sync ? undefined : { position, duration }
      save(position, duration, sync)
    } catch {
      // Ignore non-player titles.
    }
  })
}
