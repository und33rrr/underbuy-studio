import * as ort from 'onnxruntime-web/webgpu'
import { deflateSync, inflateSync, zipSync } from 'fflate'
import { bounds, composite, expandMask, geometry, paint, type Layout, type Stroke } from './pixels'

const root = new URL('../', self.location.href)
ort.env.wasm.wasmPaths = root.href
ort.env.wasm.numThreads = 1
let session: ort.InferenceSession | undefined
let compact = false
let provider = 'wasm'

function status(message: string) {
  self.postMessage({ message })
}

async function weights() {
  if (compact) {
    status('Загрузка модели U²-Netp')
    const response = await fetch(new URL('compact.onnx', root))
    if (!response.ok) throw Error('Не удалось загрузить модель')
    return new Uint8Array(await response.arrayBuffer())
  }
  const bytes = new Uint8Array(191877254)
  for (let i = 0; i < 2; i++) {
    status('Загрузка модели · ' + i + ' из 2 частей')
    const response = await fetch(new URL('model-' + i + '.bin', root))
    if (!response.ok) throw Error('Не удалось загрузить модель. Проверьте подключение.')
    const part = new Uint8Array(await response.arrayBuffer())
    if (part.length !== bytes.length / 2) throw Error('Повреждён файл модели')
    bytes.set(part, i * part.length)
  }
  return bytes
}

async function createSession(useGpu: boolean) {
  const data = await weights()
  status('Подготовка модели')
  if (useGpu && 'gpu' in navigator) {
    try {
      const gpu = await ort.InferenceSession.create(data, { executionProviders: ['webgpu'] })
      provider = 'webgpu'
      return gpu
    } catch (error) {
      console.warn('WebGPU:', error)
    }
  }
  provider = 'wasm'
  return ort.InferenceSession.create(data, { executionProviders: ['wasm'] })
}

function input(image: OffscreenCanvas) {
  const size = compact ? 320 : 512, area = size * size
  const canvas = new OffscreenCanvas(size, size)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, size, size)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, size, size)
  const rgba = ctx.getImageData(0, 0, size, size).data
  const data = new Float32Array(area * 3)
  const mean = [.485, .456, .406], std = [.229, .224, .225]
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < area; i++) data[c * area + i] = (rgba[i * 4 + c] / 255 - mean[c]) / std[c]
  }
  return new ort.Tensor('float32', data, [1, 3, size, size])
}

async function segment(image: OffscreenCanvas): Promise<Uint8Array> {
  session ??= await createSession(true)
  status('Удаление фона · ' + (compact ? 'U²-Netp' : 'BiRefNet') + ' · ' + provider.toUpperCase())
  const tensor = input(image)
  try {
    const name = session.outputNames[0]
    const outputs = await session.run({ [session.inputNames[0]]: tensor }, [name])
    const logits = outputs[name].data as Float32Array
    const mask = expandMask(logits, image.width, image.height, compact)
    for (const output of Object.values(outputs)) output.dispose()
    return mask
  } catch (error) {
    if (provider === 'wasm') throw error
    console.warn('WebGPU:', error)
    await session.release().catch(() => {})
    session = await createSession(false)
    return segment(image)
  } finally {
    tensor.dispose()
  }
}

async function encode(canvas: OffscreenCanvas, layout: Layout) {
  const type = 'image/' + layout.format
  const blob = await canvas.convertToBlob({ type, quality: layout.quality / 100 })
  if (blob.type !== type) throw Error('Браузер не поддерживает этот формат. Выберите PNG.')
  return blob
}

async function render(image: OffscreenCanvas, mask: Uint8Array, layout: Layout) {
  const { width, height } = image
  const box = bounds(mask, width, height)
  const geo = geometry(box, layout)
  const { side, left, top } = geo
  const output = new OffscreenCanvas(side, side)
  const ctx = output.getContext('2d')!
  const source = image.getContext('2d')!.getImageData(0, 0, width, height).data
  if (!layout.size) {
    const pixels = ctx.createImageData(side, side)
    composite(source, width, mask, box, pixels.data, side, left, top, layout.color)
    ctx.putImageData(pixels, 0, 0)
  } else {
    const crop = new OffscreenCanvas(box.width, box.height)
    const cut = crop.getContext('2d')!
    const pixels = cut.createImageData(box.width, box.height)
    for (let y = 0; y < box.height; y++) {
      const start = (y + box.top) * width + box.left
      pixels.data.set(source.subarray(start * 4, (start + box.width) * 4), y * box.width * 4)
      for (let x = 0; x < box.width; x++) {
        const offset = (y * box.width + x) * 4 + 3
        pixels.data[offset] *= mask[start + x] / 255
      }
    }
    cut.putImageData(pixels, 0, 0)
    ctx.fillStyle = layout.color
    ctx.fillRect(0, 0, side, side)
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(crop, left, top, geo.width, geo.height)
    crop.width = 0
  }
  const blob = await encode(output, layout)
  output.width = 0
  return { blob, side, width, height }
}

export type Task = {file: File, compact: boolean, layout: Layout, mask?: Uint8Array, strokes: Stroke[]}
  | { archive: [string, Blob][] }

async function run(task: Task) {
  if ('archive' in task) {
    const files: Record<string, Uint8Array> = {}
    for (const [name, blob] of task.archive) files[name] = new Uint8Array(await blob.arrayBuffer())
    return { zip: new Blob([new Uint8Array(zipSync(files, { level: 0 }))], {type:'application/zip'}) }
  }
  const bitmap = await createImageBitmap(task.file)
  const image = new OffscreenCanvas(bitmap.width, bitmap.height)
  try {
    const ctx = image.getContext('2d', {willReadFrequently:true})!
    ctx.drawImage(bitmap, 0, 0)
    bitmap.close()
    if (!task.mask && compact !== task.compact) {
      await session?.release()
      session = undefined
      compact = task.compact
    }
    const mask = task.mask ? inflateSync(task.mask) : await segment(image)
    if (mask.length !== image.width * image.height) throw Error('Размер маски не совпадает с исходным фото')
    status('Формирование результата')
    for (const stroke of task.strokes) paint(mask, image.width, image.height, stroke)
    const packed = task.mask || deflateSync(mask, {level:1})
    const result = await render(image, mask, task.layout)
    return { ...result, mask: packed }
  } finally {
    image.width = 0
    bitmap.close()
  }
}

self.onmessage = async ({ data }: MessageEvent<Task>) => {
  try {
    self.postMessage(await run(data))
  } catch (error) {
    console.error(error)
    self.postMessage({ error: error instanceof Error ? error.message : String(error) })
  }
}
