// 道路の中心線から、足元だけ高精細な路面の絵（白線・横断歩道・歩道）を描く。
// 描いた絵は地形のマテリアルが重ねるので、坂でも浮いたり埋まったりしない。
import type { Pt } from './city-build'

export interface RoadLine { kind: number; oneway: boolean; urban: boolean; pts: Pt[] }

/** 種類ごとの車道の幅（m）。番号は kind */
export const ROAD_CLASSES = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'busway', 'minor', 'service', 'track', 'path']
export const ROAD_WIDTHS = [14, 13, 12, 10, 8, 6, 5.5, 3.6, 2.6, 2]

export interface Junction { x: number; y: number; width: number; arms: { dx: number; dy: number; width: number }[] }

/** 3方向以上が集まる点を交差点とみなす。座標が一致する頂点だけを見る */
export function findJunctions(lines: RoadLine[]): Junction[] {
  const map = new Map<string, Junction>()
  for (const l of lines) {
    if (l.kind > 6) continue // 細い道や歩道は数えない
    const w = ROAD_WIDTHS[l.kind]
    l.pts.forEach((p, i) => {
      const k = `${p.x},${p.y}`
      const j = map.get(k) ?? { x: p.x, y: p.y, width: 0, arms: [] }
      j.width = Math.max(j.width, w)
      for (const q of [l.pts[i - 1], l.pts[i + 1]]) {
        if (!q) continue
        const d = Math.hypot(q.x - p.x, q.y - p.y)
        if (d > 0) j.arms.push({ dx: (q.x - p.x) / d, dy: (q.y - p.y) / d, width: w })
      }
      map.set(k, j)
    })
  }
  return [...map.values()].filter((j) => j.arms.length >= 3)
}

/** 数値の列に詰める（ワーカーとの受け渡し用） */
export function packRoads(lines: RoadLine[]): Float32Array {
  const out: number[] = []
  for (const l of lines) out.push(l.kind, (l.oneway ? 1 : 0) + (l.urban ? 2 : 0), l.pts.length, ...l.pts.flatMap((p) => [p.x, p.y]))
  return new Float32Array(out)
}

export function unpackRoads(d: Float32Array): RoadLine[] {
  const out: RoadLine[] = []
  for (let i = 0; i < d.length;) {
    const n = d[i + 2]
    const pts: Pt[] = []
    for (let k = 0; k < n; k++) pts.push({ x: d[i + 3 + k * 2], y: d[i + 4 + k * 2] })
    out.push({ kind: d[i], oneway: (d[i + 1] & 1) > 0, urban: (d[i + 1] & 2) > 0, pts })
    i += 3 + n * 2
  }
  return out
}

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D

/**
 * 路面を描く。ppm=1m あたりの画素数、toPx=タイル座標から画素への変換。
 * 透明な所は航空写真がそのまま見える
 */
export function paintRoads(cx: Ctx, size: number, ppm: number, sets: { lines: RoadLine[]; toPx(p: Pt): [number, number] }[]) {
  cx.clearRect(0, 0, size, size)
  cx.lineJoin = 'round'
  const visible = sets.flatMap(({ lines, toPx }) => lines.flatMap((l) => {
    const px = l.pts.map(toPx)
    const m = 20 * ppm
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
    for (const [x, y] of px) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y) }
    return x1 < -m || y1 < -m || x0 > size + m || y0 > size + m ? [] : [{ l, px }]
  }))
  const stroke = (px: [number, number][], width: number, style: string, dash: number[] = [], cap: CanvasLineCap = 'round') => {
    cx.strokeStyle = style
    cx.lineWidth = Math.max(1, width * ppm)
    cx.lineCap = cap
    cx.setLineDash(dash.map((d) => d * ppm))
    cx.beginPath()
    px.forEach(([x, y], i) => (i ? cx.lineTo(x, y) : cx.moveTo(x, y)))
    cx.stroke()
  }
  const cars = visible.filter(({ l }) => l.kind <= 7)
  // 歩道 → 縁石 → 車道 → 線 の順に重ねる
  for (const { l, px } of cars) if (l.urban && l.kind > 0 && l.kind <= 6) stroke(px, ROAD_WIDTHS[l.kind] + 5, '#8f8b84')
  for (const { l, px } of cars) if (l.urban && l.kind > 0 && l.kind <= 6) stroke(px, ROAD_WIDTHS[l.kind] + 0.7, '#aaa69e')
  for (const { l, px } of visible) if (l.kind > 7) stroke(px, ROAD_WIDTHS[l.kind], l.urban ? 'rgba(140,135,126,.7)' : 'rgba(128,112,88,.55)')
  for (const { l, px } of cars) stroke(px, ROAD_WIDTHS[l.kind], l.kind === 7 ? '#625f5b' : '#514f4e')
  const white = 'rgba(225,223,214,.85)'
  for (const { l, px } of cars) {
    const w = ROAD_WIDTHS[l.kind]
    if (l.kind > 5) continue
    // 外側線は、少し太い白を引いてから内側を車道の色で塗り直す
    stroke(px, w - 0.9, white, [], 'butt')
    stroke(px, w - 1.3, '#514f4e', [], 'butt')
  }
  for (const { l, px } of cars) {
    const w = ROAD_WIDTHS[l.kind]
    if (l.kind > 5) continue
    if (l.oneway || w < 9) stroke(px, 0.2, white, l.kind < 2 ? [8, 12] : [5, 5], 'butt')
    else stroke(px, 0.25, white, [], 'butt')
  }
  cx.setLineDash([])
  for (const { lines, toPx } of sets) {
    for (const j of findJunctions(lines)) {
      const [x, y] = toPx(j)
      if (x < -40 * ppm || y < -40 * ppm || x > size + 40 * ppm || y > size + 40 * ppm) continue
      const r = j.width * 0.62
      cx.fillStyle = '#514f4e'
      cx.beginPath()
      cx.arc(x, y, r * ppm, 0, 7)
      cx.fill()
      if (j.width < 8 || !lines.some((l) => l.urban)) continue
      for (const a of j.arms) {
        if (a.width < 5) continue
        // 縞は進む向きに長く、道幅の方向に並べる
        const stripes = Math.floor(a.width / 0.9)
        cx.fillStyle = '#514f4e'
        const quad = (c: number, half: number, from: number, to: number) => {
          cx.beginPath()
          for (const [s, t] of [[from, -half], [to, -half], [to, half], [from, half]]) {
            cx.lineTo(x + (a.dx * s - a.dy * (c + t)) * ppm, y + (a.dy * s + a.dx * (c + t)) * ppm)
          }
          cx.fill()
        }
        quad(0, a.width / 2 - 0.1, r - 1, r + 7)
        cx.fillStyle = white
        for (let i = 0; i < stripes; i++) quad((i + 0.5) * 0.9 - a.width / 2, 0.22, r + 0.8, r + 4)
        quad(0, a.width / 2 - 0.5, r + 5.6, r + 6)
      }
    }
  }
}
