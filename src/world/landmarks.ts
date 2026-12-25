// 建物データでは箱になってしまう象徴的な建造物を、寸法から組み立てる。
import { BufferAttribute, BufferGeometry, Group, Matrix4, Mesh, MeshStandardMaterial, Vector3 } from 'three'
import { DEG, distance, enu, toECEF, type Vec3 } from './geo'
import type { Frame } from './frame'

type V = [number, number, number] // 東, 上, 北（m）
type RGB = [number, number, number]

/** 線材（太さのある棒）と面を1つのメッシュに集める */
export class Builder {
  readonly pos: number[] = []
  readonly nor: number[] = []
  readonly col: number[] = []
  /** 影だけを落とす簡単な形。細かい段差が自分に落とす影の縞を防ぐ */
  shade: Builder | null = null

  quad(a: V, b: V, c: V, d: V, color: RGB) {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], w = [d[0] - a[0], d[1] - a[1], d[2] - a[2]]
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
    const l = Math.hypot(...n) || 1
    for (const p of [a, c, b, a, d, c]) { // 南北の反転で裏返るぶん、逆順に並べる
      this.pos.push(p[0], p[1], -p[2]) // 右手系（Z=南）へ
      this.nor.push(n[0] / l, n[1] / l, -n[2] / l)
      this.col.push(...color)
    }
  }

  /** 角柱。t と t2 は太さで、縦の柱なら t=南北・t2=東西、横の梁なら t=水平・t2=上下 */
  beam(a: V, b: V, t: number, color: RGB, t2 = t) {
    const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]]
    const l = Math.hypot(...d) || 1
    const f = d.map((v) => v / l)
    const ref = Math.abs(f[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]
    let s = [f[1] * ref[2] - f[2] * ref[1], f[2] * ref[0] - f[0] * ref[2], f[0] * ref[1] - f[1] * ref[0]]
    const sl = Math.hypot(...s)
    s = s.map((v) => v / sl)
    const u = [s[1] * f[2] - s[2] * f[1], s[2] * f[0] - s[0] * f[2], s[0] * f[1] - s[1] * f[0]]
    const at = (p: V, i: number, j: number): V =>
      [0, 1, 2].map((k) => p[k] + (s[k] * i * t + u[k] * j * t2) / 2) as V
    const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
    for (let k = 0; k < 4; k++) {
      const [i, j] = c[k], [m, n] = c[(k + 1) % 4]
      this.quad(at(a, i, j), at(b, i, j), at(b, m, n), at(a, m, n), color)
    }
    this.quad(at(a, -1, -1), at(a, 1, -1), at(a, 1, 1), at(a, -1, 1), color)
    this.quad(at(b, -1, -1), at(b, -1, 1), at(b, 1, 1), at(b, 1, -1), color)
  }

  /** 中心軸のまわりの四角い段。r0/r1 は下端と上端の半分の幅 */
  block(y0: number, y1: number, r0: number, r1: number, color: RGB, rz0 = r0, rz1 = r1) {
    const p = (y: number, r: number, z: number, k: number): V => [[-r, y, -z], [r, y, -z], [r, y, z], [-r, y, z]][k] as V
    for (let k = 0; k < 4; k++) {
      const m = (k + 1) % 4
      this.quad(p(y0, r0, rz0, k), p(y1, r1, rz1, k), p(y1, r1, rz1, m), p(y0, r0, rz0, m), color)
    }
    this.quad(p(y1, r1, rz1, 0), p(y1, r1, rz1, 3), p(y1, r1, rz1, 2), p(y1, r1, rz1, 1), color)
    this.quad(p(y0, r0, rz0, 0), p(y0, r0, rz0, 1), p(y0, r0, rz0, 2), p(y0, r0, rz0, 3), color)
  }

  mesh(): Mesh {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3))
    g.setAttribute('normal', new BufferAttribute(new Float32Array(this.nor), 3))
    g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3))
    const m = new Mesh(g, new MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: 2 }))
    m.castShadow = m.receiveShadow = true
    if (this.shade) {
      const s = this.shade.mesh()
      Object.assign(s.material, { colorWrite: false, depthWrite: false })
      m.castShadow = s.receiveShadow = false
      m.add(s)
    }
    return m
  }
}

