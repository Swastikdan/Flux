export type UiUpdate = {
  build?: number
  checking?: boolean
  ready?: boolean
  apkVersion?: string
  apkBuild?: number
  apkHash?: string
  /** Mac disk image or signed UI manifest from GitHub Releases. */
  download?: { url: string; digest: string }
  notes?: string
  required?: boolean
  /** Downloaded and verified for the next launch on the Mac. */
  staged?: boolean
  version?: string
  pending?: number
  notice?: 'current' | 'failed' | ''
  restored?: boolean
}

export function updateStatus(ui: UiUpdate, showAvailable = true) {
  if (ui.checking) return 'Checking for updates…'
  if (ui.staged && ui.download?.url.endsWith('/mac.txt')) return `Update ${ui.apkVersion} applies on next launch`
  if (ui.staged) return `Update ${ui.apkVersion} installs when you quit Flux`
  if (showAvailable && ui.apkVersion) return `Update ${ui.apkVersion} available`
  if (showAvailable && ui.ready && ui.version) return `Update ${ui.version} available`
  if (ui.notice === 'failed') return 'Could not check for updates'
  if (ui.notice === 'current') return 'Up to date'
  return undefined
}

export function apkTarget(ui: UiUpdate) {
  if (ui.download) return ui.download
  if (!ui.apkBuild || !ui.apkVersion || !ui.apkHash) return
  const tag = `v${ui.apkVersion}-build.${ui.apkBuild}`
  return {
    url: `https://github.com/Swastikdan/Flux/releases/download/${tag}/Flux-Android-${ui.apkVersion}.apk`,
    digest: ui.apkHash,
  }
}

export function actionLabel(ui: UiUpdate, percent: number | null, install = false) {
  if (percent !== null) return `${Math.min(100, Math.max(0, Math.round(percent)))}%`
  if (install && (ui.apkVersion || ui.ready)) return 'Install'
  return ui.checking ? 'Checking…' : 'Check'
}

export type GithubRelease = {
  tag_name: string
  draft: boolean
  body?: string | null
  assets: { name: string; digest?: string | null; browser_download_url: string }[]
}

function newerVersion(a: string, b: string) {
  const left = a.split('.').map(Number)
  const right = b.split('.').map(Number)
  const index = left.findIndex((part, at) => part !== (right[at] ?? 0))
  return index >= 0 && left[index]! > (right[index] ?? 0)
}

/** What `scripts/release-notes.sh` leaves in a release for the Mac app. */
function macPolicy(body?: string | null): { minimum?: string; notes?: string; native?: number } {
  try {
    const { minimum, notes, native } = JSON.parse(/<!-- flux-mac (\{.*\}) -->/.exec(body ?? '')?.[1] ?? '{}')
    return {
      minimum: typeof minimum === 'string' && /^\d+\.\d+\.\d+$/.test(minimum) ? minimum : undefined,
      notes: typeof notes === 'string' ? notes : undefined,
      native: Number.isSafeInteger(native) && native > 0 ? native : undefined,
    }
  } catch {
    return {}
  }
}

/** The newest Mac build in a page of releases, or undefined when it lists none. */
export function newestMacRelease(releases: GithubRelease[], native = 0, highest = native) {
  let newest: { version: string; url: string; digest: string; minimum?: string; notes?: string } | undefined
  for (const release of releases) {
    const tag = /^v(\d+\.\d+\.\d+)-build\.(\d+)$/.exec(release.tag_name)
    const version = tag?.[1]
    if (!version || release.draft) continue
    const policy = macPolicy(release.body)
    // Skip incompatible or previously failed trials, but keep looking for the
    // native DMG a client on an older runtime needs first.
    const compatible = policy.native === native && Number(tag?.[2]) > highest &&
      release.assets.some((entry) => entry.name === 'Flux-Mac.hbc')
    const name = compatible ? 'mac.txt' : `Flux-${version}-mac-arm64.dmg`
    const asset = release.assets.find((entry) => entry.name === name)
    const digest = /^sha256:([0-9a-f]{64})$/.exec(asset?.digest ?? '')?.[1]
    if (!asset || !digest || (newest && !newerVersion(version, newest.version))) continue
    newest = { version, url: asset.browser_download_url, digest, ...policy }
  }
  return newest
}

export function macUpdate(newest: ReturnType<typeof newestMacRelease>, installed: string): UiUpdate {
  // Development builds are 0.0.0 and aren't replaced by a release.
  if (!newest || installed === '0.0.0' || !newerVersion(newest.version, installed)) return { notice: 'current' }
  return {
    apkVersion: newest.version,
    download: { url: newest.url, digest: newest.digest },
    notes: newest.notes,
    required: !!newest.minimum && newerVersion(newest.minimum, installed),
  }
}
