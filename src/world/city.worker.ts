// z14 タイル1枚ぶんの街（建物・木・水面と道路の塗り分け）を作るワーカー
import { VectorTile, classifyRings } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { addBuilding, cleanRing, emptyMesh, pointInRings, type Building, type Pt, type Ring } from './city-build'
import { enu, tileSize, tileToLonLat, toECEF } from './geo'
import { hiddenByLandmark } from './hidden'
import { ROAD_CLASSES, packRoads, type RoadLine } from './roads'
import { HeightStore, maxHeightZoom, sampleTile, type HeightTile } from './heights'
import { VECTOR_TILEJSON, imageryCandidates } from './sources'

export interface CityRequest {
  id: number; x: number; y: number; roofZoom: number; treeDensity: number
  /** 屋上の写真だけを作り直す */
  roofOnly?: boolean
}
export interface RoofResult { id: number; sharpRoof: ImageBitmap }
export interface CityResult {
  id: number
  center: [number, number, number]
  up: [number, number, number]
  ground: number
  position: Float32Array; normal: Float32Array; color: Float32Array; facade: Float32Array; info: Float32Array
  index: Uint32Array
  trees: Float32Array // x,y,z,大きさ,乱数,針葉樹か,区画番号(8×8)
  roof: ImageBitmap | null
  mask: ImageBitmap
  /** 当たり判定用: 建物ごとに [上端の標高, 下端の標高, 点の数, x,y, …] */
  solids: Float32Array
  roads: Float32Array
}

const Z = 14
const EXTENT = 4096
const MASK = 1024
const heights = new HeightStore(40)
let template: Promise<string> | null = null

const vectorUrl = async (x: number, y: number) => {
  template ??= fetch(VECTOR_TILEJSON).then(async (r) => (await r.json()).tiles[0] as string)
  template.catch(() => (template = null))
  return (await template).replace('{z}', `${Z}`).replace('{x}', `${x}`).replace('{y}', `${y}`)
}

async function loadVector(x: number, y: number): Promise<VectorTile | null> {
  const r = await fetch(await vectorUrl(x, y))
  if (!r.ok) return null
  const buf = await r.arrayBuffer()
  return buf.byteLength ? new VectorTile(new PbfReader(new Uint8Array(buf)) as any) : null
}

/** 屋上と木の判定に使う航空写真を1枚にまとめる */
async function loadImagery(x: number, y: number, zoom: number) {
  const n = 2 ** (zoom - Z)
  const cv = new OffscreenCanvas(256 * n, 256 * n)
  const cx = cv.getContext('2d', { willReadFrequently: true })!
  await Promise.all(Array.from({ length: n * n }, async (_, i) => {
    const dx = i % n
    const dy = Math.floor(i / n)
    const [lon, lat] = tileToLonLat((x + (dx + 0.5) / n), (y + (dy + 0.5) / n), Z)
    for (const s of imageryCandidates(zoom, lon, lat)) {
      const z = Math.min(zoom, s.maxZoom)
      const k = 2 ** (zoom - z)
      const gx = x * n + dx
      const gy = y * n + dy
      try {
        const r = await fetch(s.url(z, Math.floor(gx / k), Math.floor(gy / k)))
        if (!r.ok) continue
        const blob = await r.blob()
        if (s.id !== 's2' && blob.size < 2000) continue
        const b = await createImageBitmap(blob)
        const w = 256 / k
        cx.drawImage(b, (gx % k) * w, (gy % k) * w, w, w, dx * 256, dy * 256, 256, 256)
        b.close()
        return
      } catch { /* 次の候補へ */ }
    }
  }))
  return { cv, cx, size: 256 * n }
}

const ROAD_WIDTH: Record<string, number> = {
  motorway: 14, trunk: 13, primary: 12, secondary: 10, tertiary: 8, minor: 6, service: 4, track: 3, path: 2, busway: 6,
}

