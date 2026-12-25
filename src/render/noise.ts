import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RGBAFormat, RepeatWrapping } from 'three'

/** 継ぎ目なく繰り返せるノイズ画像。RGBA にそれぞれ細かさの違うノイズを入れる */
export function makeNoiseTexture(size = 256): DataTexture {
  let s = 1337
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296)
  const layer = (cells: number, octaves: number) => {
    const out = new Float32Array(size * size)
    let amp = 1
    let sum = 0
    for (let o = 0; o < octaves; o++, cells *= 2, amp *= 0.55) {
      const g = Float32Array.from({ length: cells * cells }, rnd)
      sum += amp
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const fx = (x / size) * cells
          const fy = (y / size) * cells
          const x0 = Math.floor(fx) % cells
          const y0 = Math.floor(fy) % cells
          const x1 = (x0 + 1) % cells
          const y1 = (y0 + 1) % cells
          let tx = fx % 1
          let ty = fy % 1
          tx = tx * tx * (3 - 2 * tx)
          ty = ty * ty * (3 - 2 * ty)
          const a = g[y0 * cells + x0] * (1 - tx) + g[y0 * cells + x1] * tx
          const b = g[y1 * cells + x0] * (1 - tx) + g[y1 * cells + x1] * tx
          out[y * size + x] += amp * (a * (1 - ty) + b * ty)
        }
      }
    }
    return out.map((v) => v / sum)
  }
  const ch = [layer(4, 5), layer(16, 4), layer(64, 3), layer(128, 1)]
  const data = new Uint8Array(size * size * 4)
  for (let i = 0; i < size * size; i++) for (let c = 0; c < 4; c++) data[i * 4 + c] = ch[c][i] * 255
  const t = new DataTexture(data, size, size, RGBAFormat)
  t.wrapS = t.wrapT = RepeatWrapping
  t.magFilter = LinearFilter
  t.minFilter = LinearMipmapLinearFilter
  t.generateMipmaps = true
  t.anisotropy = 4
  t.needsUpdate = true
  return t
}
