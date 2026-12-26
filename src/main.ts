import { defaults, fillRatio, type Layout, type Settings, type Stroke } from './pixels'
import type { Task } from './worker'
import { edit } from './editor'

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const button = (id: string) => el<HTMLButtonElement>(id)
const field = (id: string) => el<HTMLInputElement | HTMLSelectElement>(id)
const source = el<HTMLImageElement>('source')
const result = el<HTMLImageElement>('result')
const square = el('square')
const fill = el<HTMLInputElement>('fill')
const upload = el<HTMLInputElement>('upload')
const panel = el('panel')
const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl'
el('mod').textContent = mod
const keys = [['Вставить', 'V'], ['Скачать', 'S'], ['Копировать', 'Shift + C'],
  ['Отменить', 'Z'], ['Повторить', 'Shift + Z'], ['Очистить', 'Esc']]
el('shortcuts').innerHTML = keys.map(([name, key]) =>
  '<dt>' + name + '</dt><dd>' + (key === 'Esc' ? key : mod + ' + ' + key) + '</dd>').join('')
el('keys').onclick = () => el<HTMLDialogElement>('help').showModal()
el('closeHelp').onclick = () => el<HTMLDialogElement>('help').close()

function message(value: string) {
  el('status').textContent = value
}
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').catch(() => message('Автономный режим недоступен'))
}

let settings = { ...defaults }
try {
  settings = { ...defaults, ...JSON.parse(localStorage.getItem('underbuy-settings') || '{}') }
} catch { message('Настройки доступны до закрытия страницы') }

type State = { layout: Layout, strokes: Stroke[] }
type Photo = {
  file: File, url: string, preview?: string, blob?: Blob, mask?: Uint8Array,
  width?: number, height?: number, side?: number, status: string, error?: string,
  state: State, undo: State[], redo: State[], dirty: boolean, tab: HTMLButtonElement
}
let photos: Photo[] = []
let current: Photo | undefined
let busy: Photo | undefined
let worker: Worker | undefined
let comparing = false, moving = false, archive = false
let pending: number | undefined

function showPanel(open: boolean) {
  panel.hidden = !open
  button('settings').setAttribute('aria-expanded', String(open))
}
button('settings').onclick = () => showPanel(panel.hidden)
button('hide').onclick = () => showPanel(false)
document.addEventListener('pointerdown', event => {
  const target = event.target as Node
  if (!panel.contains(target) && !button('settings').contains(target)) showPanel(false)
})

function displaySettings() {
  const values = current?.state.layout || settings
  for (const key of Object.keys(defaults) as (keyof Settings)[]) {
    field(key).value = String(values[key])
    const label = el(key + 'Value')
    if (label) label.textContent = values[key] + '%'
  }
  el('qualityRow').hidden = values.format === 'png'
}

function saveSettings(values: Settings) {
  const {model, size, padding, scale, color, format, quality} = values
  settings = { model, size, padding, scale, color, format, quality }
  try { localStorage.setItem('underbuy-settings', JSON.stringify(settings)) }
  catch { message('Настройки доступны до закрытия страницы') }
}

function apply(values: Settings) {
  saveSettings(values)
  if (current) {
    if (current.state.layout.model !== settings.model) current.mask = undefined
    change(current, { ...current.state, layout: { ...current.state.layout, ...settings } })
  }
  displaySettings()
}
for (const key of Object.keys(defaults) as (keyof Settings)[]) {
  const control = field(key)
  control.oninput = () => {
    const label = el(key + 'Value')
    if (label) label.textContent = control.value + '%'
  }
  control.onchange = () => {
    const value = typeof defaults[key] === 'number' ? Number(control.value) : control.value
    apply({ ...(current?.state.layout || settings), [key]: value })
  }
}
button('defaults').onclick = () => apply(defaults)
displaySettings()

