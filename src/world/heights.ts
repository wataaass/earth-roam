// 標高タイルの取得と補間。メインスレッドとワーカーの両方で使う。
import { lonLatToTile, tileSize, tileToLonLat } from './geo'
import {
  GSI_BOUNDS, GSI_DEM_MAX, GSI_DEM_MIN, TERRARIUM_MAX, allowsBelowSea, gsiDemUrl, inBounds, terrariumUrl,
} from './sources'

export interface HeightTile {
  z: number; x: number; y: number
  data: Float32Array // 256×256
}

const SIZE = 256

export function decodeTerrarium(px: Uint8ClampedArray, out: Float32Array, keepNegative: boolean) {
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    const h = px[j] * 256 + px[j + 1] + px[j + 2] / 256 - 32768
    out[i] = keepNegative ? h : Math.max(0, h)
  }
}

/** 国土地理院の標高PNG。欠測（海など）は fallback の値で埋める */
export function decodeGsi(px: Uint8ClampedArray, out: Float32Array, fallback: (i: number) => number) {
  for (let i = 0, j = 0; i < out.length; i++, j += 4) {
    const v = px[j] * 65536 + px[j + 1] * 256 + px[j + 2]
    out[i] = v === 8388608 ? fallback(i) : (v < 8388608 ? v : v - 16777216) * 0.01
  }
}

/** タイル内 u,v（0〜1）の標高。画素中心を基準に線形補間する */
export function sampleTile(t: HeightTile, u: number, v: number): number {
  const px = Math.max(0, Math.min(SIZE - 1.001, u * SIZE - 0.5))
  const py = Math.max(0, Math.min(SIZE - 1.001, v * SIZE - 0.5))
  const x = Math.floor(px)
  const y = Math.floor(py)
  const fx = px - x
  const fy = py - y
  const i = y * SIZE + x
  const d = t.data
  return (d[i] * (1 - fx) + d[i + 1] * fx) * (1 - fy) + (d[i + SIZE] * (1 - fx) + d[i + SIZE + 1] * fx) * fy
}

async function readPixels(url: string, signal?: AbortSignal): Promise<Uint8ClampedArray | null> {
  const res = await fetch(url, { signal })
  if (!res.ok) return null
  const bmp = await createImageBitmap(await res.blob(), {
    colorSpaceConversion: 'none', premultiplyAlpha: 'none',
  })
  const cv = new OffscreenCanvas(SIZE, SIZE)
  const cx = cv.getContext('2d', { willReadFrequently: true })!
  cx.drawImage(bmp, 0, 0)
  bmp.close()
  return cx.getImageData(0, 0, SIZE, SIZE).data
}

/** 標高データに写り込んだピラミッド本体。模型を置くので、まわりの地面の高さまで削る [経度, 緯度, 半径m, 標高] */
const BUMPS = [[31.1342, 29.9792, 210, 62], [31.1308, 29.9761, 200, 70], [31.1283, 29.9725, 120, 68]]

export function flattenBumps(t: HeightTile) {
  for (const [lon, lat, r, h] of BUMPS) {
    const [cx, cy] = lonLatToTile(lon, lat, t.z)
    const rad = (r / tileSize(lat, t.z)) * SIZE
    const px = (cx - t.x) * SIZE, py = (cy - t.y) * SIZE
    for (let y = Math.max(0, Math.floor(py - rad)); y <= Math.min(SIZE - 1, py + rad); y++) {
      for (let x = Math.max(0, Math.floor(px - rad)); x <= Math.min(SIZE - 1, px + rad); x++) {
        if (Math.hypot(x - px, y - py) <= rad) t.data[y * SIZE + x] = Math.min(t.data[y * SIZE + x], h)
      }
    }
  }
}

export class HeightStore {
  private cache = new Map<string, Promise<HeightTile | null>>()
  private ready = new Map<string, HeightTile>()

  constructor(private capacity = 400) {}

  load(z: number, x: number, y: number): Promise<HeightTile | null> {
    const key = `${z}/${x}/${y}`
    const hit = this.cache.get(key)
    if (hit) {
      this.cache.delete(key)
      this.cache.set(key, hit)
      return hit
    }
    const p = this.fetchTile(z, x, y).then(
      (t) => {
        if (t) this.ready.set(key, t)
        return t
      },
      () => {
        this.cache.delete(key) // 通信エラーは次の機会に再試行する
        return null
      },
    )
    this.cache.set(key, p)
    if (this.cache.size > this.capacity) {
      const old = this.cache.keys().next().value as string
      this.cache.delete(old)
      this.ready.delete(old)
    }
    return p
  }

  private async fetchTile(z: number, x: number, y: number): Promise<HeightTile | null> {
    const [lon, lat] = tileToLonLat(x + 0.5, y + 0.5, z)
    const data = new Float32Array(SIZE * SIZE)
    const world = async () => {
      const px = await readPixels(terrariumUrl(z, x, y))
      if (!px) return false
      decodeTerrarium(px, data, allowsBelowSea(lon, lat))
      return true
    }
    if (z >= GSI_DEM_MIN && z <= GSI_DEM_MAX && inBounds(GSI_BOUNDS, lon, lat)) {
      const px = await readPixels(gsiDemUrl(z, x, y))
      if (px) {
        let missing = false
        for (let j = 0; j < px.length && !missing; j += 4) missing = px[j] === 128 && !px[j + 1] && !px[j + 2]
        // 欠測は海か国外。沿岸だけなら 0、国境付近なら世界データで埋める
        if (missing) await world()
        decodeGsi(px, data, (i) => (data[i] > 30 ? data[i] : 0))
        return { z, x, y, data }
      }
    }
    if (!(await world())) return null
    const t = { z, x, y, data }
    flattenBumps(t)
    return t
  }

  /** 読み込み済みの中で一番細かい標高を返す。何もなければ null */
  sample(lon: number, lat: number): number | null {
    for (let z = TERRARIUM_MAX; z >= 0; z--) {
      const [tx, ty] = lonLatToTile(lon, lat, z)
      const t = this.ready.get(`${z}/${Math.floor(tx)}/${Math.floor(ty)}`)
      if (t) return sampleTile(t, tx - Math.floor(tx), ty - Math.floor(ty))
    }
    return null
  }
}

/** その場所で使う最大の標高ズーム（日本の測量データは14まで） */
export const maxHeightZoom = (lon: number, lat: number) =>
  inBounds(GSI_BOUNDS, lon, lat) ? GSI_DEM_MAX : TERRARIUM_MAX
