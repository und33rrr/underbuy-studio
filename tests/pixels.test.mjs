import {test} from 'node:test'
import assert from 'node:assert/strict'
import {bounds, composite, geometry, defaults, expandMask, paint} from '../src/pixels.ts'

test('Original: exact RGB coordinates, no rescaling or filtering, white padding', () => {
  const width = 283, height = 151
  const source = new Uint8ClampedArray(width * height * 4)
  const mask = new Uint8Array(width * height)
  for (let i = 0; i < mask.length; i++) {
    source.set([i % 256, (i * 13 + 19) % 256, (i * 7) % 256, 255], i * 4)
    if (i % width >= 11 && i % width < 183 && i >= width * 3 && i < width * 147) mask[i] = 255
  }
  const box = bounds(mask,width,height)
  const original = source.slice()
  for (const scale of [50,100,150]) {
    const {side,left,top,width:w,height:h} = geometry(box,{...defaults,scale,x:0,y:0})
    assert.equal(w,172)
    assert.equal(h,144)
    assert.ok(Math.abs(2 * left + w - side) <= 1)
    assert.ok(Math.abs(2 * top + h - side) <= 1)
    const result = new Uint8ClampedArray(side * side * 4)
    composite(source,width,mask,box,result,side,left,top,'#ffffff')
    for (let y=0;y<side;y++) {
      for (let x=0;x<side;x++) {
        const pos = (y * side + x) * 4
        const src = ((y - top + box.top) * width + x - left + box.left) * 4
        const inside = x >= left && x < left + w && y >= top && y < top + h
        for (let c=0;c<4;c++) assert.equal(result[pos+c], inside ? source[src+c] : 255)
      }
    }
  }
  assert.deepEqual(source, original)
})

test('All fixed sizes preserve aspect ratio and center the product', () => {
  for (const size of [800,1080,1500,2048]) {
    const g = geometry({left:0,top:0,width:311,height:920},{...defaults,size,x:0,y:0})
    assert.equal(g.side,size)
    assert.equal(g.height,Math.round(size * .84))
    assert.ok(Math.abs(g.width - g.height * 311 / 920) <= 1)
    assert.ok(Math.abs(2 * g.left + g.width - size) <= 1)
    assert.ok(Math.abs(2 * g.top + g.height - size) <= 1)
  }
})

test('Alpha compositing respects original transparency and mask holes', () => {
  const source = new Uint8ClampedArray([255,0,0,128,255,255,0,255,0,255,0,255,0,0,255,255])
  const mask = new Uint8Array([255,0,128,255])
  const output = new Uint8ClampedArray(16)
  composite(source,2,mask,bounds(mask,2,2),output,2,0,0,'#000000')
  assert.deepEqual([...output],[128,0,0,255,0,0,0,255,0,128,0,255,0,0,255,255])
})

test('Bilinear mask and brush restore/erase at source resolution', () => {
  const mask = expandMask(new Float32Array([-20,20,-20,20]), 7,3)
  assert.equal(mask[0],0)
  assert.equal(mask[6],255)
  assert.equal(mask[3],128)
  paint(mask,7,3,{points:[[.5,1.5],[6.5,1.5]],radius:.5,value:255})
  assert.deepEqual([...mask.subarray(7,14)],Array(7).fill(255))
  paint(mask,7,3,{points:[[3.5,1.5]],radius:.5,value:0})
  assert.equal(mask[10],0)
  assert.equal(mask[11],255)
})