function refresh() {
  const photo = current
  el('empty').hidden = !!photo
  el('work').hidden = !photo
  el('queue').hidden = photos.length < 2
  button('zip').hidden = photos.length < 2
  button('zip').disabled = archive || photos.some(p => p.dirty || p === busy) || !photos.some(p => p.blob)
  for (const p of photos) {
    p.tab.setAttribute('aria-pressed', String(p === photo))
    p.tab.lastElementChild!.textContent = p.error ? 'Ошибка' : p.dirty || p === busy ? '…' : '✓'
  }
  if (!photo) return
  const ready = !!photo.blob && !photo.dirty && busy !== photo
  for (const id of ['copy', 'download', 'compare', 'move', 'center']) button(id).disabled = !ready
  button('mask').disabled = !photo.mask || busy === photo || photo.dirty
  button('retry').disabled = busy === photo
  button('undo').disabled = !photo.undo.length
  button('redo').disabled = !photo.redo.length
  el('inputSize').textContent = photo.width ? photo.width + ' × ' + photo.height : ''
  el('outputSize').textContent = ready ? photo.side + ' × ' + photo.side : ''
  square.hidden = !photo.preview
  square.classList.toggle('comparing', comparing)
  square.style.backgroundColor = comparing ? '' : photo.state.layout.color
  fill.disabled = !ready || comparing
  const percentage = Math.round(fillRatio(photo.state.layout) * 100)
  fill.min = String(Math.min(40, percentage))
  fill.value = String(percentage)
  el('fillValue').textContent = percentage + '%'
  button('smaller').disabled = fill.disabled || percentage <= Number(fill.min)
  button('larger').disabled = fill.disabled || percentage >= 100
  result.style.transform = ''
  const view = comparing ? photo.url : photo.preview
  if (view && result.src !== view) result.src = view
  el('progress').textContent = ready ? '' : photo.error || photo.status
  button('compare').setAttribute('aria-pressed', String(comparing))
  result.classList.toggle('moving', moving && ready && !comparing)
  button('move').setAttribute('aria-pressed', String(moving))
  const count = photos.filter(p => p.blob && !p.dirty && busy !== p).length
  message(photos.length > 1 ? 'Готово ' + count + ' из ' + photos.length :
    ready ? 'Обработка завершена' : photo.error ? 'Ошибка обработки' : '')
}

function select(photo: Photo) {
  current = photo
  moving = comparing = false
  source.src = photo.url
  displaySettings()
  refresh()
}

function change(photo: Photo, state: State) {
  photo.undo.push(photo.state)
  photo.redo = []
  if (photo.state.layout.model !== state.layout.model) photo.mask = undefined
  photo.state = state
  enqueue(photo)
}
function enqueue(photo: Photo) {
  photo.dirty = true
  photo.error = undefined
  photo.status = 'В очереди'
  comparing = false
  refresh()
  if (!busy && !archive) {
    clearTimeout(pending)
    pending = window.setTimeout(processQueue, 50)
  }
}

function history(undo: boolean) {
  const photo = current
  if (!photo) return
  const state = (undo ? photo.undo : photo.redo).pop()
  if (!state) return
  const stack = undo ? photo.redo : photo.undo
  stack.push(photo.state)
  if (photo.state.layout.model !== state.layout.model) photo.mask = undefined
  photo.state = state
  displaySettings()
  enqueue(photo)
}
button('undo').onclick = () => history(true)
button('redo').onclick = () => history(false)

function getWorker() {
  if (worker) return worker
  worker = new Worker(new URL('./worker.ts', import.meta.url), {type:'module'})
  worker.onmessage = ({ data }) => {
    if (data.message) {
      if (busy) busy.status = data.message
      refresh()
      return
    }
    if (archive) {
      archive = false
      if (data.zip) download(data.zip, 'underbuy.zip')
      refresh()
      if (data.error) message('Ошибка архива · ' + data.error)
      processQueue()
      return
    }
    const photo = busy
    busy = undefined
    if (!photo) return
    if (data.mask && !photo.dirty) photo.mask = data.mask
    if (!photo.dirty) {
      if (photo.preview) URL.revokeObjectURL(photo.preview)
      photo.preview = undefined
      photo.blob = data.blob
      photo.error = data.error
      if (data.blob) {
        photo.preview = URL.createObjectURL(data.blob)
        photo.width = data.width
        photo.height = data.height
        photo.side = data.side
      }
    }
    refresh()
    processQueue()
  }
  worker.onerror = () => {
    worker?.terminate()
    worker = undefined
    archive = false
    busy = undefined
    for (const photo of photos) {
      if (!photo.blob || photo.dirty) {
        photo.error = 'Обработка прервана. Попробуйте ещё раз.'
        photo.dirty = false
      }
    }
    refresh()
  }
  return worker
}

