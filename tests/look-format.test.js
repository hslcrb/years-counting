import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { defaultLook, MAX_FILE_BYTES, parseLook, readAsset, validateLook } from '../src/look-format.js'

const schema = JSON.parse(await readFile(new URL('../public/looks/v1.schema.json', import.meta.url)))
const gif = 'R0lGODlhAQABAPAAAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAAAAAACwAAAAAAQABAAACAkQBACH5BAAAAAAALAAAAAABAAEAgAAA/wAAAAICRAEAOw=='
const image = 'data:image/gif;base64,' + gif
const layer = { src: 'bow', x: 0, y: 100, size: 3, angle: -180, flip: false }

test('the CC0 schema describes the exact defaults and all bundled sticker names', () => {
  const look = defaultLook()
  assert.equal(schema.$id, 'https://newyear.rhee.life/looks/v1.schema.json')
  assert.match(schema.$comment, /CC0-1.0/)
  assert.deepEqual(schema.required, Object.keys(look))
  for (const [key, spec] of Object.entries(schema.properties)) {
    if (key === 'colors') {
      for (const [name, color] of Object.entries(spec.properties)) assert.equal(look.colors[name], color.default)
    } else assert.deepEqual(look[key], Object.hasOwn(spec, 'const') ? spec.const : spec.default)
  }
  const stickers = schema.properties.stickers.items.properties.src.anyOf[0].enum.map(src => ({ ...layer, src }))
  const input = { ...look, stickers }
  const copy = validateLook(input)
  assert.deepEqual(copy, input)
  copy.stickers[0].flip = true
  copy.colors.sky = '#fedcba'
  assert.equal(input.stickers[0].flip, false)
  assert.deepEqual(input.colors, defaultLook().colors)
})

test('one JSON file restores the original animation and WOFF2 bytes with no references to local files', async () => {
  const bytes = await readFile(new URL('../node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2', import.meta.url))
  const customFont = await readAsset(new Blob([bytes], { type: 'application/octet-stream' }), 'font')
  assert.equal(customFont, 'data:font/woff2;base64,' + bytes.toString('base64'))
  const src = await readAsset(new Blob([Buffer.from(gif, 'base64')], { type: 'image/gif' }), 'image')
  assert.equal(src, image)
  const look = {
    ...defaultLook(), font: 'custom', customFont, title: '20살 생일 축하해 🎀', logo: image, background: image,
    stickers: [{ ...layer, src, size: 45, x: 100, y: 0, angle: 180, flip: true }],
  }
  assert.deepEqual(parseLook('\ufeff' + JSON.stringify(look)), look)
})

test('labels allow full-length Korean, emoji and empty strings but reject invalid control characters', () => {
  for (const [key, limit] of [['title', 80], ['brand', 28], ['greeting', 64]]) {
    for (const value of ['', 'ㄱ'.repeat(limit), '🎂'.repeat(limit)]) {
      assert.equal(validateLook({ ...defaultLook(), [key]: value })[key], value)
    }
    for (const value of ['가'.repeat(limit + 1), '🎂'.repeat(limit + 1), 2027, '\n', '\ud800', '\u202e']) {
      assert.throws(() => validateLook({ ...defaultLook(), [key]: value }), /문구/)
    }
  }
})

test('unsupported versions, unknown fields and CSS do not slip through a second import', () => {
  const look = defaultLook()
  const invalid = [
    null, false, {}, [], { ...look, version: 2 }, { ...look, format: 'other' },
    { ...look, style: 'display:none' }, { ...look, colors: { sky: '#abc' } },
    { ...look, colors: { ...look.colors, text: 'url(https://example.org)' } },
    { ...look, colors: { ...look.colors, extra: '#000000' } },
    { ...look, font: 'custom' }, { ...look, font: ['mono'] }, { ...look, effects: 'rain' },
  ]
  for (const data of invalid) assert.throws(() => parseLook(JSON.stringify(data)), /[가-힣]/)
  assert.throws(() => parseLook('{'), /JSON/)
  assert.throws(() => parseLook(JSON.stringify(look).replace('{', '{"__proto__":{},')), /형식/)
})

test('sticker counts, layer properties and finite numeric bounds are enforced', () => {
  const withItems = stickers => validateLook({ ...defaultLook(), stickers })
  assert.equal(withItems(Array(32).fill(layer)).stickers.length, 32)
  for (const bad of [Array(33).fill(layer), Array(1), 'bow', [{}], [null]]) assert.throws(() => withItems(bad))
  for (const change of [
    { src: 'unknown' }, { x: NaN }, { y: null }, { size: '10' }, { size: 46 }, { size: 2.99 },
    { angle: -181 }, { angle: Infinity }, { flip: 'true' }, { x: -0.01 }, { y: 101 }, { css: {} },
  ]) assert.throws(() => withItems([{ ...layer, ...change }]))
})

