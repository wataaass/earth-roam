import {
  BufferAttribute, BufferGeometry, Frustum, Group, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh, PerspectiveCamera,
  SRGBColorSpace, Sphere, Texture, Vector2, Vector3,
} from 'three'
import { A, enu, horizonDistance, lonLatToTile, tileSize, tileToLonLat, toECEF } from './geo'
import type { RoadMap } from '../render/roadmap'
import type { Frame } from './frame'
import { HeightStore, maxHeightZoom, sampleTile, type HeightTile } from './heights'
import { BASE_IMAGERY, allowsBelowSea, imageryCandidates, type ImagerySource } from './sources'
import { polarCap } from './polar'
import { terrainMaterial, type TerrainUniforms } from '../render/materials'

const SEG = 32
const MAX_ZOOM = 18
const MIN_ZOOM = 2
const GRID_ZOOM = 22 // 細かい模様の座標は z22 のタイル（約8m）を 1 とする

// ---- 格子の番号と UV は全タイルで共通 ----
const N = SEG + 1
const PERIM: number[] = []
for (let i = 0; i < SEG; i++) PERIM.push(i)
for (let i = 0; i < SEG; i++) PERIM.push(i * N + SEG)
for (let i = SEG; i > 0; i--) PERIM.push(SEG * N + i)
for (let i = SEG; i > 0; i--) PERIM.push(i * N)
const VERTS = N * N + PERIM.length
const uvAttr = (() => {
  const a = new Float32Array(VERTS * 2)
  for (let i = 0; i < N * N; i++) a.set([(i % N) / SEG, Math.floor(i / N) / SEG], i * 2)
  PERIM.forEach((p, k) => a.set([a[p * 2], a[p * 2 + 1]], (N * N + k) * 2))
  return new BufferAttribute(a, 2)
})()
const indexAttr = (() => {
  const idx: number[] = []
  for (let y = 0; y < SEG; y++) {
    for (let x = 0; x < SEG; x++) {
      const a = y * N + x
      idx.push(a, a + N, a + 1, a + 1, a + N, a + N + 1)
    }
  }
  PERIM.forEach((p, k) => {
    const k2 = (k + 1) % PERIM.length
    const q = PERIM[k2]
    idx.push(p, q, N * N + k, q, N * N + k2, N * N + k)
  })
  return new BufferAttribute(new Uint16Array(idx), 1)
})()

interface TexEntry { promise: Promise<Texture | null>; refs: number }

/** 写真タイル。拡大表示では親の写真を複数のタイルで使い回すので参照数で管理する */
class ImageryCache {
  private map = new Map<string, TexEntry>()

  async acquire(z: number, x: number, y: number, lon: number, lat: number) {
    for (const src of imageryCandidates(z, lon, lat)) {
      const zz = Math.min(z, src.maxZoom)
      const k = 2 ** (z - zz)
      const tx = Math.floor(x / k)
      const ty = Math.floor(y / k)
      const url = src.url(zz, tx, ty)
      const tex = await this.get(url, src)
      if (tex) return { tex, url, src, scale: 1 / k, off: new Vector2(x / k - tx, y / k - ty) }
    }
    return null
  }

  private get(url: string, src: ImagerySource): Promise<Texture | null> {
    let e = this.map.get(url)
    if (!e) {
      e = { refs: 0, promise: this.fetch(url, src).catch(() => { this.map.delete(url); return null }) }
      this.map.set(url, e)
    }
    e.refs++
    return e.promise
  }

  private async fetch(url: string, src: ImagerySource): Promise<Texture | null> {
    const res = await fetch(url)
    if (!res.ok) return null
    const blob = await res.blob()
    // 地域の写真は、範囲外だと単色の小さな画像を返すことがある
    if (src !== BASE_IMAGERY && blob.size < 2000) return null
    const t = new Texture(await createImageBitmap(blob) as any)
    t.flipY = false
    t.colorSpace = SRGBColorSpace
    t.magFilter = LinearFilter
    t.minFilter = LinearMipmapLinearFilter
    t.anisotropy = 8
    t.needsUpdate = true
    return t
  }

  release(url: string) {
    const e = this.map.get(url)
    if (!e || --e.refs > 0) return
    this.map.delete(url)
    void e.promise.then((t) => { t?.dispose(); (t?.image as ImageBitmap | undefined)?.close?.() })
  }
}

export interface MaskProvider { mask(x: number, y: number): Texture | null }