/** 4本足の鉄塔。profile は [高さ, 中心から足までの距離, 足の太さ] */
function lattice(b: Builder, profile: [number, number, number][], color: (y: number) => RGB) {
  const at = (y: number): [number, number] => {
    const i = Math.max(1, profile.findIndex((p) => p[0] >= y))
    const [a, c] = [profile[i - 1], profile[i]]
    const t = (y - a[0]) / (c[0] - a[0])
    return [a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t]
  }
  const top = profile[profile.length - 1][0]
  const K = [[-1, -1], [1, -1], [1, 1], [-1, 1]]
  for (let y = profile[0][0]; y < top - 0.5;) {
    const [r, t] = at(y)
    const y2 = Math.min(top, y + Math.max(3.5, r * 0.55))
    const [r2] = at(y2)
    const c = color((y + y2) / 2)
    for (let k = 0; k < 4; k++) {
      const [i, j] = K[k], [m, n] = K[(k + 1) % 4]
      const p: V = [i * r, y, j * r], q: V = [m * r, y, n * r], p2: V = [i * r2, y2, j * r2], q2: V = [m * r2, y2, n * r2]
      b.beam(p, p2, t, c)
      // 足元のアーチの所は、筋交いを入れずに開けておく
      if (y > profile[1][0] * 0.55) {
        b.beam(p, q2, t * 0.28, c)
        b.beam(q, p2, t * 0.28, c)
        b.beam(p2, q2, t * 0.35, c)
      } else {
        const inner = (v: V, w: V, f: number): V => [v[0] + (w[0] - v[0]) * f, v[1] + (w[1] - v[1]) * f, v[2] + (w[2] - v[2]) * f]
        b.beam(p, inner(p2, q2, 0.16), t * 0.3, c)
        b.beam(q, inner(q2, p2, 0.16), t * 0.3, c)
      }
    }
    y = y2
  }
}

const ORANGE: RGB = [0.62, 0.085, 0.02], WHITE: RGB = [0.6, 0.6, 0.58]

function tokyoTower(b: Builder) {
  // 上から等間隔に塗り分ける
  const paint = (y: number): RGB => (y < 150 ? ORANGE : Math.floor((y - 150) / 26) % 2 ? ORANGE : WHITE)
  lattice(b, [[0, 40, 4.5], [40, 26, 3.6], [90, 16, 2.8], [150, 9.5, 2], [225, 4.6, 1.3], [255, 3, 0.9]], paint)
  b.block(145, 153, 13, 14, WHITE)
  b.block(153, 154.5, 14.5, 14, [0.35, 0.36, 0.38])
  b.block(223, 229, 6.5, 7, WHITE)
  b.block(255, 295, 1.6, 1.2, WHITE)
  b.block(295, 318, 1.1, 0.8, ORANGE)
  b.block(318, 333, 0.5, 0.2, WHITE)
}

function eiffel(b: Builder) {
  const c: RGB = [0.19, 0.125, 0.08]
  lattice(b, [[0, 56, 13], [57, 33, 8], [115, 17, 5], [196, 8, 3], [276, 4.4, 2]], () => c)
  b.block(55, 61, 37, 38, c)
  b.block(113, 118, 21, 22, c)
  b.block(274, 282, 7, 7.5, c)
  b.block(282, 300, 3.4, 2, c)
  b.block(300, 330, 0.9, 0.3, c)
  // 足元の4つのアーチ
  for (let side = 0; side < 4; side++) {
    let prev: V | null = null
    for (let i = 0; i <= 14; i++) {
      const a = (i / 14) * Math.PI
      const x = -Math.cos(a) * 37, y = 4 + Math.sin(a) * 38
      const z = 52 - (y / 57) * 20
      const p: V = [[x, y, z], [z, y, -x], [-x, y, -z], [-z, y, x]][side] as V
      if (prev) b.beam(prev, p, 2.4, c)
      prev = p
    }
  }
}

