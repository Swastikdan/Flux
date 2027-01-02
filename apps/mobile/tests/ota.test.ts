import { expect, mock, test } from 'bun:test'
import { updateStatus } from '@/update-status'

test('show available updates without exposing internal or completed UI builds', () => {
  expect(updateStatus({})).toBeUndefined()
  expect(updateStatus({ build: 11, restored: true })).toBeUndefined()
  expect(updateStatus({ build: 11, pending: 12 })).toBeUndefined()
  expect(updateStatus({ build: 11, notice: 'current' })).toBe('Up to date')
  expect(updateStatus({ notice: 'failed' })).toBe('Could not check for updates')
  expect(updateStatus({ apkVersion: '1.0.2' }, false)).toBeUndefined()
  expect(updateStatus({ apkVersion: '1.0.2' })).toBe('Update 1.0.2 available')
  expect(updateStatus({ ready: true, version: '1.0.3' })).toBe('Update 1.0.3 available')
})

test('preview sends app policy separately from untrusted player content', async () => {
  const show = mock((_html: string, _options: string, _listener: (raw: string) => void) => {})
  mock.module('app-fluxstorage', () => ({ FluxStorage: { openPreview: show } }))
  const { openPreview } = await import('@/preview')
  const save = mock(() => {})
  const close = mock(() => {})
  expect(() => openPreview('https://untrusted.invalid/', save, close)).toThrow()
  expect(show).not.toHaveBeenCalled()
  openPreview('https://www.vidy.st/movie/1?play=1', save, close, 'Flux test title')
  const [html, options, onEvent] = show.mock.calls[0]!
  const policy = JSON.parse(options)
  expect(policy.mediaTitle).toBe('Flux test title')
  expect(html).not.toContain('Flux test title')
  expect(policy.orientation).toBe('landscape')
  expect(policy.backSize).toBeGreaterThanOrEqual(48)
  expect(policy.backBackground).toBe('#2C2C2E')
  expect(policy.backBorder).toBe('#3C3C3F')
  expect(policy.backForeground).toBe('#FCFCFC')
  expect(policy.backIconSize).toBe(22)
  expect(policy.backIconPath).toContain('M20 11.25')
  expect(policy.blockedDomains).toContain('doubleclick.net')
  expect(html).not.toContain('doubleclick.net')
  expect(html).toContain('id="loader"')
  expect(html).toContain('prefers-reduced-motion:reduce')
  expect(html).toContain('title="Video preview"')
  expect(html).toContain('referrerpolicy="strict-origin-when-cross-origin"')
  expect(html).toContain("addEventListener('load', hideLoader")
  onEvent('{"position":22,"duration":60,"event":"pause"}')
  expect(save).toHaveBeenCalledWith(22, 60, true)
  onEvent('closed')
  expect(close).toHaveBeenCalledWith(false)
})

test('compact action shows a bounded percent and targets the signed APK across later OTAs', async () => {
  const { actionLabel, apkTarget } = await import('@/update-status')
  const update = { apkVersion: '1.2.0', apkBuild: 21, version: '1.2.1', apkHash: 'a'.repeat(64) }
  expect(actionLabel({}, null)).toBe('Check')
  expect(actionLabel(update, null)).toBe('Check')
  expect(actionLabel(update, null, true)).toBe('Install')
  expect(actionLabel({ ready: true }, null)).toBe('Check')
  expect(actionLabel({ ready: true }, null, true)).toBe('Install')
  expect(actionLabel(update, 34.8)).toBe('35%')
  expect(actionLabel(update, 101)).toBe('100%')
  expect(apkTarget(update)?.url).toEndWith('/v1.2.0-build.21/Flux-Android-1.2.0.apk')
  expect(apkTarget({ apkVersion: '1.2.0' })).toBeUndefined()
})

test('Android playback keeps the same caption colors and ten second PiP steps', async () => {
  const { androidCaption, pipControls } = await import('@/android-playback')
  expect(JSON.parse(androidCaption('white-transparent'))).toEqual([0xffffffff, 0, 2, 0xff000000])
  expect(JSON.parse(androidCaption('black-transparent'))).toEqual([0xff000000, 0, 1, 0xccffffff])
  expect(JSON.parse(androidCaption('default'))).toEqual([])
  expect(JSON.parse(pipControls).seconds).toBe(10)
})

