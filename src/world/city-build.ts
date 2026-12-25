// 建物の形を作る計算。ワーカーから呼ばれるが、単体でもテストできるよう描画に依存させない。
import earcut from 'earcut'

export type Pt = { x: number; y: number }
export type Ring = Pt[]

export interface Building {
  rings: Ring[] // タイル座標（0〜extent）。先頭が外周
  height: number
  minHeight: number
  seed: number
}

export interface MeshOut {
  position: number[]; normal: number[]; color: number[]; facade: number[]; info: number[]; index: number[]
}
export const emptyMesh = (): MeshOut =>
  ({ position: [], normal: [], color: [], facade: [], info: [], index: [] })

export const KIND = { roof: 0, house: 1, flat: 2, office: 3, glass: 4 } as const

/** 高さと広さから建物の種類を推定する */
export function guessKind(height: number, area: number, seed: number): number {
  if (height <= 11 && area < 320) return KIND.house
  if (height > 90) return seed > 0.35 ? KIND.glass : KIND.office
  if (height > 45) return seed > 0.75 ? KIND.glass : seed > 0.35 ? KIND.office : KIND.flat
  return seed > 0.55 ? KIND.office : KIND.flat
}

export function ringArea(r: Ring): number {
  let a = 0
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j].x - r[i].x) * (r[j].y + r[i].y)
  return a / 2
}

/** 閉じた輪の重複する終点と、同じ位置の連続点を除く */
export function cleanRing(r: Ring): Ring {
  const out = r.filter((p, i) => i === 0 || p.x !== r[i - 1].x || p.y !== r[i - 1].y)
  while (out.length > 1 && out[0].x === out[out.length - 1].x && out[0].y === out[out.length - 1].y) out.pop()
  return out
}

export function pointInRings(rings: Ring[], x: number, y: number): boolean {
  let inside = false
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const a = r[i]
      const b = r[j]
      if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside
    }
  }
  return inside
}

/** 壁の色の候補（線形RGB）。白・灰・ベージュ・茶・煉瓦 */
const WALLS = [
  [0.33, 0.32, 0.3], [0.21, 0.21, 0.215], [0.4, 0.39, 0.37], [0.29, 0.24, 0.18],
  [0.15, 0.15, 0.16], [0.23, 0.15, 0.1], [0.19, 0.09, 0.055], [0.31, 0.275, 0.22],
]

export interface BuildContext {
  /** タイル座標と高さ → メッシュのローカル座標 */
  place(x: number, y: number, h: number): [number, number, number]
  up: [number, number, number]
  metersPerUnit: number
  extent: number
  roofColor(x: number, y: number): [number, number, number]
}

