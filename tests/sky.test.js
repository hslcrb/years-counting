import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { shellLayout, pixelScale, readSplines, stride, rays, shells } from '../src/sky-shapes.js'

test('all four Blender spline groups have bounded 3D control points and varied, valid material data', () => {
  const bytes = readFileSync(new URL('../public/sky/filaments.bin',import.meta.url))
  const data = bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)
  assert.equal(data.byteLength, shells * rays * stride)
  assert.throws(() => readSplines(data.slice(1)))
  const curves = readSplines(data)
  assert.equal(curves.length, 4)
  for (const group of curves) {
    const coords = new Int8Array(group.buffer,group.byteOffset,group.byteLength)
    const tints = new Set(), depths = new Set()
    for (let i=0;i<group.length;i+=stride) {
      const [x,y,z] = coords.slice(i+6,i+9)
      const radius = Math.hypot(x,y,z)/88
      assert.ok(radius > .1 && radius < 1.6)
      assert.ok(group[i+9] && group[i+10])
      depths.add(z)
      tints.add(group[i+11])
    }
    assert.deepEqual([...tints].sort(),[0,1,2])
    assert.ok(depths.size > 75)
  }
})

test('responsive layouts keep ignition outside the middle and limit pixel costs even on 4K screens', () => {
  for (const [width,height] of [[0,0],[320,568],[390,844],[1066,900],[3840,2160],[8192,4320],[568,270]]) {
    for (const low of [true,false]) {
      const scale = pixelScale(width,height,3,low)
      assert.ok(Number.isFinite(scale) && scale > 0 && scale <= 1.8)
      assert.ok(width*height*scale*scale <= (low ? 920001 : 2200001))
      assert.ok(Math.max(width,height)*scale <= 2560)
    }
    if (!width) continue
    const layout = shellLayout(width,height)
    assert.ok(layout.length >= 3 && layout.length <= 4)
    for (const [x,y,r,power] of layout) {
      assert.ok(Math.abs(x/width-.5) > .2 && y < height)
      assert.ok(r > 0 && power > 0 && power <= 1)
    }
  }
})
