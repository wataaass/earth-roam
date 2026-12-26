import {
  BufferAttribute, BufferGeometry, Color, Group, InstancedMesh, LinearFilter, LinearMipmapLinearFilter, Matrix4, Mesh,
  Quaternion, SRGBColorSpace, Texture, Vector3, type IUniform,
} from 'three'
import CityWorker from './city.worker?worker'
import type { CityRequest, CityResult, RoofResult } from './city.worker'
import { unpackRoads, type RoadLine } from './roads'
import type { Frame } from './frame'
import { lonLatToTile } from './geo'
import { SolidGrid } from './solids'
import { leafTexture, treeGeometry } from './trees'
import { buildingMaterial, shared, treeMaterial } from '../render/materials'

const Z = 14

/** 約250m四方ぶんの木。近ければ細かい形、遠ければ簡単な形、もっと遠ければ描かない */
interface TreeChunk { near: InstancedMesh | null; far: InstancedMesh | null; center: Vector3; kind: number; data: number[][] }

interface Entry {
  key: string; x: number; y: number
  state: 'queued' | 'loading' | 'ready' | 'failed'
  group: Group; res?: CityResult
  mask: Texture | null; roof: IUniform<Texture | null>
  /** 屋上の写真を細かいものに替えたか */
  sharp: boolean
  solids: SolidGrid | null
  roads: RoadLine[]
  chunks: TreeChunk[]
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
  treeDensity = 1
  treeFar = 1200
  version = 0
  private tiles = new Map<string, Entry>()
  private workers: { w: Worker; jobs: number }[]
  private jobs = new Map<number, Entry>()
  private nextId = 1
  private lastVersion = -1
  private treeGeo = [[treeGeometry(false), treeGeometry(false, true)], [treeGeometry(true), treeGeometry(true, true)]]
  private cam = new Vector3()
  private treeMat = treeMaterial(leafTexture())