function drawMask(vt: VectorTile | null, mpu: number) {
  const cv = new OffscreenCanvas(MASK, MASK)
  const cx = cv.getContext('2d', { willReadFrequently: true })!
  cx.fillStyle = '#000'
  cx.fillRect(0, 0, MASK, MASK)
  cx.globalCompositeOperation = 'lighter'
  const s = MASK / EXTENT
  const path = (rings: Pt[][], close: boolean) => {
    cx.beginPath()
    for (const r of rings) {
      r.forEach((p, i) => (i ? cx.lineTo(p.x * s, p.y * s) : cx.moveTo(p.x * s, p.y * s)))
      if (close) cx.closePath()
    }
  }
  const each = (layer: string, fn: (p: Record<string, any>, g: Pt[][], type: number) => void) => {
    const l = vt?.layers[layer]
    for (let i = 0; l && i < l.length; i++) {
      const f = l.feature(i)
      fn(f.properties, f.loadGeometry(), f.type)
    }
  }
  each('landcover', (p, g) => {
    if (p.class !== 'wood') return
    cx.fillStyle = '#0f0'
    path(g, true)
    cx.fill('evenodd')
  })
  cx.lineCap = cx.lineJoin = 'round'
  each('transportation', (p, g, type) => {
    if (type !== 2 || p.brunnel === 'tunnel' || !(p.class in ROAD_WIDTH)) return
    cx.strokeStyle = '#00f'
    cx.lineWidth = Math.max(1, (ROAD_WIDTH[p.class] / mpu) * s)
    path(g, false)
    cx.stroke()
  })
  each('waterway', (p, g) => {
    if (p.brunnel === 'tunnel') return
    cx.strokeStyle = '#f00'
    cx.lineWidth = Math.max(1, ((p.class === 'river' ? 12 : 3) / mpu) * s)
    path(g, false)
    cx.stroke()
  })
  each('water', (p, g) => {
    if (p.brunnel === 'tunnel') return
    cx.fillStyle = '#f00'
    path(g, true)
    cx.fill('evenodd')
  })
  return { cv, data: cx.getImageData(0, 0, MASK, MASK).data }
}

const hash = (x: number, y: number) => {
  const s = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453
  return s - Math.floor(s)
}
const lin = (v: number) => (v / 255) ** 2.2

