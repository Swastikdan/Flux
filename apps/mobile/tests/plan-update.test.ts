import { expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

test('Android OTA requires matching native inputs, framework and packaged assets', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'flux-plan-'))
  const planner = join(import.meta.dir, '../scripts/plan-update.sh')
  const write = (path: string, value = 'changed') => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true })
    writeFileSync(join(cwd, path), value)
  }
  const git = (...args: string[]) => execFileSync('git', args, { cwd })
  const plan = (build: number) => execFileSync('bash', [planner], {
    cwd,
    env: {
      PATH: process.env.PATH,
      GITHUB_OUTPUT: join(cwd, 'output'),
      PUBLISH: 'true',
      FLUX_RELEASE_VERSION: '1.0.0',
      FLUX_NITRO_VERSION_CODE: String(build),
    },
  }).toString()
  try {
    git('init', '-q')
    const framework = 'apps/mobile/.build/framework.cpp'
    const asset = 'apps/mobile/.build/android-assets/svg/icon.svg'
    write(framework, 'framework')
    write(asset, 'image')
    write('apps/mobile/.build/app.js', 'embedded')
    expect(plan(1)).toContain('release: apk')
    copyFileSync(join(cwd, '.build/message'), join(cwd, '.build/previous.txt'))
    write('apps/mobile/.build/app.js', 'updated')
    for (const file of ['apps/mobile/src/preview.ts', 'apps/mobile/Modules/FluxStorage/ios/Storage.swift',
      'packages/api-client/tests/client.test.ts', 'bun.lock']) {
      write(file)
      git('add', file)
    }
    expect(plan(2)).toContain('release: ota')
    for (const file of ['apps/mobile/android/MainActivity.kt', 'apps/mobile/bun.lock',
      'apps/mobile/Modules/FluxStorage/src/FluxStorage.nitro.ts', 'apps/mobile/unknown']) {
      write(file)
      git('add', file)
      expect(plan(2)).toContain('release: apk')
      git('rm', '--cached', file)
    }
    write(framework)
    expect(plan(2)).toContain('release: apk')
    write(framework, 'framework')
    write(asset)
    expect(plan(2)).toContain('release: apk')
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
