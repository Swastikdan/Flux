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

export function updateStatus(ui: UiUpdate, apkStatus?: string) {
  if (ui.ready) return 'Ready to restart'
  if (apkStatus) return apkStatus
  if (ui.checking) return 'Checking UI updates…'
  if (ui.apkVersion) return `Update ${ui.apkVersion} available`
  if (ui.notice === 'failed') return 'Could not check UI updates'
  if (!ui.build) return undefined
  if (ui.pending && ui.pending > ui.build) return `UI build ${ui.pending} ready`
  if (ui.notice === 'current') return 'UI is up to date'
  if (ui.restored) return `Restored UI build ${ui.build}`
  return `UI build ${ui.build}`
}

export function apkTarget(ui: UiUpdate) {
  if (!ui.apkBuild || !ui.apkVersion || !ui.apkHash) return
  const tag = `v${ui.apkVersion}-build.${ui.apkBuild}`
  return {
    url: `https://github.com/Swastikdan/Flux/releases/download/${tag}/Flux-Android-${ui.apkVersion}.apk`,
    digest: ui.apkHash,
  }
}

export function actionLabel(ui: UiUpdate, percent: number | null) {
  if (percent !== null) return `${Math.min(100, Math.max(0, Math.round(percent)))}%`
  if (ui.apkVersion || ui.ready) return 'Install'
  return ui.checking ? 'Checking…' : 'Check'
}
