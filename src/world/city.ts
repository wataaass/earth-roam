import {
  BufferAttribute, BufferGeometry, Color, Group, InstancedMesh, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh,
  Quaternion, SRGBColorSpace, Texture, Vector3, type IUniform,
} from 'three'
import CityWorker from './city.worker?worker'
import type { CityRequest, CityResult } from './city.worker'
import type { Frame } from './frame'
import { lonLatToTile } from './geo'
import { SolidGrid } from './solids'
import { leafTexture, treeGeometry } from './trees'
import { buildingMaterial, treeMaterial } from '../render/materials'

const Z = 14

interface Entry {
  key: string; x: number; y: number
  state: 'queued' | 'loading' | 'ready' | 'failed'
  group: Group; res?: CityResult
  mask: Texture | null; roof: Texture | null
  solids: SolidGrid | null
  dist: number; retryAt: number
}

const bitmapTexture = (b: ImageBitmap, srgb: boolean) => {
  const t = new Texture(b as any)
  t.flipY = false
  if (srgb) t.colorSpace = SRGBColorSpace
  t.magFilter = LinearFilter
  t.minFilter = LinearMipmapLinearFilter
  t.anisotropy = 4
  t.needsUpdate = true
  return t
}

/** プレイヤーの周りの街を読み込み、離れたら捨てる */
export class City {
  readonly group = new Group()
  radius = 2 // 周囲何タイルまで作るか（1タイル約2km）
  maxTrees = 7000
  private tiles = new Map<string, Entry>()
  private workers: { w: Worker; job: Entry | null }[]
  private jobs = new Map<number, Entry>()
  private nextId = 1
  private lastVersion = -1
  private treeGeo = [treeGeometry(false), treeGeometry(true)]
  private treeMat = treeMaterial(leafTexture())