/** 1棟を追加する。ground は足元の標高 */
export function addBuilding(m: MeshOut, b: Building, ground: number, c: BuildContext) {
  const mpu = c.metersPerUnit
  const area = Math.abs(ringArea(b.rings[0])) * mpu * mpu
  const kind = guessKind(b.height, area, b.seed)
  const top = ground + b.height
  const base = b.minHeight > 0 ? ground + b.minHeight : ground - 4 // 斜面でも浮かないように埋める
  let cx = 0
  let cy = 0
  for (const p of b.rings[0]) { cx += p.x; cy += p.y }
  cx /= b.rings[0].length
  cy /= b.rings[0].length
  const rc = c.roofColor(cx, cy)
  const w = WALLS[Math.floor(b.seed * 977) % WALLS.length]
  const mix = 0.2
  const col = w.map((v, i) => v * (1 - mix) + rc[i] * mix)
  const info = [b.seed, 0, Math.min(1, b.height / 510), 0]

  const push = (p: number[], n: number[], color: number[], fa: number[], k: number) => {
    m.position.push(...p); m.normal.push(...n); m.color.push(...color); m.facade.push(...fa)
    m.info.push(info[0], k / 255, info[2], 0)
    return m.position.length / 3 - 1
  }

  for (const [ri, ring] of b.rings.entries()) {
    // 外周と中庭で、壁が必ず外を向く順にそろえる
    const cw = ringArea(ring) > 0
    const pts = cw !== (ri === 0) ? ring : [...ring].reverse()
    let u = 0
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i]
      const q = pts[(i + 1) % pts.length]
      const len = Math.hypot(q.x - p.x, q.y - p.y) * mpu
      if (len < 0.05) continue
      const a = c.place(p.x, p.y, base), d = c.place(q.x, q.y, base)
      const e = c.place(p.x, p.y, top), f = c.place(q.x, q.y, top)
      const ex = d[0] - a[0], ey = d[1] - a[1], ez = d[2] - a[2]
      const n = [ey * c.up[2] - ez * c.up[1], ez * c.up[0] - ex * c.up[2], ex * c.up[1] - ey * c.up[0]]
      const l = Math.hypot(n[0], n[1], n[2]) || 1
      const nn = [n[0] / l, n[1] / l, n[2] / l]
      const v0 = base - ground
      const i0 = push(a, nn, col, [u, v0], kind)
      push(d, nn, col, [u + len, v0], kind)
      push(e, nn, col, [u, b.height], kind)
      push(f, nn, col, [u + len, b.height], kind)
      m.index.push(i0, i0 + 1, i0 + 2, i0 + 2, i0 + 1, i0 + 3)
      u += len
    }
  }
  addRoof(m, b, top, area, kind, c, push, col, mpu)
}