  constructor(private frame: Frame) {
    const n = Math.max(1, Math.min(3, (navigator.hardwareConcurrency || 4) - 2))
    this.workers = Array.from({ length: n }, () => {
      const slot = { w: new CityWorker(), jobs: 0 }
      slot.w.onmessage = (e: MessageEvent<CityResult & Partial<RoofResult> & { error?: string }>) => {
        const t = this.jobs.get(e.data.id)
        this.jobs.delete(e.data.id)
        slot.jobs--
        if (!t || !this.tiles.has(t.key)) return
        if (t.state === 'ready') { // 屋上の描き直し。失敗しても今の写真のままでよい
          if (!e.data.sharpRoof) return
          t.roof.value?.dispose()
          t.roof.value = bitmapTexture(e.data.sharpRoof, true)
          return
        }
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

  /** settled: 地形の読み込みが落ち着いていて、通信に余裕がある */
  update(lon: number, lat: number, agl: number, settled: boolean) {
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
            key, x, y, state: 'queued', group: new Group(), mask: null, roof: { value: null }, sharp: false, solids: null, roads: [], chunks: [], dist: 0, retryAt: 0,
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
    this.showTrees()
    const queue = [...this.tiles.values()]
      .filter((t) => t.state === 'queued' || (t.state === 'failed' && performance.now() > t.retryAt))
      .sort((a, b) => a.dist - b.dist)
    // 通信待ちの間に次の計算を進められるよう、1つのワーカーに2件まで渡す
    for (const s of [...this.workers, ...this.workers]) {
      if (s.jobs > 1) continue
      // 先に粗い写真で街をひととおり作り、手が空いたら近くの屋上だけ細かくする
      const t = queue.shift() ?? (settled && agl < 1500
        ? [...this.tiles.values()].find((e) => e.state === 'ready' && !e.sharp && e.dist < 1.2 && e.roof.value) : undefined)
      if (!t) continue
      const roofOnly = t.state === 'ready'
      if (roofOnly) t.sharp = true
      else t.state = 'loading'
      s.jobs++
      const id = this.nextId++
      this.jobs.set(id, t)
      const req: CityRequest = {
        id, x: t.x, y: t.y, roofZoom: roofOnly ? 17 : t.dist < 1.2 ? 16 : 15, treeDensity: this.treeDensity, roofOnly,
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
    t.roof.value = r.roof && bitmapTexture(r.roof, true)
    t.solids = new SolidGrid(r.solids)
    t.roads = unpackRoads(r.roads)
    this.version++
    if (r.index.length) {
      const g = new BufferGeometry()
      g.setAttribute('position', new BufferAttribute(r.position, 3))
      g.setAttribute('normal', new BufferAttribute(r.normal, 3))
      g.setAttribute('color', new BufferAttribute(r.color, 3))
      g.setAttribute('aFacade', new BufferAttribute(r.facade, 2))
      g.setAttribute('aInfo', new BufferAttribute(r.info, 4))
      g.setIndex(new BufferAttribute(r.index, 1))
      const m = new Mesh(g, buildingMaterial(t.roof))
      m.castShadow = m.receiveShadow = true
      t.group.add(m)
    }
    this.groupTrees(t, r)
    // GPU へ送ったあとは不要な配列を手放す
    r.position = r.normal = r.color = r.facade = r.info = r.trees = r.solids = r.roads = new Float32Array()
    this.place(t)
  }

  /** 木を区画ごとに分けておく。描画用の形は、近づいたときに初めて作る */
  private groupTrees(t: Entry, r: CityResult) {
    const chunks = new Map<string, TreeChunk>()
    for (let i = 0; i < r.trees.length; i += 7) {
      const kind = r.trees[i + 5]
      const key = `${kind}/${r.trees[i + 6]}`
      let c = chunks.get(key)
      if (!c) chunks.set(key, (c = { near: null, far: null, center: new Vector3(), kind, data: [] }))
      c.data.push([...r.trees.subarray(i, i + 5)])
    }
    t.chunks = [...chunks.values()]
    for (const c of t.chunks) {
      for (const [x, y, z] of c.data) c.center.add(new Vector3(x, y, z))
      c.center.divideScalar(c.data.length)
    }
  }

  private buildTrees(t: Entry, chunk: TreeChunk) {
    const up = new Vector3(...t.res!.up)
    const q0 = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), up)
    const q1 = new Quaternion()
    const m = new Matrix4()
    const c = new Color()
    const near = new InstancedMesh(this.treeGeo[chunk.kind][0], this.treeMat, chunk.data.length)
    chunk.data.forEach(([x, y, z, s, a], i) => {
      q1.setFromAxisAngle(up, a * 50).multiply(q0)
      near.setMatrixAt(i, m.compose(new Vector3(x, y, z), q1, new Vector3(s * (0.9 + a * 0.5), s, s * (0.9 + a * 0.5))))
      near.setColorAt(i, c.setRGB(0.75 + 0.5 * ((a * 7) % 1), 0.8 + 0.35 * ((a * 13) % 1), 0.75))
    })
    const far = new InstancedMesh(this.treeGeo[chunk.kind][1], this.treeMat, chunk.data.length)
    far.instanceMatrix = near.instanceMatrix // 位置と色は共有し、形だけ変える
    far.instanceColor = near.instanceColor
    near.castShadow = near.receiveShadow = far.receiveShadow = true
    near.computeBoundingSphere()
    far.boundingSphere = near.boundingSphere
    t.group.add(near, far)
    chunk.near = near
    chunk.far = far
    chunk.data = []
  }

  private dispose(t: Entry) {
    this.tiles.delete(t.key)
    this.group.remove(t.group)
    t.group.traverse((o) => {
      if (o instanceof InstancedMesh) o.dispose()
      else if (o instanceof Mesh) { o.geometry.dispose(); o.material.dispose() }
    })
    t.mask?.dispose()
    t.roof.value?.dispose()
  }

  /** カメラ位置（ワールド座標）を渡しておく */
  setCamera(p: Vector3) { this.cam.copy(p) }

  private showTrees() {
    shared.uTreeFar.value = this.treeFar
    const p = new Vector3()
    let budget = 6 // 1フレームで作る区画の数。まとめて作ると動きが引っかかる
    for (const t of this.tiles.values()) {
      for (const c of t.chunks) {
        const d = p.copy(c.center).applyMatrix4(t.group.matrix).distanceTo(this.cam)
        if (!c.near && d < this.treeFar + 200 && budget-- > 0) this.buildTrees(t, c)
        if (!c.near || !c.far) continue
        c.near.visible = d < 380
        c.far.visible = !c.near.visible && d < this.treeFar + 200
      }
    }
  }

  roads(x: number, y: number): RoadLine[] | null {
    const t = this.tiles.get(`${x}/${y}`)
    return t?.state === 'ready' ? t.roads : null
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