  constructor(private frame: Frame) {
    const n = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 2))
    this.workers = Array.from({ length: n }, () => {
      const slot: { w: Worker; job: Entry | null } = { w: new CityWorker(), job: null }
      slot.w.onmessage = (e: MessageEvent<CityResult & { error?: string }>) => {
        const t = this.jobs.get(e.data.id)
        this.jobs.delete(e.data.id)
        slot.job = null
        if (!t || !this.tiles.has(t.key)) return
        if (e.data.error) {
          t.state = 'failed'
          t.retryAt = performance.now() + 10000
        } else this.accept(t, e.data)
      }
      return slot
    })
  }

  get pending() {
    return [...this.tiles.values()].filter((t) => t.state === 'queued' || t.state === 'loading').length
  }

  update(lon: number, lat: number, agl: number) {
    const [fx, fy] = lonLatToTile(lon, lat, Z)
    const cx = Math.floor(fx)
    const cy = Math.floor(fy)
    const n = 2 ** Z
    if (agl < 7000 && Math.abs(lat) < 84) {
      for (let dy = -this.radius; dy <= this.radius; dy++) {
        for (let dx = -this.radius; dx <= this.radius; dx++) {
          const x = (cx + dx + n) % n
          const y = cy + dy
          const key = `${x}/${y}`
          if (this.tiles.has(key)) continue
          const e: Entry = {
            key, x, y, state: 'queued', group: new Group(), mask: null, roof: null, solids: null, dist: 0, retryAt: 0,
          }
          e.group.matrixAutoUpdate = false
          this.tiles.set(key, e)
          this.group.add(e.group)
        }
      }
    }
    for (const t of this.tiles.values()) {
      t.dist = Math.max(Math.abs(t.x + 0.5 - fx), Math.abs(t.y + 0.5 - fy))
      if (t.dist > this.radius + 1.6 || agl > 12000) this.dispose(t)
    }
    const queue = [...this.tiles.values()]
      .filter((t) => t.state === 'queued' || (t.state === 'failed' && performance.now() > t.retryAt))
      .sort((a, b) => a.dist - b.dist)
    for (const s of this.workers) {
      if (s.job || !queue.length) continue
      const t = queue.shift()!
      t.state = 'loading'
      s.job = t
      const id = this.nextId++
      this.jobs.set(id, t)
      const req: CityRequest = {
        id, x: t.x, y: t.y, roofZoom: t.dist < 1.2 ? 17 : 16, maxTrees: t.dist < 1.6 ? this.maxTrees : 0,
      }
      s.w.postMessage(req)
    }
    if (this.lastVersion !== this.frame.version) {
      this.lastVersion = this.frame.version
      for (const t of this.tiles.values()) this.place(t)
    }
  }

  private place(t: Entry) {
    if (!t.res) return
    t.group.matrix.makeTranslation(...t.res.center).premultiply(this.frame.ecefToWorld)
    t.group.matrixWorldNeedsUpdate = true
  }

  private accept(t: Entry, r: CityResult) {
    t.res = r
    t.state = 'ready'
    t.mask = bitmapTexture(r.mask, false)
    t.roof = r.roof && bitmapTexture(r.roof, true)
    t.solids = new SolidGrid(r.solids)
    if (r.index.length) {
      const g = new BufferGeometry()
      g.setAttribute('position', new BufferAttribute(r.position, 3))
      g.setAttribute('normal', new BufferAttribute(r.normal, 3))
      g.setAttribute('color', new BufferAttribute(r.color, 3))
      g.setAttribute('aFacade', new BufferAttribute(r.facade, 2))
      g.setAttribute('aInfo', new BufferAttribute(r.info, 4))
      g.setIndex(new BufferAttribute(r.index, 1))
      const u: IUniform<Texture | null> = { value: t.roof }
      const m = new Mesh(g, buildingMaterial(u))
      m.castShadow = m.receiveShadow = true
      t.group.add(m)
    }
    for (const kind of [0, 1]) this.addTrees(t, r, kind)
    // GPU へ送ったあとは不要な配列を手放す
    r.position = r.normal = r.color = r.facade = r.info = r.trees = r.solids = new Float32Array()
    this.place(t)
  }

  private addTrees(t: Entry, r: CityResult, kind: number) {
    const list: number[] = []
    for (let i = 0; i < r.trees.length; i += 6) if (r.trees[i + 5] === kind) list.push(i)
    if (!list.length) return
    const im = new InstancedMesh(this.treeGeo[kind], this.treeMat, list.length)
    const up = new Vector3(...r.up)
    const q0 = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), up)
    const q1 = new Quaternion()
    const m = new Matrix4()
    const c = new Color()
    list.forEach((o, i) => {
      const [x, y, z, s, a] = r.trees.subarray(o, o + 5)
      q1.setFromAxisAngle(up, a * 50).multiply(q0)
      im.setMatrixAt(i, m.compose(new Vector3(x, y, z), q1, new Vector3(s * (0.9 + a * 0.5), s, s * (0.9 + a * 0.5))))
      im.setColorAt(i, c.setRGB(0.75 + 0.5 * ((a * 7) % 1), 0.8 + 0.35 * ((a * 13) % 1), 0.75))
    })
    im.castShadow = im.receiveShadow = true
    im.computeBoundingSphere()
    t.group.add(im)
  }

  private dispose(t: Entry) {
    this.tiles.delete(t.key)
    this.group.remove(t.group)
    t.group.traverse((o) => {
      if (o instanceof InstancedMesh) o.dispose()
      else if (o instanceof Mesh) { o.geometry.dispose(); o.material.dispose() }
    })
    t.mask?.dispose()
    t.roof?.dispose()
  }

  mask(x: number, y: number): Texture | null {
    return this.tiles.get(`${x}/${y}`)?.mask ?? null
  }

  solidsAt(lon: number, lat: number) {
    const [x, y] = lonLatToTile(lon, lat, Z)
    const g = this.tiles.get(`${Math.floor(x)}/${Math.floor(y)}`)?.solids
    return g ? g.at((x % 1) * 4096, (y % 1) * 4096) : []
  }

  /** 足元の街が読み込み終わっているか */
  readyAt(lon: number, lat: number): boolean {
    const [x, y] = lonLatToTile(lon, lat, Z)
    return this.tiles.get(`${Math.floor(x)}/${Math.floor(y)}`)?.state === 'ready'
  }
}
