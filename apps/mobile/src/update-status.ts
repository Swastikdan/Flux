export type UiUpdate = {
  build?: number
  checking?: boolean
  ready?: boolean
  apkVersion?: string
  apkBuild?: number
  apkHash?: string
  notes?: string
  required?: boolean
  version?: string
  pending?: number
  notice?: 'current' | 'failed' | ''
  restored?: boolean
}

export function updateStatus(ui: UiUpdate, showAvailable = true) {
  if (ui.checking) return 'Checking for updates…'
  if (showAvailable && ui.apkVersion) return `Update ${ui.apkVersion} available`
  if (showAvailable && ui.ready && ui.version) return `Update ${ui.version} available`
  if (ui.notice === 'failed') return 'Could not check for updates'
  if (ui.notice === 'current') return 'Up to date'
  return undefined
}

export function apkTarget(ui: UiUpdate) {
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