class Tile {
  state: 'idle' | 'loading' | 'ready' | 'failed' = 'idle'
  children: Tile[] | null = null
  mesh: Mesh | null = null
  uniforms: TerrainUniforms | null = null
  readonly center = new Vector3()
  readonly up = new Vector3()
  readonly lon: number
  readonly lat: number
  readonly edge: number
  radius: number
  texUrl = ''
  src: ImagerySource | null = null
  seen = 0
  retryAt = 0

  constructor(readonly z: number, readonly x: number, readonly y: number, h: number) {
    const [lon, lat] = tileToLonLat(x + 0.5, y + 0.5, z)
    this.lon = lon
    this.lat = lat
    this.edge = tileSize(lat, z)
    this.center.set(...toECEF(lon, lat, h))
    this.up.set(...enu(lon, lat).u)
    this.radius = Math.min(this.edge * 0.75, A)
  }
}

export class Terrain {
  readonly group = new Group()
  readonly heights = new HeightStore()
  /** 画面上で1タイルが何ピクセルを超えたら細かくするか */
  detail = 420
  roadMap: RoadMap | null = null
  private imagery = new ImageryCache()
  private roots: Tile[] = []
  private wanted: { t: Tile; p: number }[] = []
  private inflight = 0
  private frameNo = 0
  private lastVersion = -1
  private frustum = new Frustum()
  private camE = new Vector3()
  private camUp = new Vector3()
  private shown = new Set<Tile>()
  private all = new Set<Tile>()
  private caps = [polarCap(1), polarCap(-1)]