test('the Mac is offered only a newer, verifiable Mac build', async () => {
  const { actionLabel, apkTarget, macUpdate, newestMacRelease } = await import('@/update-status')
  const mac = (version: string, digest: string | null = `sha256:${'b'.repeat(64)}`) => ({
    tag_name: `v${version}-build.${version.split('.')[2]}`,
    draft: false,
    assets: [{ name: `Flux-${version}-mac-arm64.dmg`, digest, browser_download_url: `https://x/${version}` }],
  })
  const android = { tag_name: 'v9.0.0-build.90', draft: false, assets: [] }
  const newest = newestMacRelease([android, mac('0.0.9'), mac('0.0.10'), mac('0.0.11', null)])
  const update = macUpdate(newest, '0.0.9')
  expect(updateStatus(update)).toBe('Update 0.0.10 available')
  expect(apkTarget(update)).toEqual({ url: 'https://x/0.0.10', digest: 'b'.repeat(64) })
  expect(actionLabel(update, null, true)).toBe('Install')
  expect(updateStatus(macUpdate(newest, '0.0.10'))).toBe('Up to date')
  expect(updateStatus(macUpdate(newest, '0.1.0'))).toBe('Up to date')
  expect(updateStatus(macUpdate(newest, '0.0.0'))).toBe('Up to date')
  expect(newestMacRelease([android])).toBeUndefined()
  expect(updateStatus({ ...update, staged: true })).toBe('Update 0.0.10 installs when you quit Flux')
  const policy = (body: string) =>
    macUpdate(newestMacRelease([{ ...mac('0.0.10'), body }]), '0.0.9')
  const required = policy('## Flux\n<!-- flux-mac {"minimum":"0.0.10","notes":"New\\nplayer"} -->\n')
  expect(required).toMatchObject({ required: true, notes: 'New\nplayer' })
  expect(policy('<!-- flux-mac {"minimum":"0.0.9","notes":"New"} -->').required).toBe(false)
  expect(policy('<!-- flux-mac {"minimum":"","notes":"New"} -->').required).toBe(false)
  expect(policy('<!-- flux-mac {broken} -->')).toMatchObject({ required: false, apkVersion: '0.0.10' })
})

test('Mac UI updates require the matching DMG and skip previously attempted builds', async () => {
  const { macUpdate, newestMacRelease } = await import('@/update-status')
  const asset = (name: string) => ({
    name, digest: `sha256:${'c'.repeat(64)}`, browser_download_url: `https://example.org/${name}`,
  })
  const dmg = {
    tag_name: 'v1.2.0-build.30', draft: false,
    assets: [asset('Flux-1.2.0-mac-arm64.dmg'), asset('mac.txt')],
  }
  const ui = {
    tag_name: 'v1.2.2-build.32', draft: false,
    body: '<!-- flux-mac {"native":30,"minimum":"1.2.1","notes":"New controls"} -->',
    assets: [asset('mac.txt'), asset('Flux-Mac.hbc'), ...dmg.assets],
  }
  const releases = [ui, dmg]
  const update = macUpdate(newestMacRelease(releases, 30, 31), '1.2.0')
  expect(update).toMatchObject({ apkVersion: '1.2.2', required: true, notes: 'New controls' })
  expect(update.download?.url).toEndWith('/mac.txt')
  expect(updateStatus({ ...update, staged: true })).toBe('Update 1.2.2 applies on next launch')
  expect(newestMacRelease(releases, 29)?.url).toEndWith('/Flux-1.2.0-mac-arm64.dmg')
  expect(newestMacRelease(releases, 30, 32)?.version).toBe('1.2.0')
  expect(newestMacRelease([{ ...ui, assets: [asset('mac.txt')] }], 30)).toBeUndefined()
  expect(newestMacRelease([{ ...ui, body: '' }], 30)).toBeUndefined()
  expect(newestMacRelease([ui])).toBeUndefined()
})