test('URLs, scripted files, cross-kind payloads and noncanonical base64 fail even on inactive fields', () => {
  const look = defaultLook()
  for (const src of [
    'https://example.org/file.gif', 'blob:https://example.org/fake', 'javascript:alert(1)',
    'data:image/svg+xml;base64,PHN2Zy8+', 'data:image/png;base64,' + gif, 'data:image/gif;base64,PHN2Zy8+',
    'data:font/woff2;base64,' + gif, image + '\n', image + 'x', image.slice(0, -2), null,
  ]) {
    assert.throws(() => validateLook({ ...look, stickers: [{ ...layer, src }] }))
    if (src === null) continue
    for (const field of ['customFont', 'logo', 'background']) {
      assert.throws(() => validateLook({ ...look, [field]: src }))
    }
  }
  assert.throws(() => validateLook({ ...look, customFont: image }))
})

test('inspect files before embedding and enforce independent input and UTF-8 JSON budgets', async () => {
  await assert.rejects(readAsset(new Blob([Buffer.from(gif, 'base64')], { type: 'image/png' }), 'image'), /일치/)
  await assert.rejects(readAsset(new Blob(['wOF2'.repeat(32)]), 'font'), /글꼴/)
  await assert.rejects(readAsset(new Blob([new Uint8Array(5 * 1024 ** 2 + 1)]), 'image'), /5MiB/)
  await assert.rejects(readAsset(new Blob([new Uint8Array(12 * 1024 ** 2 + 1)]), 'font'), /12MiB/)
  assert.equal(MAX_FILE_BYTES, 32 * 1024 ** 2)
  assert.throws(() => parseLook(' '.repeat(MAX_FILE_BYTES + 1)), /32MiB/)
  assert.throws(() => parseLook('한'.repeat(Math.ceil(MAX_FILE_BYTES / 3))), /32MiB/)
})

test('optional tuning matches the public schema and leaves original v1 documents unchanged', async () => {
  const { dials, choices } = await import('../src/look-tuning.js')
  const spec = schema.$defs.tuning.properties
  const look = defaultLook()
  assert.deepEqual(Object.keys(spec), [...Object.keys(dials), ...Object.keys(choices)])
  assert.equal(Object.hasOwn(validateLook(look), 'tuning'), false)
  const tuning = {}
  for (const [key, [, min, max, fallback]] of Object.entries(dials)) {
    assert.equal(spec[key].type, 'number')
    assert.deepEqual([spec[key].minimum, spec[key].maximum, spec[key].default], [min, max, fallback])
    tuning[key] = max
    for (const value of [min, max]) assert.equal(validateLook({ ...look, tuning: { [key]: value } }).tuning[key], value)
    for (const value of [min - .1, max + .1, null, NaN, Infinity, '10', [0], {}]) {
      assert.throws(() => validateLook({ ...look, tuning: { [key]: value } }))
    }
  }
  for (const [key, [, options]] of Object.entries(choices)) {
    assert.deepEqual(spec[key].enum, Object.keys(options))
    tuning[key] = spec[key].enum.at(-1)
    for (const value of [null, 'url(foo)', '__proto__', [spec[key].enum[0]]]) {
      assert.throws(() => validateLook({ ...look, tuning: { [key]: value } }))
    }
  }
  const copy = parseLook(JSON.stringify({ ...look, tuning }))
  assert.deepEqual(copy.tuning, tuning)
  for (const data of [null, [], 'style', { code: 'x' }, JSON.parse('{"__proto__":1}')]) {
    assert.throws(() => validateLook({ ...look, tuning: data }))
  }
})

test('text and opacity roundtrip without introducing unchecked fields on image stickers', () => {
  const lettering = { ...layer, src: 'text', text: '새해 🎉', color: '#B2da01', opacity: 87.5 }
  const look = { ...defaultLook(), stickers: [lettering, { ...layer, opacity: 5 }] }
  assert.deepEqual(parseLook(JSON.stringify(look)), look)
  for (const bad of [
    { opacity: 4.9 }, { opacity: 101 }, { opacity: '100' }, { text: 'a\nb' },
    { text: 'a'.repeat(25) }, { color: 'white' }, { color: 'url(abc)' },
    { src: 'spark' }, { src: image }, { html: '<b>text</b>' },
  ]) assert.throws(() => validateLook({ ...look, stickers: [{ ...lettering, ...bad }] }))
  assert.throws(() => validateLook({ ...look, stickers: [{ ...layer, src: 'text' }] }))
})