async function build(q: CityRequest): Promise<{ r: CityResult; transfer: Transferable[] }> {
  const { x, y } = q
  const [lon, lat] = tileToLonLat(x + 0.5, y + 0.5, Z)
  const mpu = tileSize(lat, Z) / EXTENT
  const hz = Math.min(Z, maxHeightZoom(lon, lat))
  const loadHeight = async (): Promise<HeightTile | null> => {
    for (let z = hz; z >= 0; z--) {
      const k = 2 ** (Z - z)
      const t = await heights.load(z, Math.floor(x / k), Math.floor(y / k))
      if (t) return t
    }
    return null
  }
  const [vt, img, ht] = await Promise.all([loadVector(x, y), loadImagery(x, y, q.roofZoom), loadHeight()])
  const heightAt = (u: number, v: number) => {
    if (!ht) return 0
    const k = 2 ** (Z - ht.z)
    return sampleTile(ht, (x + u / EXTENT) / k - ht.x, (y + v / EXTENT) / k - ht.y)
  }
  const ground = heightAt(EXTENT / 2, EXTENT / 2)
  const center = toECEF(lon, lat, ground)
  const up = enu(lon, lat).u
  const place = (px: number, py: number, h: number): [number, number, number] => {
    const [lo, la] = tileToLonLat(x + px / EXTENT, y + py / EXTENT, Z)
    const p = toECEF(lo, la, h)
    return [p[0] - center[0], p[1] - center[1], p[2] - center[2]]
  }

  const photo = img.cx.getImageData(0, 0, img.size, img.size).data
  const photoAt = (px: number, py: number) => {
    const ix = Math.max(0, Math.min(img.size - 1, Math.floor((px / EXTENT) * img.size)))
    const iy = Math.max(0, Math.min(img.size - 1, Math.floor((py / EXTENT) * img.size)))
    return (iy * img.size + ix) * 4
  }

  // ---- 建物 ----
  const mesh = emptyMesh()
  const solids: number[] = []
  const occupied = new Uint8Array(512 * 512)
  const layer = vt?.layers.building
  // 上層の部品は、下を支える建物があるときだけ作る（データの欠けで宙に浮くのを防ぐ）
  const lower: { x0: number; y0: number; x1: number; y1: number; top: number }[] = []
  for (let i = 0; layer && i < layer.length; i++) {
    const f = layer.feature(i)
    if (f.type !== 3 || f.properties.hide_3d) continue
    const top = Number(f.properties.render_height) || 5
    for (const r of f.loadGeometry()) {
      let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
      for (const p of r) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y) }
      lower.push({ x0, y0, x1, y1, top })
    }
  }
  for (let i = 0; layer && i < layer.length; i++) {
    const f = layer.feature(i)
    if (f.type !== 3 || f.properties.hide_3d) continue
    const height = Math.max(3, Number(f.properties.render_height) || 5)
    const minHeight = Math.max(0, Number(f.properties.render_min_height) || 0)
    if (minHeight >= height) continue
    for (const poly of classifyRings(f.loadGeometry() as any)) {
      const rings = (poly as unknown as Ring[]).map(cleanRing).filter((r) => r.length > 2)
      if (!rings.length) continue
      let cx = 0, cy = 0, g = Infinity
      for (const p of rings[0]) { cx += p.x; cy += p.y; g = Math.min(g, heightAt(p.x, p.y)) }
      cx /= rings[0].length
      cy /= rings[0].length
      if (cx < 0 || cy < 0 || cx >= EXTENT || cy >= EXTENT) continue // 隣のタイルが受け持つ
      const [blon, blat] = tileToLonLat(x + cx / EXTENT, y + cy / EXTENT, Z)
      if (minHeight > 6 && !lower.some((l) => cx >= l.x0 && cx <= l.x1 && cy >= l.y0 && cy <= l.y1 &&
        l.top < height && l.top >= minHeight - 4)) continue
      if (hiddenByLandmark(blon, blat, height)) continue
      const b: Building = { rings, height, minHeight, seed: hash(cx + x * 7, cy + y * 3) }
      addBuilding(mesh, b, g, {
        place, up, metersPerUnit: mpu, extent: EXTENT,
        roofColor: (px, py) => { const o = photoAt(px, py); return [lin(photo[o]), lin(photo[o + 1]), lin(photo[o + 2])] },
      })
      solids.push(g + height, minHeight > 0 ? g + minHeight : g - 4, rings[0].length)
      let [x0, y0, x1, y1] = [EXTENT, EXTENT, 0, 0]
      for (const p of rings[0]) {
        solids.push(p.x, p.y)
        x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y)
      }
      for (let gy = Math.max(0, (y0 >> 3) - 1); gy <= Math.min(511, (y1 >> 3) + 1); gy++) {
        for (let gx = Math.max(0, (x0 >> 3) - 1); gx <= Math.min(511, (x1 >> 3) + 1); gx++) {
          const px = gx * 8 + 4, py = gy * 8 + 4
          if (pointInRings(rings, px, py) || pointInRings(rings, px - 5, py) || pointInRings(rings, px + 5, py) ||
            pointInRings(rings, px, py - 5) || pointInRings(rings, px, py + 5)) occupied[gy * 512 + gx] = 1
        }
      }
    }
  }

  // ---- 木: 航空写真で緑に写っている所と、森の範囲に植える ----
  const mask = drawMask(vt, mpu)
  const found: number[][] = []
  const step = 6.5 / mpu
  const conifer = Math.abs(lat) > 55 || ground > 1300
  const noTrees = Math.abs(lat) > 70 || ground > 3800
  for (let py = step / 2; !noTrees && py < EXTENT; py += step) {
    for (let px = step / 2; px < EXTENT; px += step) {
      const r1 = hash(px + x * 13, py + y * 17)
      const tx = Math.min(EXTENT - 1, px + (r1 - 0.5) * step)
      const ty = Math.min(EXTENT - 1, py + (hash(py + x, px + y) - 0.5) * step)
      const mo = (Math.floor(ty / 4) * MASK + Math.floor(tx / 4)) * 4
      if (mask.data[mo] > 60 || mask.data[mo + 2] > 90 || occupied[(ty >> 3) * 512 + (tx >> 3)]) continue
      const o = photoAt(tx, ty)
      const [r, gg, b] = [photo[o], photo[o + 1], photo[o + 2]]
      const lum = (r + 2 * gg + b) / 4
      const wood = mask.data[mo + 1] > 100
      const green = gg > r * 1.03 && gg > b * 1.02 && lum < 105
      if (!(green || (wood && lum < 120))) continue
      if (r1 > (wood ? 0.85 : 0.5)) continue
      found.push([tx, ty, r1])
    }
  }
  const keep = found.length ? q.treeDensity : 0
  const trees: number[] = []
  for (const [tx, ty, r1] of found) {
    if (hash(tx, ty) > keep) continue
    const s = hash(ty, tx)
    trees.push(...place(tx, ty, heightAt(tx, ty) - 0.2), 5 + s * s * 9, r1, conifer && s > 0.15 ? 1 : 0, (ty >> 9) * 8 + (tx >> 9))
  }

  // ---- 道路の中心線 ----
  const roads: RoadLine[] = []
  const tl = vt?.layers.transportation
  for (let i = 0; tl && i < tl.length; i++) {
    const f = tl.feature(i)
    const kind = ROAD_CLASSES.indexOf(String(f.properties.class))
    if (f.type !== 2 || kind < 0 || f.properties.brunnel === 'tunnel') continue
    for (const g of f.loadGeometry()) {
      const pts = g.map((p) => ({ x: p.x, y: p.y }))
      const m = pts[pts.length >> 1]
      // 立体交差の高架は下の道に重なるので描かない。水の上の橋だけは描く
      if (f.properties.brunnel === 'bridge') {
        const o = (Math.min(1023, Math.max(0, m.y >> 2)) * MASK + Math.min(1023, Math.max(0, m.x >> 2))) * 4
        if (mask.data[o] < 100) continue
      }
      let near = 0
      const R = Math.round(40 / mpu / 8)
      for (let dy = -R; dy <= R; dy += 2) {
        for (let dx = -R; dx <= R; dx += 2) near += occupied[((m.y >> 3) + dy) * 512 + (m.x >> 3) + dx] || 0
      }
      roads.push({ kind, oneway: !!f.properties.oneway, urban: near > 4, pts })
    }
  }

  const r: CityResult = {
    id: q.id, center, up, ground,
    position: new Float32Array(mesh.position), normal: new Float32Array(mesh.normal),
    color: new Float32Array(mesh.color), facade: new Float32Array(mesh.facade),
    info: new Float32Array(mesh.info), index: new Uint32Array(mesh.index),
    trees: new Float32Array(trees), solids: new Float32Array(solids), roads: packRoads(roads),
    roof: img.cv.transferToImageBitmap(), mask: mask.cv.transferToImageBitmap(),
  }
  return {
    r,
    transfer: [r.position.buffer, r.normal.buffer, r.color.buffer, r.facade.buffer, r.info.buffer, r.index.buffer,
      r.trees.buffer, r.solids.buffer, r.roads.buffer, r.roof!, r.mask],
  }
}

self.onmessage = async (e: MessageEvent<CityRequest>) => {
  try {
    if (e.data.roofOnly) {
      const sharpRoof = (await loadImagery(e.data.x, e.data.y, e.data.roofZoom)).cv.transferToImageBitmap()
      ;(self as unknown as Worker).postMessage({ id: e.data.id, sharpRoof } satisfies RoofResult, [sharpRoof])
      return
    }
    const { r, transfer } = await build(e.data)
    ;(self as unknown as Worker).postMessage(r, transfer)
  } catch (err) {
    ;(self as unknown as Worker).postMessage({ id: e.data.id, error: String(err) })
  }
}
