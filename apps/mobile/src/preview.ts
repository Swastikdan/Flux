import { FluxStorage } from 'app-fluxstorage'

// Keep player policy in the OTA bundle. Android owns the WebView and its security settings.
const previewOptions = JSON.stringify({
  orientation: 'landscape',
  backIcon: '←',
  backLabel: 'Back',
  backSize: 48,
  backInset: 8,
  blockedDomains: [
    'doubleclick.net', 'googlesyndication.com', 'googleadservices.com',
    'google-analytics.com', 'googletagmanager.com', 'adservice.google.com',
    'connect.facebook.net', 'adsrvr.org', 'popads.net',
    'popcash.net', 'adsterra.com', 'exoclick.com',
  ],
})

// Only the trusted top document can change its title. Do not expose a native
// scripting bridge, Pebbly credentials or the user's local library to frames.
export function previewDocument(url: string) {
  if (!/^https:\/\/www\.vidy\.st\/(movie\/\d+|tv\/\d+\/\d+\/\d+)\?[a-zA-Z0-9&=._-]+$/.test(url)) {
    throw new Error('Unexpected playback provider.')
  }
  return `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src https://www.vidy.st; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'">
<style>html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#000}iframe{position:fixed;inset:0;width:100%;height:100%;border:0}</style>
<iframe allowfullscreen allow="autoplay; encrypted-media; fullscreen" referrerpolicy="no-referrer" src="${url.replace(/&/g, '&amp;')}"></iframe>
<script>
const frame = document.querySelector('iframe');
let last = -Infinity;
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
</script>`
}

export function openPreview(url: string, save: (position: number, duration: number, sync: boolean) => void,
  close: (failed: boolean) => void) {
  let synced = 0
  let pending: { position: number; duration: number } | undefined
  FluxStorage.openPreview(previewDocument(url), previewOptions, (raw) => {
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
