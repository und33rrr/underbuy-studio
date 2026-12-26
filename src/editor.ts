import { inflateSync } from 'fflate'
import { paint, type Stroke } from './pixels'

const canvas = document.querySelector<HTMLCanvasElement>('#paint')!
const ctx = canvas.getContext('2d')!
const viewport = document.getElementById('viewport')!
const editor = document.getElementById('editor')!
const brush = document.querySelector<HTMLInputElement>('#radius')!
const zoom = document.querySelector<HTMLInputElement>('#zoom')!
const restore = document.getElementById('restore')!
const erase = document.getElementById('erase')!

const pan = document.getElementById('pan')!
let value = 255
function tool(keep: boolean) {
  value = keep ? 255 : 0
  pan.setAttribute('aria-pressed', 'false')
  canvas.style.cursor = 'crosshair'
  restore.setAttribute('aria-pressed', String(keep))
  erase.setAttribute('aria-pressed', String(!keep))
}
pan.onclick = () => {
  pan.setAttribute('aria-pressed','true')
  restore.setAttribute('aria-pressed','false')
  erase.setAttribute('aria-pressed','false')
  canvas.style.cursor = 'grab'
}
restore.onclick = () => tool(true)
erase.onclick = () => tool(false)
brush.oninput = () => document.getElementById('diameter')!.textContent = brush.value + ' px'

export function edit(source: HTMLImageElement, packed: Uint8Array, initial: Stroke[], finish: (strokes: Stroke[]) => void) {
  const width = source.naturalWidth, height = source.naturalHeight
  const base = inflateSync(packed)
  const mask = base.slice()
  let strokes = initial
  let redo: Stroke[] = []
  let active: Stroke | undefined
  let offset: number[] | undefined
  canvas.width = width
  canvas.height = height
  editor.hidden = false
  document.body.style.overflow = 'hidden'
  tool(false)
  const original = document.createElement('canvas')
  original.width = width
  original.height = height
  const buffer = original.getContext('2d')!
  buffer.drawImage(source, 0, 0)
  const pixels = buffer.getImageData(0, 0, width, height)
  original.width = 0

  function resize() {
    const factor = Math.min(viewport.clientWidth / width, viewport.clientHeight / height)
    const scale = factor * Number(zoom.value)
    const centerX = (viewport.scrollLeft + viewport.clientWidth / 2) / canvas.clientWidth
    const centerY = (viewport.scrollTop + viewport.clientHeight / 2) / canvas.clientHeight
    canvas.style.width = width * scale + 'px'
    canvas.style.height = height * scale + 'px'
    viewport.scrollLeft = centerX * canvas.clientWidth - viewport.clientWidth / 2
    viewport.scrollTop = centerY * canvas.clientHeight - viewport.clientHeight / 2
    document.getElementById('zoomValue')!.textContent = zoom.value + '×'
  }
  zoom.value = '1'
  zoom.oninput = resize
  window.addEventListener('resize', resize)
  resize()

  function preview(x: number, y: number, w: number, h: number) {
    for (let row = y; row < y + h; row++) {
      for (let i = row * width + x; i < row * width + x + w; i++) {
        pixels.data[i * 4 + 3] = 60 + mask[i] * 195 / 255
      }
    }
    ctx.putImageData(pixels, 0, 0, x, y, w, h)
  }

  function replay() {
    mask.set(base)
    for (const stroke of strokes) paint(mask, width, height, stroke)
    preview(0, 0, width, height)
  }
  replay()

  function draw(event: PointerEvent) {
    if (!active) return
    const rect = canvas.getBoundingClientRect()
    const x = (event.clientX - rect.x) * width / rect.width
    const y = (event.clientY - rect.y) * height / rect.height
    const [previousX, previousY] = active.points.at(-1) || [x,y]
    active.points.push([x,y])
    paint(mask, width, height, {...active,points:[[previousX,previousY],[x,y]]})
    const r = active.radius
    const left = Math.max(0, Math.floor(Math.min(x, previousX) - r))
    const top = Math.max(0, Math.floor(Math.min(y, previousY) - r))
    const right = Math.min(width, Math.ceil(Math.max(x, previousX) + r))
    const bottom = Math.min(height, Math.ceil(Math.max(y, previousY) + r))
    if (right > left && bottom > top) preview(left,top,right-left,bottom-top)
  }
  canvas.onpointerdown = event => {
    if (!event.isPrimary) return
    canvas.setPointerCapture(event.pointerId)
    if (pan.getAttribute('aria-pressed') === 'true') {
      offset = [event.clientX + viewport.scrollLeft,event.clientY + viewport.scrollTop]
      return
    }
    active = { points:[], radius:Number(brush.value)/2, value }
    draw(event)
  }
  canvas.onpointermove = event => {
    if (offset) {
      viewport.scrollLeft = offset[0] - event.clientX
      viewport.scrollTop = offset[1] - event.clientY
    } else draw(event)
  }
  canvas.onlostpointercapture = () => {
    offset = undefined
    if (!active) return
    strokes = [...strokes, active]
    active = undefined
    redo = []
  }

  function keys(event: KeyboardEvent) {
    if (event.key === 'Escape') close(initial)
    if (!(event.metaKey || event.ctrlKey) || event.code !== 'KeyZ') return
    event.preventDefault()
    if (event.shiftKey) {
      const stroke = redo.pop()
      if (stroke) strokes = [...strokes, stroke]
    } else if (strokes.length) {
      redo.push(strokes.at(-1)!)
      strokes = strokes.slice(0,-1)
    }
    replay()
  }
  function close(next: Stroke[]) {
    editor.hidden = true
    document.body.style.overflow = ''
    window.removeEventListener('resize',resize)
    document.removeEventListener('keydown',keys)
    canvas.onpointerdown = canvas.onpointermove = canvas.onlostpointercapture = null
    canvas.width = 0
    zoom.oninput = null
    document.getElementById('done')!.onclick = null
    finish(next)
  }
  document.getElementById('done')!.onclick = () => close(strokes)
  document.addEventListener('keydown', keys)
}