function processQueue() {
  if (busy || archive) return
  busy = photos.find(p => p.dirty)
  if (!busy) return
  busy.dirty = false
  busy.status = 'Чтение фотографии'
  const model = busy.state.layout.model
  const constrained = /iPhone|iPad|Android/.test(navigator.userAgent) ||
    /Safari/.test(navigator.userAgent) && !/Chrome|Chromium/.test(navigator.userAgent) ||
    (navigator as Navigator & {deviceMemory?:number}).deviceMemory! <= 4
  const compact = model === 'compact' || model === 'auto' && constrained
  const task: Task = { file: busy.file, mask: busy.mask, compact, ...busy.state }
  getWorker().postMessage(task)
  refresh()
}

function add(files: File[]) {
  const accepted = files.filter(f => /^image\/(png|jpeg|webp)$/i.test(f.type) ||
    (!f.type && /\.(png|jpe?g|webp)$/i.test(f.name)))
  if (!accepted.length) {
    message('Выберите изображение JPG, PNG или WebP')
    return
  }
  showPanel(false)
  const first = photos.length
  for (const file of accepted) {
    const tab = document.createElement('button')
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.src = url
    image.alt = ''
    tab.title = file.name
    tab.append(image, String(photos.length + 1), document.createElement('span'))
    const photo: Photo = {
      file, tab, url, dirty:true, status:'В очереди', undo:[], redo:[],
      state:{layout:{...settings,x:0,y:0},strokes:[]}
    }
    tab.onclick = () => select(photo)
    photos.push(photo)
    el('queue').append(tab)
  }
  select(photos[first])
  processQueue()
}
source.onload = () => {
  if (!current || source.src !== current.url) return
  current.width = source.naturalWidth
  current.height = source.naturalHeight
  refresh()
}
document.querySelectorAll<HTMLElement>('[data-upload]').forEach(node => node.onclick = () => upload.click())
upload.onchange = () => {
  add(Array.from(upload.files || []))
  upload.value = ''
}
document.addEventListener('paste', event => {
  const files = Array.from(event.clipboardData?.files || [])
  if (!files.length || !el('editor').hidden) return
  event.preventDefault()
  add(files)
})
button('paste').onclick = async () => {
  try {
    const files: File[] = []
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find(t => /^image\/(png|jpeg|webp)$/.test(t))
      if (type) files.push(new File([await item.getType(type)], 'clipboard', {type}))
    }
    add(files)
  } catch { message('Используйте ' + mod + ' + V или выберите файлы') }
}
document.ondragover = event => {
  event.preventDefault()
  document.body.classList.add('dragging')
}
document.ondragleave = event => {
  if (!event.relatedTarget) document.body.classList.remove('dragging')
}
document.ondrop = event => {
  event.preventDefault()
  document.body.classList.remove('dragging')
  if (el('editor').hidden) add(Array.from(event.dataTransfer?.files || []))
}

function clear() {
  if (busy || archive) {
    worker?.terminate()
    worker = undefined
  }
  busy = current = undefined
  archive = false
  for (const photo of photos) {
    URL.revokeObjectURL(photo.url)
    if (photo.preview) URL.revokeObjectURL(photo.preview)
  }
  photos = []
  el('queue').replaceChildren()
  source.removeAttribute('src')
  result.removeAttribute('src')
  message('')
  refresh()
  displaySettings()
}
button('clear').onclick = clear
button('retry').onclick = () => {
  if (!current) return
  current.mask = undefined
  enqueue(current)
}
button('reset').onclick = () => {
  if (!current) return
  change(current, {layout:{...defaults,model:settings.model,x:0,y:0},strokes:[]})
  displaySettings()
}
button('center').onclick = () => {
  if (current) change(current, {...current.state, layout:{...current.state.layout,x:0,y:0}})
}
button('compare').onclick = () => {
  comparing = !comparing
  moving = false
  refresh()
}
fill.oninput = () => {
  if (!current) return
  const percentage = Number(fill.value)
  el('fillValue').textContent = percentage + '%'
  result.style.transform = 'scale(' + percentage / (100 * fillRatio(current.state.layout)) + ')'
}

