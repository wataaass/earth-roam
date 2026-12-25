import { pointInRings, type Ring } from './city-build'

interface Solid { top: number; bottom: number; ring: Ring }
const CELLS = 64
const CELL = 4096 / CELLS

/** z14 タイル1枚ぶんの建物の当たり判定 */
export class SolidGrid {
  private cells = new Map<number, Solid[]>()

  constructor(data: Float32Array) {
    for (let i = 0; i < data.length;) {
      const n = data[i + 2]
      const s: Solid = { top: data[i], bottom: data[i + 1], ring: [] }
      let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity]
      for (let k = 0; k < n; k++) {
        const x = data[i + 3 + k * 2], y = data[i + 4 + k * 2]
        s.ring.push({ x, y })
        x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y)
      }
      for (let cy = Math.floor(y0 / CELL); cy <= Math.floor(y1 / CELL); cy++) {
        for (let cx = Math.floor(x0 / CELL); cx <= Math.floor(x1 / CELL); cx++) {
          const key = cy * 1000 + cx
          const c = this.cells.get(key)
          if (c) c.push(s)
          else this.cells.set(key, [s])
        }
      }
      i += 3 + n * 2
    }
  }

  /** その地点に建っている建物（上下の標高）を返す */
  at(x: number, y: number): { top: number; bottom: number }[] {
    const c = this.cells.get(Math.floor(y / CELL) * 1000 + Math.floor(x / CELL))
    return c ? c.filter((s) => pointInRings([s.ring], x, y)) : []
  }
}