  constructor(private frame: Frame, private masks: MaskProvider) {
    this.group.add(...this.caps)
    const n = 2 ** MIN_ZOOM
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) this.roots.push(new Tile(MIN_ZOOM, x, y, 0))
  }

  get pending() { return this.inflight + this.wanted.length }

  /** 表示中の写真の出典 */
  credits(): ImagerySource[] {
    return [...new Set([...this.shown].map((t) => t.src).filter((s): s is ImagerySource => !!s))]
  }

  update(camera: PerspectiveCamera, viewportH: number, camLon: number, camLat: number, camH: number) {
    this.frameNo++
    this.camE.set(...toECEF(camLon, camLat, camH))
    this.camUp.set(...enu(camLon, camLat).u)
    const vp = new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    this.frustum.setFromProjectionMatrix(vp.multiply(this.frame.ecefToWorld))
    const px = viewportH / (2 * Math.tan((camera.fov * Math.PI) / 360))
    const hz = horizonDistance(camH)
    const horizon = Math.atan(hz / A) + 0.055

    this.wanted.length = 0
    const show = new Set<Tile>()
    for (const r of this.roots) this.visit(r, px, horizon, show)

    for (const t of this.shown) if (!show.has(t) && t.mesh) t.mesh.visible = false
    const rebase = this.lastVersion !== this.frame.version
    this.lastVersion = this.frame.version
    if (rebase) {
      for (const t of this.all) this.place(t)
      for (const c of this.caps) { c.matrix.copy(this.frame.ecefToWorld); c.matrixWorldNeedsUpdate = true }
    }
    for (const t of show) {
      if (t.mesh) t.mesh.visible = true
      this.applyMask(t)
    }
    this.shown = show

    this.wanted.sort((a, b) => b.p - a.p)
    while (this.inflight < 40 && this.wanted.length) void this.load(this.wanted.shift()!.t)
    if (this.frameNo % 60 === 0) this.evict()
  }

  /**
   * 表示するタイルを決める。戻り値はこのタイルの範囲を埋められたか。
   * 粗い順に1段ずつ待つと遅いので、途中の段は3段おきにだけ読み、細かい段を同時に取りにいく。
   */
  private visit(t: Tile, px: number, horizon: number, show: Set<Tile>): boolean {
    const ang = Math.acos(Math.min(1, Math.max(-1, t.up.dot(this.camUp))))
    if (ang - t.radius / A > horizon) return true // 地平線の向こう
    t.seen = this.frameNo
    const dist = Math.max(1, this.camE.distanceTo(t.center) - t.radius)
    const visible = this.frustum.intersectsSphere(new Sphere(t.center, t.radius * 1.15))
    const size = (t.edge / dist) * px
    const split = t.z < MAX_ZOOM && size > this.detail && (visible || dist < 300)
    const ready = t.state === 'ready'

    if (!ready && (!split || t.z % 3 === 2)) {
      if (t.state === 'idle' || (t.state === 'failed' && performance.now() > t.retryAt)) {
        // 画面を早く埋めるため、粗い段と視界の中を先に読む
        this.wanted.push({ t, p: (split ? 1e6 - t.z : size) * (visible ? 1 : 0.01) })
      }
    }
    if (split && !t.children) t.children = this.makeChildren(t)
    if (t.children && (split || !ready)) {
      const local = new Set<Tile>()
      let ok = true
      for (const c of t.children) {
        ok = (split ? this.visit(c, px, horizon, local) : this.showLoaded(c, local)) && ok
      }
      // 自分がまだ無いときは、一部しか埋まらなくても子を出しておく
      if (ok || !ready) {
        for (const c of local) show.add(c)
        return ok
      }
    }
    if (ready && visible) show.add(t)
    return ready
  }

  /** 縮小していくとき、親が読めるまで読み込み済みの子で代用する */
  private showLoaded(t: Tile, show: Set<Tile>): boolean {
    t.seen = this.frameNo
    if (t.state === 'ready') { show.add(t); return true }
    if (!t.children) return false
    let ok = true
    for (const c of t.children) ok = this.showLoaded(c, show) && ok
    return ok
  }

  private makeChildren(t: Tile): Tile[] {
    return [0, 1, 2, 3].map((i) => {
      const cx = t.x * 2 + (i & 1)
      const cy = t.y * 2 + (i >> 1)
      const [lon, lat] = tileToLonLat(cx + 0.5, cy + 0.5, t.z + 1)
      return new Tile(t.z + 1, cx, cy, this.heights.sample(lon, lat) ?? 0)
    })
  }

  private async load(t: Tile) {
    t.state = 'loading'
    this.inflight++
    try {
      const [ht, img] = await Promise.all([
        this.heightFor(t),
        this.imagery.acquire(t.z, t.x, t.y, t.lon, t.lat),
      ])
      if (!img) throw new Error('no imagery')
      t.texUrl = img.url
      t.src = img.src
      const k = 2 ** Math.max(0, t.z - 14)
      const gs = 2 ** (GRID_ZOOM - t.z)
      t.uniforms = {
        uMap: { value: img.tex },
        uTex: { value: img.off },
        uTexScale: { value: img.scale },
        uSat: { value: img.src.saturation },
        uMask: { value: null },
        uMaskOff: { value: new Vector2((t.x % k) / k, (t.y % k) / k) },
        uMaskScale: { value: 0 },
        uGrid: { value: new Vector2((t.x * gs) % 1024, (t.y * gs) % 1024) },
        uGridScale: { value: gs },
        uNear: { value: new Vector3() },
      }
      t.mesh = new Mesh(this.geometry(t, ht), terrainMaterial(t.uniforms))
      t.mesh.receiveShadow = true
      t.mesh.castShadow = t.z >= 15
      t.mesh.visible = false
      t.mesh.matrixAutoUpdate = false
      this.place(t)
      this.group.add(t.mesh)
      this.all.add(t)
      t.state = 'ready'
    } catch {
      t.state = 'failed'
      t.retryAt = performance.now() + 5000
    } finally {
      this.inflight--
    }
  }

  private async heightFor(t: Tile): Promise<HeightTile | null> {
    let z = Math.min(maxHeightZoom(t.lon, t.lat), Math.max(0, t.z - 2))
    for (; z >= 0; z = z > 9 ? z - 1 : z - 3) {
      const k = 2 ** (t.z - z)
      const h = await this.heights.load(z, Math.floor(t.x / k), Math.floor(t.y / k))
      if (h) return h
    }
    return null
  }

  private geometry(t: Tile, ht: HeightTile | null): BufferGeometry {
    const M = N + 2 // 法線を滑らかにするため、1マス外側まで計算する
    const P = new Float64Array(M * M * 3)
    const sea = new Float32Array(VERTS)
    const below = allowsBelowSea(t.lon, t.lat)
    const k = ht ? 2 ** (t.z - ht.z) : 1
    const mid = ht ? sampleTile(ht, (t.x + 0.5) / k - ht.x, (t.y + 0.5) / k - ht.y) : 0
    t.center.set(...toECEF(t.lon, t.lat, mid))
    for (let j = 0; j < M; j++) {
      const y = t.y + (j - 1) / SEG
      for (let i = 0; i < M; i++) {
        const x = t.x + (i - 1) / SEG
        const h = ht ? sampleTile(ht, x / k - ht.x, y / k - ht.y) : 0
        const [lon, lat] = tileToLonLat(x, y, t.z)
        const p = toECEF(lon, lat, h)
        const o = (j * M + i) * 3
        P[o] = p[0] - t.center.x
        P[o + 1] = p[1] - t.center.y
        P[o + 2] = p[2] - t.center.z
        if (i > 0 && j > 0 && i <= N && j <= N) sea[(j - 1) * N + i - 1] = !below && h <= 0.01 ? 1 : 0
      }
    }
    const pos = new Float32Array(VERTS * 3)
    const nor = new Float32Array(VERTS * 3)
    let r2 = 0
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++) {
        const v = j * N + i
        const o = ((j + 1) * M + i + 1) * 3
        for (let c = 0; c < 3; c++) pos[v * 3 + c] = P[o + c]
        r2 = Math.max(r2, P[o] ** 2 + P[o + 1] ** 2 + P[o + 2] ** 2)
        const ex = P[o + 3] - P[o - 3], ey = P[o + 4] - P[o - 2], ez = P[o + 5] - P[o - 1]
        const w = M * 3
        const nx = P[o - w] - P[o + w], ny = P[o - w + 1] - P[o + w + 1], nz = P[o - w + 2] - P[o + w + 2]
        const cx = ey * nz - ez * ny, cy = ez * nx - ex * nz, cz = ex * ny - ey * nx
        const l = Math.hypot(cx, cy, cz) || 1
        nor[v * 3] = cx / l; nor[v * 3 + 1] = cy / l; nor[v * 3 + 2] = cz / l
      }
    }
    // 隣と細かさが違うときの隙間を隠す、下向きの縁
    const drop = t.edge * 0.03 + 2
    PERIM.forEach((p, i) => {
      const v = N * N + i
      pos[v * 3] = pos[p * 3] - t.up.x * drop
      pos[v * 3 + 1] = pos[p * 3 + 1] - t.up.y * drop
      pos[v * 3 + 2] = pos[p * 3 + 2] - t.up.z * drop
      for (let c = 0; c < 3; c++) nor[v * 3 + c] = nor[p * 3 + c]
      sea[v] = sea[p]
    })
    t.radius = Math.sqrt(r2)
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(pos, 3))
    g.setAttribute('normal', new BufferAttribute(nor, 3))
    g.setAttribute('uv', uvAttr)
    g.setAttribute('aSea', new BufferAttribute(sea, 1))
    g.setIndex(indexAttr)
    g.boundingSphere = new Sphere(new Vector3(), t.radius + drop)
    return g
  }

  private place(t: Tile) {
    if (!t.mesh) return
    t.mesh.matrix.makeTranslation(t.center.x, t.center.y, t.center.z).premultiply(this.frame.ecefToWorld)
    t.mesh.matrixWorldNeedsUpdate = true
  }

  private applyMask(t: Tile) {
    if (t.z < 14 || !t.uniforms) return
    const k = 2 ** (t.z - 14)
    const m = this.masks.mask(Math.floor(t.x / k), Math.floor(t.y / k))
    t.uniforms.uMask.value = m
    t.uniforms.uMaskScale.value = m ? 1 / k : 0
    const r = this.roadMap
    if (r?.active) {
      t.uniforms.uNear.value.set((t.x / k - r.x0) / r.extent, (t.y / k - r.y0) / r.extent, 1 / k / r.extent)
    } else t.uniforms.uNear.value.z = 0
  }

  /** しばらく使っていないタイルを捨てる */
  private evict() {
    const walk = (t: Tile) => {
      if (!t.children) return
      t.children.forEach(walk)
      const stale = t.children.every((c) => !c.children && this.frameNo - c.seen > 240 && c.state !== 'loading')
      if (stale) {
        t.children.forEach((c) => this.dispose(c))
        t.children = null
      }
    }
    this.roots.forEach(walk)
  }

  private dispose(t: Tile) {
    this.all.delete(t)
    if (!t.mesh) return
    this.group.remove(t.mesh)
    // uv と index は共有なので、破棄前に外す
    t.mesh.geometry.deleteAttribute('uv')
    t.mesh.geometry.setIndex(null)
    t.mesh.geometry.dispose()
    ;(t.mesh.material as any).dispose()
    this.imagery.release(t.texUrl)
    t.mesh = null
  }

  /** 移動先の標高を先に取っておく */
  async prefetchHeight(lon: number, lat: number): Promise<number> {
    const z = Math.min(12, maxHeightZoom(lon, lat))
    const [x, y] = lonLatToTile(lon, lat, z)
    await this.heights.load(z, Math.floor(x), Math.floor(y))
    return this.heights.sample(lon, lat) ?? 0
  }
}
