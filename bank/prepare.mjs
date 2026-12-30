// Build the private binding and binary parts outside the application tree.
// Usage: node bank/prepare.mjs /private/numbered-inputs /private/stage
import { readFile, writeFile, mkdir, copyFile, realpath } from 'node:fs/promises'
import { resolve, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tracks } from '../worker/playlist-catalog.js'

const [source, output, captions] = process.argv.slice(2)
if (!source || !output) throw Error('Expected numbered inputs and an empty staging directory')
const bank = fileURLToPath(new URL('.', import.meta.url))
const app = await realpath(join(bank, '..'))
const stage = await realpath(output)
if (stage === app || stage.startsWith(app + sep)) throw Error('Use a private directory outside the application')
const media = join(stage, 'media')
await mkdir(media, { mode:0o700 })
const sizes = []
const partSize = 1024 ** 2
for (const { id } of tracks) {
  if (id !== sizes.length + 1) throw Error('Expected consecutive ids')
  const data = await readFile(resolve(source, id + '.m4a'))
  if (data.toString('ascii', 4, 8) !== 'ftyp' || data.length > 25 * partSize) throw Error('Check input ' + id)
  sizes.push(data.length)
  const dir = join(media, String(id))
  await mkdir(dir, { mode:0o700 })
  if (captions) {
    const text = await readFile(resolve(captions, id + '.json'))
    const data = JSON.parse(text)
    if (text.length > 96 * 1024 || !Array.isArray(data) || !data.length ||
        data.some(([time, line], index) => !Number.isFinite(time) || time < 0 ||
          (index && time <= data[index - 1][0]) || typeof line !== 'string' || line.length > 300)) {
      throw Error('Invalid captions for ' + id)
    }
    await writeFile(join(dir, 'text.json'), text, { flag:'wx', mode:0o600 })
  }
  for (let i = 0; i * partSize < data.length; i++) {
    const bytes = data.subarray(i * partSize, (i + 1) * partSize)
    await writeFile(join(dir, i + '.bin'), bytes, { flag:'wx', mode:0o600 })
  }
}
const config = JSON.parse(await readFile(join(bank, 'wrangler.jsonc'), 'utf8'))
config.vars = { ...config.vars, SIZES:sizes }
await writeFile(join(stage, 'wrangler.jsonc'), JSON.stringify(config, null, 2), { flag:'wx', mode:0o600 })
await copyFile(join(bank, 'worker.mjs'), join(stage, 'worker.mjs'))
console.log('Prepared ' + sizes.length + ' tracks in ' + sizes.reduce((s,n) => s + Math.ceil(n / partSize), 0) + ' parts.')
