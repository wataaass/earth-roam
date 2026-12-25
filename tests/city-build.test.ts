import { describe, expect, it } from 'vitest'
import { KIND, addBuilding, cleanRing, emptyMesh, guessKind, pointInRings, type Building, type MeshOut } from '../src/world/city-build'

const ctx = {
  // X=東, Y=上, Z=南（タイル座標の y は南向き）
  place: (x: number, y: number, h: number): [number, number, number] => [x, h, y],
  up: [0, 1, 0] as [number, number, number],
  metersPerUnit: 1, extent: 4096,
  roofColor: (): [number, number, number] => [0.5, 0.5, 0.5],
}
const sq = (x0: number, y0: number, x1: number, y1: number) =>
  [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]
const make = (b: Partial<Building> & Pick<Building, 'rings'>) => {
  const m = emptyMesh()
  addBuilding(m, { height: 30, minHeight: 0, seed: 0.3, ...b }, 0, ctx)
  return m
}

/** 面の向き（頂点の並び）と法線が一致し、建物の外を向いているか */
function check(m: MeshOut, inside: (x: number, y: number, z: number) => boolean) {
  const P = (i: number) => m.position.slice(i * 3, i * 3 + 3)
  let faces = 0
  for (let i = 0; i < m.index.length; i += 3) {
    const [a, b, c] = [P(m.index[i]), P(m.index[i + 1]), P(m.index[i + 2])]
    const u = b.map((v, k) => v - a[k]), w = c.map((v, k) => v - a[k])
    const g = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
    const l = Math.hypot(...g)
    if (l < 1e-6) continue
    const n = m.normal.slice(m.index[i] * 3, m.index[i] * 3 + 3)
    expect((g[0] * n[0] + g[1] * n[1] + g[2] * n[2]) / l).toBeGreaterThan(0.99)
    const q = [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3 + (g[k] / l) * 0.05)
    expect(inside(q[0], q[1], q[2])).toBe(false)
    faces++
  }
  return faces
}

describe('建物の形', () => {
  for (const rev of [false, true]) {
    it(`四角いビルの面はすべて外を向く（輪の向き ${rev ? '逆' : '正'}）`, () => {
      const r = sq(0, 0, 11, 11)
      const m = make({ rings: [rev ? r.reverse() : r] })
      expect(check(m, (x, y, z) => x > 0 && x < 11 && z > 0 && z < 11 && y < 30)).toBeGreaterThanOrEqual(10)
    })
    it(`中庭の壁は中庭を向く（輪の向き ${rev ? '逆' : '正'}）`, () => {
      const o = sq(0, 0, 40, 40), h = sq(10, 10, 30, 30)
      const m = make({ rings: [rev ? o.reverse() : o, rev ? h.reverse() : h], height: 8 })
      check(m, (x, y, z) => y < 8 && y > -4 && pointInRings([sq(0, 0, 40, 40), sq(10, 10, 30, 30)], x, z))
    })
    it(`家は三角屋根になり、面は外を向く（輪の向き ${rev ? '逆' : '正'}）`, () => {
      const r = sq(0, 0, 12, 8)
      const m = make({ rings: [rev ? r.reverse() : r], height: 6 })
      expect(Math.max(...m.position.filter((_, i) => i % 3 === 1))).toBeCloseTo(6 + 8 * 0.28)
      check(m, (x, y, z) => x > 0 && x < 12 && z > 0 && z < 8 && y < 6 + (4 - Math.abs(z - 4)) * 0.56)
    })
  }
  it('屋上の箱も外を向く', () => {
    const m = make({ rings: [sq(0, 0, 60, 60)], height: 40 })
    expect(Math.max(...m.position.filter((_, i) => i % 3 === 1))).toBeGreaterThan(41)
    check(m, (x, y, z) => x > 0 && x < 60 && z > 0 && z < 60 && y < 40)
  })
  it('閉じた輪の重複点を除く', () => {
    expect(cleanRing([...sq(0, 0, 1, 1), { x: 0, y: 0 }])).toHaveLength(4)
  })
  it('高さと広さで種類を分ける', () => {
    expect(guessKind(6, 90, 0.9)).toBe(KIND.house)
    expect(guessKind(200, 2000, 0.9)).toBe(KIND.glass)
    expect(guessKind(20, 400, 0.1)).toBe(KIND.flat)
  })
})