function pyramids(b: Builder) {
  const sand: RGB = [0.42, 0.33, 0.215]
  const shade = (b.shade = new Builder())
  const one = (half: number, h: number, x: number, y: number, z: number) => {
    const steps = Math.round(h / 2.3)
    const s = new Builder(), o = new Builder()
    o.block(-12, h - 9, half - 6, 1, sand)
    for (let i = 0; i < steps; i++) {
      const r = half * (1 - i / steps), k = 0.88 + 0.12 * ((i * 37) % 10) / 10
      s.block((h * i) / steps - (i ? 0 : 12), (h * (i + 1)) / steps, r, r - (half / steps) * 0.25, sand.map((v) => v * k) as RGB)
    }
    for (const [from, to] of [[s, b], [o, shade]]) {
      for (let i = 0; i < from.pos.length; i += 3) to.pos.push(from.pos[i] + x, from.pos[i + 1] + y, from.pos[i + 2] - z)
      to.nor.push(...from.nor)
      to.col.push(...from.col)
    }
  }
  one(115, 138.5, 0, 0, 0)
  one(107.5, 136.4, -328, 8, -343)
  one(51.5, 61, -569, 4, -741)
  // 王妃たちの小さなピラミッド
  for (const z of [-32, -91, -151]) one(23, 29, 188, -2, z)
  for (const x of [-572, -619, -664]) one(17, 21, x, 4, -843)
}

function torii(b: Builder) {
  const red: RGB = [0.55, 0.09, 0.03], roof: RGB = [0.13, 0.1, 0.08]
  for (const x of [-5.5, 5.5]) {
    b.beam([x * 1.06, -3, 0], [x, 13.2, 0], 1.7, red)
    for (const z of [-4.2, 4.2]) b.beam([x * 1.06, -3, z], [x * 1.03, 6.6, z * 0.93], 0.8, red)
    for (const y of [2.6, 5.4]) b.beam([x * 1.04, y, -5], [x * 1.04, y, 5], 0.45, red, 0.8)
  }
  b.beam([-8.2, 10.4, 0], [8.2, 10.4, 0], 0.7, red, 1.3)
  b.beam([0, 10.4, 0], [0, 13, 0], 0.4, red, 1.6)
  // 反りのある笠木
  for (let i = -6; i < 6; i++) {
    const y = (v: number) => 13.6 + (Math.abs(v) / 6) ** 2.4 * 1.5
    b.beam([i * 2, y(i), 0], [(i + 1) * 2, y(i + 1), 0], 1.4, red, 1.2)
    b.beam([i * 2.05, y(i) + 1.1, 0], [(i + 1) * 2.05, y(i + 1) + 1.1, 0], 2.6, roof, 0.7)
  }
}

function goldenGate(b: Builder) {
  const c: RGB = [0.46, 0.075, 0.03]
  const deck = 67, top = 227, half = 640, side = 343, w = 13.7
  // 北向きに組み、設置時に向きを合わせる
  for (const s of [-1, 1]) {
    for (const x of [-w, w]) {
      b.beam([x, -10, s * half], [x, 120, s * half], 16, c, 10)
      b.beam([x, 120, s * half], [x, top, s * half], 11, c, 7.5)
    }
    for (const y of [30, 60, 104, 142, 178, 214]) b.beam([-w, y, s * half], [w, y, s * half], 8, c, y < 64 ? 5 : 11)
  }
  for (const s of [-1, 1]) b.beam([0, -12, s * half], [0, 11, s * half], 24, [0.36, 0.35, 0.33], 46)
  // 岸までの高架と橋脚
  const south = -half - side - 420, north = half + side + 170
  b.beam([0, deck, south], [0, deck, north], 27, [0.12, 0.12, 0.12], 1.2)
  for (let z = south; z <= north; z += 60) {
    if (Math.abs(z) < half + side - 10) continue
    for (const x of [-10, 10]) b.beam([x, -10, z], [x, deck - 7, z], 4, [0.33, 0.32, 0.3])
  }
  for (const x of [-w, w]) {
    b.beam([x, deck - 4, south], [x, deck - 4, north], 1.4, c, 7.6)
    b.beam([x, deck + 1.4, south], [x, deck + 1.4, north], 0.3, c, 1.2)
    const cable = (z: number) => {
      const a = Math.abs(z)
      if (a <= half) return deck + 4 + (top - deck - 4) * (z / half) ** 2
      return top + (deck + 3 - top) * ((a - half) / side)
    }
    for (let z = -half - side; z < half + side; z += 15.24) {
      const z2 = Math.min(half + side, z + 15.24)
      b.beam([x, cable(z), z], [x, cable(z2), z2], 1, c)
      if (cable(z) > deck + 4) b.beam([x, deck, z], [x, cable(z), z], 0.55, c)
    }
  }
}

