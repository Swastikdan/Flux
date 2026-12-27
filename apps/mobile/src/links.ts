import { FluxStorage } from 'app-fluxstorage'
import { DesktopShell, isDesktopSupported } from 'nitro-ui-desktop'

export async function openWebURL(url: string) {
  if (!/^https?:\/\//i.test(url)) throw new Error('Expected a web address')
  if (!isDesktopSupported()) return FluxStorage.openWebURL(url)
  if (!(await DesktopShell.openUrl(url))) throw new Error('Unable to open web address')
}
