// Convert a local design asset to a self-contained module before committing the UI change.
// Usage: bun apps/mobile/scripts/ota-asset.ts input.svg > apps/mobile/src/assets/star.ts
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { execFileSync } from 'node:child_process'

const path = process.argv[2]
if (!path) throw new Error('Provide an image or font path')
const ext = extname(path).toLowerCase()
const font = ['.ttf', '.otf'].includes(ext)
if (!font && !['.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(ext)) throw new Error('Unsupported asset')
const bytes = ext === '.svg'
  ? execFileSync('inkscape', ['--pipe', '--export-dpi=384', '--export-type=png', '--export-filename=-'],
      { input: readFileSync(path), maxBuffer: 1024 * 1024 })
  : readFileSync(path)
if (!bytes.length || bytes.length > 1024 * 1024) throw new Error('Expected a nonempty asset up to 1 MiB')
const name = 'flux_' + createHash('sha256').update(bytes).digest('hex')
const data = 'new Uint8Array([' + bytes.join(',') + ']).buffer'
console.log(font
  ? `import { Fonts } from 'nitro-ui-renderer/hybrids'
Fonts.registerFont('${name}', ${data})
export default '${name}'`
  : `import { ImageLoader } from 'nitro-ui-renderer/hybrids'
export default new ImageLoader(async () => ${data})`)