/** 姫路城の大天守。石垣の上に、上ほど小さくなる白壁と瓦屋根を重ねる */
function himeji(b: Builder) {
  const wall: RGB = [0.62, 0.61, 0.58], tile: RGB = [0.24, 0.25, 0.26], stone: RGB = [0.24, 0.22, 0.19], dark: RGB = [0.05, 0.045, 0.04]
  b.block(-6, 14, 17, 13.5, stone, 14, 10.8)
  const tiers = [[14, 6.5, 13, 10.4], [20.5, 5.5, 11.8, 9.2], [26, 5, 10, 7.6], [31, 5, 8, 6], [36, 5.5, 6, 4.4]]
  tiers.forEach(([y, h, x, z], i) => {
    b.block(y, y + h, x, x, wall, z, z)
    for (let k = -Math.floor(x / 2.4); k <= Math.floor(x / 2.4); k++) {
      for (const s of [-1, 1]) b.beam([k * 2.2, y + h * 0.35, s * (z + 0.05)], [k * 2.2, y + h * 0.68, s * (z + 0.05)], 0.12, dark, 0.9)
    }
    const last = i === tiers.length - 1
    const nx = last ? 5.2 : tiers[i + 1][2], nz = last ? 0.2 : tiers[i + 1][3]
    b.block(y + h - 0.5, y + h, x + 2.2, x + 2.3, wall, z + 2.2, z + 2.3)
    b.block(y + h, y + h + (last ? 4.4 : 2.1), x + 2.4, nx, tile, z + 2.4, nz)
    if (i === 1 || i === 3) { // 破風
      for (const s of [-1, 1]) {
        const zf = s * (z + 1.6), g = x * 0.5
        b.quad([-g, y + h + 0.4, zf], [0, y + h + 4, zf], [0, y + h + 4, zf], [g, y + h + 0.4, zf], wall)
        b.beam([-g - 0.8, y + h + 0.3, zf], [0, y + h + 4.4, zf], 1.6, tile, 0.6)
        b.beam([g + 0.8, y + h + 0.3, zf], [0, y + h + 4.4, zf], 1.6, tile, 0.6)
      }
    }
  })
}

/** モン・サン・ミシェルの修道院。岩山の頂上に載る聖堂と尖塔（高さは海面から） */
function montSaintMichel(b: Builder) {
  const stone: RGB = [0.33, 0.29, 0.24], slate: RGB = [0.13, 0.14, 0.16]
  b.block(30, 72, 48, 42, stone, 34, 28)
  b.block(56, 84, 34, 33, [0.36, 0.32, 0.27], 17, 16.5)
  for (let i = -5; i <= 5; i++) for (const s of [-1, 1]) b.beam([i * 7, 30, s * 33], [i * 6.6, 74, s * 28.5], 2, stone, 2.6)
  // 身廊と屋根、交差部の塔、尖塔
  b.block(80, 97, 33, 33, stone, 8, 8)
  b.block(97, 106, 33.6, 33, slate, 8.8, 0.2)
  b.block(80, 95, 8, 8, stone, 20, 20)
  b.block(95, 104, 8.8, 0.2, slate, 20.6, 20)
  b.block(95, 121, 6.2, 6, stone)
  for (const x of [-5.4, 5.4]) for (const z of [-5.4, 5.4]) b.beam([x, 119, z], [x, 129, z], 1, slate)
  b.block(121, 153, 5.6, 0.25, slate)
  b.beam([0, 153, 0], [0, 157, 0], 0.5, [0.7, 0.5, 0.12])
}

