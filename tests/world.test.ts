import { describe, expect, it } from 'vitest'
import { Pacer } from '../src/game/pacer'
import { flattenBumps } from '../src/world/heights'
import { hiddenByLandmark } from '../src/world/hidden'
import { Builder, LANDMARKS, landmarkHeight } from '../src/world/landmarks'
import { findJunctions, packRoads, unpackRoads, type RoadLine } from '../src/world/roads'
import { lonLatToTile } from '../src/world/geo'

const road = (pts: number[][], kind = 4): RoadLine =>
  ({ kind, oneway: kind % 2 > 0, urban: kind > 3, pts: pts.map(([x, y]) => ({ x, y })) })

describe('道路', () => {
  it('詰めて戻しても変わらない', () => {
    const lines = [road([[0, 0], [10, 5], [20, -64]]), road([[3, 3], [4, 4]], 1)]
    expect(unpackRoads(packRoads(lines))).toEqual(lines)
    expect(unpackRoads(packRoads([]))).toEqual([])
  })
  it('十字路は交差点、折れ曲がりや端は交差点ではない', () => {
    const cross = [road([[0, 5], [5, 5], [10, 5]]), road([[5, 0], [5, 5], [5, 10]])]
    expect(findJunctions(cross)).toHaveLength(1)
    expect(findJunctions(cross)[0]).toMatchObject({ x: 5, y: 5 })
    expect(findJunctions([road([[0, 0], [5, 5]]), road([[5, 5], [9, 0]])])).toHaveLength(0)
  })
  it('歩道は交差点に数えない', () => {
    expect(findJunctions([road([[0, 5], [5, 5], [10, 5]]), road([[5, 0], [5, 5]], 9)])).toHaveLength(0)
  })
})

describe('名所の模型', () => {
  it('どれも形があり、壊れた数値を含まない', () => {
    for (const l of LANDMARKS) {
      const b = new Builder()
      l.build(b)
      expect(b.pos.length, l.id).toBeGreaterThan(300)
      expect([...b.pos, ...b.nor, ...b.col].every(Number.isFinite), l.id).toBe(true)
    }
  })
  it('面の向きは外向き（上の面は上を向く）', () => {
    const b = new Builder()
    b.block(0, 10, 5, 5, [1, 1, 1])
    for (let i = 0; i < b.pos.length; i += 9) {
      const c = [0, 1, 2].map((k) => (b.pos[i + k] + b.pos[i + 3 + k] + b.pos[i + 6 + k]) / 3 - (k === 1 ? 5 : 0))
      expect(c[0] * b.nor[i] + c[1] * b.nor[i + 1] + c[2] * b.nor[i + 2]).toBeGreaterThan(0)
    }
  })
  it('描画の表裏と面の向きが一致する', () => {
    const b = new Builder()
    b.beam([0, 0, 0], [3, 8, 2], 1, [1, 1, 1])
    for (let i = 0; i < b.pos.length; i += 9) {
      const p = b.pos.slice(i, i + 9)
      const u = [p[3] - p[0], p[4] - p[1], p[5] - p[2]], w = [p[6] - p[0], p[7] - p[1], p[8] - p[2]]
      const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]]
      expect(n[0] * b.nor[i] + n[1] * b.nor[i + 1] + n[2] * b.nor[i + 2]).toBeGreaterThan(0)
    }
  })
  it('置き換える建物だけを消す', () => {
    expect(hiddenByLandmark(139.74543, 35.65858, 40)).toBe(true)
    expect(hiddenByLandmark(139.74543, 35.65858, 10)).toBe(false)
    expect(hiddenByLandmark(139.76, 35.65858, 40)).toBe(false)
  })
  it('ピラミッドは頂上へ登れて、裾の外は地面のまま', () => {
    expect(landmarkHeight(31.1342, 29.9792)).toBeCloseTo(198.5)
    expect(landmarkHeight(31.1342 + 0.0006, 29.9792)).toBeLessThan(140)
    expect(landmarkHeight(31.1342, 29.985)).toBe(-Infinity)
  })
  it('標高に写ったピラミッドだけを削る', () => {
    const [x, y] = lonLatToTile(31.1342, 29.9792, 14)
    const t = { z: 14, x: Math.floor(x), y: Math.floor(y), data: new Float32Array(65536).fill(150) }
    flattenBumps(t)
    expect(t.data[Math.floor((y % 1) * 256) * 256 + Math.floor((x % 1) * 256)]).toBe(62)
    expect(t.data.filter((v) => v === 150).length).toBeGreaterThan(50000)
    const far = { z: 14, x: 0, y: 0, data: new Float32Array(65536).fill(150) }
    flattenBumps(far)
    expect(far.data.every((v) => v === 150)).toBe(true)
  })
})

describe('解像度の自動調整', () => {
  const feed = (p: Pacer, ms: number, sec: number) => { for (let t = 0; t < sec * 1000; t += ms) p.push(ms) }
  it('重いと下がり、下限で止まり、軽くなると戻る', () => {
    const p = new Pacer()
    feed(p, 60, 30)
    expect(p.scale).toBe(0.5)
    feed(p, 16, 120)
    expect(p.scale).toBe(1)
  })
  it('一瞬の引っかかりやタブの切り替えでは変えない', () => {
    const p = new Pacer()
    for (let i = 0; i < 600; i++) p.push(i % 50 ? 16 : 200)
    p.push(60000)
    expect(p.scale).toBe(1)
  })
})