function addRoof(
  m: MeshOut, b: Building, top: number, area: number, kind: number, c: BuildContext,
  push: (p: number[], n: number[], color: number[], fa: number[], k: number) => number, col: number[], mpu: number,
) {
  const uv = (p: Pt) => [p.x / c.extent, p.y / c.extent]
  const white = [1, 1, 1]
  const outer = b.rings[0]
  const tri = (p: Pt, hp: number, q: Pt, hq: number, r: Pt, hr: number, k: number) => {
    const A = c.place(p.x, p.y, hp), B = c.place(q.x, q.y, hq), C = c.place(r.x, r.y, hr)
    const ux = B[0] - A[0], uy = B[1] - A[1], uz = B[2] - A[2]
    const vx = C[0] - A[0], vy = C[1] - A[1], vz = C[2] - A[2]
    let n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    const l = Math.hypot(n[0], n[1], n[2]) || 1
    const flip = k === KIND.roof && n[0] * c.up[0] + n[1] * c.up[1] + n[2] * c.up[2] < 0
    n = n.map((v) => (flip ? -v : v) / l)
    const f = (pt: Pt, h: number, u: number) => (k === KIND.roof ? uv(pt) : [u, h - top + b.height])
    const color = k === KIND.roof ? white : col
    const i = push(A, n, color, f(p, hp, 0), k)
    push(B, n, color, f(q, hq, 1), k)
    push(C, n, color, f(r, hr, 2), k)
    if (flip) m.index.push(i, i + 2, i + 1)
    else m.index.push(i, i + 1, i + 2)
  }

  // 四角い家は切妻屋根にする
  if (kind === KIND.house && b.rings.length === 1 && outer.length === 4 && b.minHeight === 0 && area > 25) {
    const r = ringArea(outer) < 0 ? outer : [...outer].reverse()
    const len = (i: number) => Math.hypot(r[(i + 1) % 4].x - r[i].x, r[(i + 1) % 4].y - r[i].y) * mpu
    const s = len(0) >= len(1) ? 0 : 1 // 長辺の始点
    const p = [0, 1, 2, 3].map((i) => r[(i + s) % 4])
    const short = Math.min(len(0), len(1))
    if (short < 14) {
      const mid = (a: Pt, d: Pt) => ({ x: (a.x + d.x) / 2, y: (a.y + d.y) / 2 })
      const r1 = mid(p[1], p[2])
      const r0 = mid(p[3], p[0])
      const h = top + short * 0.28
      tri(p[0], top, p[1], top, r1, h, KIND.roof)
      tri(p[0], top, r1, h, r0, h, KIND.roof)
      tri(p[2], top, p[3], top, r0, h, KIND.roof)
      tri(p[2], top, r0, h, r1, h, KIND.roof)
      tri(p[1], top, p[2], top, r1, h, kind)
      tri(p[3], top, p[0], top, r0, h, kind)
      return
    }
  }

  const flat: number[] = []
  const holes: number[] = []
  const all: Pt[] = []
  for (const [i, ring] of b.rings.entries()) {
    if (i) holes.push(all.length)
    for (const p of ring) { flat.push(p.x, p.y); all.push(p) }
  }
  const idx = earcut(flat, holes)
  const start = m.position.length / 3
  for (const p of all) push(c.place(p.x, p.y, top), c.up, white, uv(p), KIND.roof)
  for (let i = 0; i < idx.length; i += 3) {
    const [i0, i1, i2] = [idx[i], idx[i + 1], idx[i + 2]]
    const a = all[i0], q = all[i1], r = all[i2]
    // タイル座標は y が南向き。上から見て反時計回りになるようにそろえる
    const cross = (q.x - a.x) * (r.y - a.y) - (q.y - a.y) * (r.x - a.x)
    if (cross < 0) m.index.push(start + i0, start + i1, start + i2)
    else m.index.push(start + i0, start + i2, start + i1)
  }

  // 大きめのビルの屋上に、空調機や階段室の箱を置く
  if (kind >= KIND.flat && area > 140 && b.height > 9) {
    const count = Math.min(5, 1 + Math.floor(area / 400))
    let s = b.seed
    const rnd = () => ((s = (s * 9301.7 + 0.4927) % 1), s)
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
    for (const p of outer) {
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y)
    }
    for (let i = 0; i < count; i++) {
      const w = (1.5 + rnd() * 3) / mpu
      const d = (1.5 + rnd() * 2.5) / mpu
      const x = x0 + rnd() * (x1 - x0)
      const y = y0 + rnd() * (y1 - y0)
      const box = [{ x: x - w, y: y - d }, { x: x + w, y: y - d }, { x: x + w, y: y + d }, { x: x - w, y: y + d }]
      if (!box.every((p) => pointInRings(b.rings, p.x, p.y))) continue
      const h = 1.2 + rnd() * 2.2
      for (let e = 0; e < 4; e++) {
        const p = box[e], q = box[(e + 1) % 4]
        const A = c.place(p.x, p.y, top), B = c.place(q.x, q.y, top)
        const C = c.place(p.x, p.y, top + h), D = c.place(q.x, q.y, top + h)
        const dx = B[0] - A[0], dy = B[1] - A[1], dz = B[2] - A[2]
        const n = [c.up[1] * dz - c.up[2] * dy, c.up[2] * dx - c.up[0] * dz, c.up[0] * dy - c.up[1] * dx]
        const l = Math.hypot(n[0], n[1], n[2]) || 1
        const nn = n.map((v) => v / l)
        const g = [0.45, 0.45, 0.44]
        const i0 = push(A, nn, g, uv(p), KIND.roof)
        push(B, nn, g, uv(q), KIND.roof); push(C, nn, g, uv(p), KIND.roof); push(D, nn, g, uv(q), KIND.roof)
        m.index.push(i0, i0 + 2, i0 + 1, i0 + 1, i0 + 2, i0 + 3)
      }
      const s0 = m.position.length / 3
      for (const p of box) push(c.place(p.x, p.y, top + h), c.up, [0.6, 0.6, 0.6], uv(p), KIND.roof)
      m.index.push(s0, s0 + 2, s0 + 1, s0, s0 + 3, s0 + 2)
    }
  }
}