interface Landmark {
  id: string; lon: number; lat: number
  /** 北から時計回りの向き */
  heading: number
  /** 海の上などで、地面の高さを使わず固定する */
  base?: number
  build(b: Builder): void
}

export const LANDMARKS: Landmark[] = [
  { id: 'tokyo-tower', lon: 139.74543, lat: 35.65858, heading: 0, build: tokyoTower },
  { id: 'eiffel', lon: 2.29448, lat: 48.85837, heading: 45, build: eiffel },
  {
    id: 'giza', lon: 31.1342, lat: 29.9792, heading: 0, build: pyramids, base: 60,
  },
  { id: 'torii', lon: 132.31815, lat: 34.29735, heading: 315, build: torii, base: 0 },
  { id: 'golden-gate', lon: -122.47855, lat: 37.81976, heading: 354.9, build: goldenGate, base: 0 },
  { id: 'mont-st-michel', lon: -1.5115, lat: 48.6361, heading: 0, build: montSaintMichel, base: 0 },
  { id: 'himeji', lon: 134.69388, lat: 34.83945, heading: 0, build: himeji },
]


/** 登れる面の標高（無ければ -Infinity）。ピラミッドだけは斜面を歩けるようにする */
export function landmarkHeight(lon: number, lat: number): number {
  let top = -Infinity
  for (const [plon, plat, half, h] of [[31.1342, 29.9792, 115, 138.5], [31.1308, 29.9761, 107.5, 144.4], [31.1283, 29.9725, 51.5, 65]]) {
    if (Math.abs(lat - plat) > 0.002) continue
    const d = Math.max(Math.abs(lon - plon) * 111320 * Math.cos(plat * DEG), Math.abs(lat - plat) * 110860)
    if (d < half) top = Math.max(top, 60 + h * (1 - d / half))
  }
  return top
}

export class Landmarks {
  readonly group = new Group()
  private made = new Map<string, { mesh: Mesh; base: number }>()

  constructor(private frame: Frame, private ground: (lon: number, lat: number) => number | null) {}

  update(lon: number, lat: number) {
    for (const l of LANDMARKS) {
      const d = distance(lon, lat, l.lon, l.lat)
      let m = this.made.get(l.id)
      if (d > 40000) {
        if (m) {
          m.mesh.traverse((o) => { const x = o as Mesh; x.geometry.dispose(); (x.material as MeshStandardMaterial).dispose() })
          this.group.remove(m.mesh)
          this.made.delete(l.id)
        }
        continue
      }
      const g = l.base ?? this.ground(l.lon, l.lat)
      if (g === null) continue
      if (!m) {
        const b = new Builder()
        l.build(b)
        m = { mesh: b.mesh(), base: g }
        m.mesh.matrixAutoUpdate = false
        this.group.add(m.mesh)
        this.made.set(l.id, m)
      }
      m.base = g
      const { e, n, u } = enu(l.lon, l.lat)
      const c = Math.cos(l.heading * DEG), s = Math.sin(l.heading * DEG)
      // 模型の北を heading の向きに合わせる
      const north = n.map((v, i) => v * c + e[i] * s) as Vec3
      const east = e.map((v, i) => v * c - n[i] * s) as Vec3
      m.mesh.matrix
        .makeBasis(new Vector3(...east), new Vector3(...u), new Vector3(...north).negate())
        .premultiply(new Matrix4().makeTranslation(...toECEF(l.lon, l.lat, m.base)))
        .premultiply(this.frame.ecefToWorld)
      m.mesh.matrixWorldNeedsUpdate = true
    }
  }
}