function resizeProduct(percentage: number) {
  if (!current || fill.disabled) return
  const layout = { ...current.state.layout }
  const fraction = 100 - 2 * layout.padding
  layout.scale = percentage * 100 / fraction
  if (layout.scale < 50 || layout.scale > 150) {
    layout.padding = (100 - percentage) / 2
    layout.scale = 100
  }
  change(current, { ...current.state, layout })
  displaySettings()
}
fill.onchange = () => resizeProduct(Number(fill.value))
button('smaller').onclick = () => resizeProduct(Math.max(Number(fill.min), Number(fill.value) - 5))
button('larger').onclick = () => resizeProduct(Math.min(100, Number(fill.value) + 5))

button('move').onclick = () => {
  moving = !moving
  comparing = false
  refresh()
}

let start: { x:number, y:number, photo:Photo } | undefined
result.onpointerdown = event => {
  if (!moving || !current || button('move').disabled) return
  start = {x:event.clientX,y:event.clientY,photo:current}
  result.setPointerCapture(event.pointerId)
}
result.onpointermove = event => {
  if (start) result.style.transform = 'translate(' + (event.clientX - start.x) + 'px,' + (event.clientY - start.y) + 'px)'
}
result.onpointercancel = () => {
  start = undefined
  result.style.transform = ''
}
result.onpointerup = event => {
  if (!start) return
  const {x,y,photo} = start
  start = undefined
  result.style.transform = ''
  const factor = 100 / square.clientWidth
  const layout = { ...photo.state.layout }
  layout.x += (event.clientX - x) * factor
  layout.y += (event.clientY - y) * factor
  change(photo,{...photo.state,layout})
}

button('mask').onclick = () => {
  const photo = current
  if (!photo?.mask || !source.naturalWidth) return
  edit(source, photo.mask, photo.state.strokes, strokes => {
    if (photo.state.strokes !== strokes) change(photo, {...photo.state,strokes})
  })
}

function filename(photo: Photo, index: number) {
  const name = photo.file.name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g,'_')
  const format = photo.state.layout.format
  return (index + 1) + '-' + name + '.' + (format === 'jpeg' ? 'jpg' : format)
}
function download(blob: Blob, name: string) {
  const link = document.createElement('a')
  link.download = name
  link.href = URL.createObjectURL(blob)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 60000)
}
button('download').onclick = () => {
  if (current?.blob) download(current.blob, filename(current, photos.indexOf(current)))
}
button('zip').onclick = () => {
  archive = true
  const files: [string, Blob][] = []
  photos.forEach((photo, i) => {
    if (photo.blob) files.push([filename(photo,i), photo.blob])
  })
  getWorker().postMessage({archive:files})
  refresh()
  message('Создание архива')
}
button('copy').onclick = async () => {
  const blob = current?.blob
  if (!blob) return
  try {
    const png = blob.type === 'image/png' ? blob : createImageBitmap(blob).then(bitmap => {
      const canvas = new OffscreenCanvas(bitmap.width,bitmap.height)
      canvas.getContext('2d')!.drawImage(bitmap,0,0)
      bitmap.close()
      return canvas.convertToBlob()
    })
    await navigator.clipboard.write([new ClipboardItem({'image/png':png})])
    message('Скопировано в буфер обмена')
  } catch { message('Копирование недоступно. Нажмите «Скачать».') }
}

document.addEventListener('keydown', event => {
  if (!el('editor').hidden || el<HTMLDialogElement>('help').open) return
  if (event.key === 'Escape') {
    if (!panel.hidden) showPanel(false)
    else clear()
    return
  }
  if (!(event.metaKey || event.ctrlKey)) return
  const action = event.code === 'KeyS' ? 'download' :
    event.code === 'KeyC' && event.shiftKey ? 'copy' :
    event.code === 'KeyZ' ? (event.shiftKey ? 'redo' : 'undo') : ''
  if (action) {
    event.preventDefault()
    button(action).click()
  }
})
