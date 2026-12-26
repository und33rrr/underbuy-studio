export type Settings = {
  model: 'auto' | 'full' | 'compact', size: number, padding: number, scale: number, color: string,
  format: 'png' | 'jpeg' | 'webp', quality: number
}
export type Layout = Settings & { x: number, y: number }
export const defaults: Settings = {
  model: 'auto', size: 0, padding: 8, scale: 100, color: '#ffffff', format: 'png', quality: 100
}

export function bounds(mask: Uint8Array, width: number, height: number) {
  let left = width, top = height, right = -1, bottom = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!mask[y * width + x]) continue
      if (x < left) left = x
      if (x > right) right = x
      if (y < top) top = y
      bottom = y
    }
  }
  if (right < 0) throw new Error('Товар не выделен. Восстановите область кистью.')
  return { left, top, width: right - left + 1, height: bottom - top + 1 }
}

export function fillRatio(layout: Layout) {
  return Math.min(1, (1 - 2 * layout.padding / 100) * layout.scale / 100)
}

export function geometry(box: ReturnType<typeof bounds>, layout: Layout) {
  const longest = Math.max(box.width, box.height)
  const fraction = fillRatio(layout)
  const side = layout.size || Math.ceil(longest / fraction)
  const ratio = layout.size ? side * fraction / longest : 1
  const width = Math.max(1, Math.round(box.width * ratio))
  const height = Math.max(1, Math.round(box.height * ratio))
  const left = Math.max(0, Math.min(side - width, Math.round((side - width) / 2 + layout.x * side / 100)))
  const top = Math.max(0, Math.min(side - height, Math.round((side - height) / 2 + layout.y * side / 100)))
  return { side, width, height, left, top }
}

// Copy straight RGBA at integer coordinates. Opaque samples never enter a resampler.
export function composite(source: Uint8ClampedArray, stride: number, mask: Uint8Array,
  box: ReturnType<typeof bounds>, output: Uint8ClampedArray, side: number,
  left: number, top: number, color: string) {
  const rgb = parseInt(color.slice(1), 16)
  const background = [rgb >> 16, rgb >> 8 & 255, rgb & 255]
  for (let i = 0; i < output.length; i += 4) {
    output[i] = background[0]
    output[i + 1] = background[1]
    output[i + 2] = background[2]
    output[i + 3] = 255
  }
  for (let y = Math.max(0, -top); y < Math.min(box.height, side - top); y++) {
    for (let x = Math.max(0, -left); x < Math.min(box.width, side - left); x++) {
      const index = (y + box.top) * stride + x + box.left
      const src = index * 4
      const dst = ((y + top) * side + x + left) * 4
      const alpha = mask[index] * source[src + 3] / 65025
      if (!alpha) continue
      for (let c = 0; c < 3; c++) {
        output[dst + c] = alpha === 1 ? source[src + c] :
          Math.round(background[c] + (source[src + c] - background[c]) * alpha)
      }
    }
  }
}

export function expandMask(logits: Float32Array, width: number, height: number, compact = false) {
  const size = Math.sqrt(logits.length)
  if (!Number.isInteger(size)) throw new Error('Неверный размер маски')
  const probability = compact ? logits : logits.map(v => 1 / (1 + Math.exp(-v)))
  const mask = new Uint8Array(width * height)
  const coordinate = (n: number, total: number) =>
    Math.min(size - 1, Math.max(0, (n + .5) * size / total - .5))
  const columns = Float32Array.from({ length: width }, (_, x) => coordinate(x, width))
  for (let y = 0; y < height; y++) {
    const row = coordinate(y, height)
    const a = Math.floor(row) * size, b = Math.min(a + size, logits.length - size)
    for (let x = 0; x < width; x++) {
      const col = columns[x], i = Math.floor(col), j = Math.min(i + 1, size - 1)
      const u = col - i
      const first = probability[a + i] * (1 - u) + probability[a + j] * u
      const next = probability[b + i] * (1 - u) + probability[b + j] * u
      const p = first + (next - first) * (row % 1)
      mask[y * width + x] = p < .08 ? 0 : p > .92 ? 255 : Math.round((p - .08) * 255 / .84)
    }
  }
  return mask
}

export type Stroke = { points: number[][], radius: number, value: number }
export function paint(mask: Uint8Array, width: number, height: number, stroke: Stroke) {
  const { points, radius, value } = stroke
  for (let k = 0; k < points.length; k++) {
    const [x, y] = points[k], [a, b] = points[k - 1] || points[k]
    const dx = x - a, dy = y - b, length = dx * dx + dy * dy
    const left = Math.max(0, Math.floor(Math.min(a, x) - radius))
    const right = Math.min(width, Math.ceil(Math.max(a, x) + radius))
    const bottom = Math.min(height, Math.ceil(Math.max(b, y) + radius))
    for (let row = Math.max(0, Math.floor(Math.min(b, y) - radius)); row < bottom; row++) {
      for (let col = left; col < right; col++) {
        const u = col + .5 - a, v = row + .5 - b
        const t = length ? Math.min(1, Math.max(0, (u * dx + v * dy) / length)) : 0
        if ((u - t * dx) ** 2 + (v - t * dy) ** 2 <= radius ** 2) mask[row * width + col] = value
      }
    }
  }
}
