import { describe, expect, it } from 'vitest'
import { distance, fromECEF, lonLatToTile, tileToLonLat, toECEF } from '../src/world/geo'
import { decodeGsi, decodeTerrarium, sampleTile } from '../src/world/heights'
import { imageryCandidates } from '../src/world/sources'
import { SolidGrid } from '../src/world/solids'
import { EYE, Player, type Controls, type World } from '../src/game/player'
import { Flight } from '../src/game/flight'
import { decodePose, encodePose } from '../src/game/share'
import { PLACES } from '../src/game/places'

const idle: Controls = { forward: 0, right: 0, up: 0, boost: false, jump: false }
const flat: World = { ground: () => 0, solids: () => [] }
const run = (p: Player, sec: number, c: Partial<Controls>, w: World = flat) => {
  for (let i = 0; i < sec * 60; i++) p.update(1 / 60, { ...idle, ...c }, w)
}

describe('座標', () => {
  it('ECEF との往復で 1mm もずれない', () => {
    for (const [lon, lat, h] of [[139.7, 35.6, 40], [-68, -54.8, 1000], [0, 0, 1e7], [179.9, 84.9, 3], [20, -89, 2800]]) {
      const r = fromECEF(...toECEF(lon, lat, h))
      expect(r[0]).toBeCloseTo(lon, 8)
      expect(r[1]).toBeCloseTo(lat, 8)
      expect(Math.abs(r[2] - h)).toBeLessThan(1e-3)
    }
  })
  it('タイル番号との往復', () => {
    const [x, y] = lonLatToTile(139.767, 35.681, 14)
    expect([Math.floor(x), Math.floor(y)]).toEqual([14552, 6451])
    const [lon, lat] = tileToLonLat(x, y, 14)
    expect(lon).toBeCloseTo(139.767, 9)
    expect(lat).toBeCloseTo(35.681, 9)
  })
})

describe('データの読み取り', () => {
  it('標高タイルを読む。海底は 0 にする', () => {
    const px = new Uint8ClampedArray([128 + 14, 192, 0, 255, 127, 0, 0, 255])
    const out = new Float32Array(2)
    decodeTerrarium(px, out, false)
    expect([...out]).toEqual([3776, 0])
    decodeTerrarium(px, out, true)
    expect(out[1]).toBe(-256)
  })
  it('国土地理院の標高は負の値と欠測を扱う', () => {
    const v = (n: number) => [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255]
    const out = new Float32Array(3)
    decodeGsi(new Uint8ClampedArray([...v(377600), ...v(16777216 - 250), 128, 0, 0, 255]), out, () => 7)
    expect(out[0]).toBeCloseTo(3776, 2)
    expect(out[1]).toBeCloseTo(-2.5, 4)
    expect(out[2]).toBe(7)
  })
  it('標高は画素の間を滑らかにつなぐ', () => {
    const data = new Float32Array(65536).map((_, i) => i % 256)
    expect(sampleTile({ z: 0, x: 0, y: 0, data }, 0.5, 0.5)).toBeCloseTo(127.5)
  })
  it('写真は地域のものを優先し、最後は必ず全世界の写真になる', () => {
    expect(imageryCandidates(17, 139.7, 35.6).map((s) => s.id)).toEqual(['gsi', 's2'])
    expect(imageryCandidates(5, 139.7, 35.6).map((s) => s.id)).toEqual(['s2'])
    expect(imageryCandidates(17, 31.1, 29.9).map((s) => s.id)).toEqual(['s2'])
  })
})

describe('プレイヤー', () => {
  it('北へ飛ぶと緯度だけが増える', () => {
    const p = new Player(139, 35)
    p.pitch = 0
    run(p, 2, { forward: 1 })
    expect(p.lat).toBeGreaterThan(35)
    expect(p.lon).toBeCloseTo(139, 9)
  })
  it('歩行は落下して地面に立つ', () => {
    const p = new Player(0, 0)
    p.h = 50
    p.toggleMode()
    run(p, 6, {})
    expect(p.grounded).toBe(true)
    expect(p.h).toBeCloseTo(EYE)
  })
  it('歩く速さは時速 11.5km ほど', () => {
    const p = new Player(0, 0)
    p.h = EYE
    p.toggleMode()
    run(p, 10, { forward: 1 })
    expect(distance(0, 0, p.lon, p.lat)).toBeGreaterThan(30)
    expect(distance(0, 0, p.lon, p.lat)).toBeLessThan(33)
  })
  it('地面より下へは飛べない', () => {
    const p = new Player(0, 0)
    p.pitch = -89
    run(p, 60, { forward: 1 }, { ...flat, ground: () => 120 })
    expect(p.h).toBeCloseTo(121.5)
  })
  // 赤道の少し北に、東西へ長い壁がある
  const wall: World = {
    ground: () => 0,
    solids: (_, lat) => (lat > 0.0001 && lat < 0.0003 ? [{ top: 10, bottom: -4 }] : []),
  }
  it('歩いて壁を通り抜けられず、斜めに進むと壁沿いに滑る', () => {
    const p = new Player(0, 0)
    p.h = EYE
    p.toggleMode()
    p.heading = 45
    run(p, 20, { forward: 1 }, wall)
    expect(p.lat).toBeLessThanOrEqual(0.0001)
    expect(p.lon).toBeGreaterThan(0.0002)
  })
  it('屋上に着地できる', () => {
    const p = new Player(0, 0.0002)
    p.h = 40
    p.toggleMode()
    run(p, 6, {}, wall)
    expect(p.h).toBeCloseTo(10 + EYE)
  })
  it('日付変更線を越えられる', () => {
    const p = new Player(179.9999, 0)
    p.agl = p.h = 1000
    p.heading = 90
    p.pitch = 0
    run(p, 5, { forward: 1 })
    expect(p.lon).toBeLessThan(-179)
  })
})

describe('当たり判定の格子', () => {
  it('建物の中だけで見つかる', () => {
    const g = new SolidGrid(new Float32Array([20, -4, 4, 100, 100, 300, 100, 300, 300, 100, 300]))
    expect(g.at(200, 200)).toEqual([expect.objectContaining({ top: 20, bottom: -4 })])
    expect(g.at(50, 200)).toEqual([])
  })
})

describe('移動演出と共有', () => {
  it('遠くへは高く上がり、最後は目的地にぴったり着く', () => {
    const to = { lon: -73.98, lat: 40.7, h: 400, heading: 40, pitch: -10 }
    const f = new Flight({ lon: 139.7, lat: 35.6, h: 300, heading: 350, pitch: 0 }, to)
    let top = 0
    let pose = f.step(0)
    for (let i = 0; i < 2000 && !f.done; i++) { pose = f.step(1 / 60); top = Math.max(top, pose.h) }
    expect(pose).toEqual(to)
    expect(top).toBeGreaterThan(1e6)
  })
  it('同じ場所への移動でも壊れない', () => {
    const a = { lon: 1, lat: 1, h: 100, heading: 0, pitch: 0 }
    expect(Number.isFinite(new Flight(a, a).step(0.5).lon)).toBe(true)
  })
  it('URL から場所を復元し、不正な値は捨てる', () => {
    const p = { lat: 35.65858, lon: 139.74543, h: 300, heading: 20, pitch: -10 }
    expect(decodePose('#' + encodePose(p, 15.5))).toEqual({ pose: p, hour: 15.5 })
    for (const bad of ['', '#1,2', '#a,b,c,d,e,f', '#95,0,0,0,0,0', '#1,2,,4,5,6']) expect(decodePose(bad)).toBeNull()
  })
  it('名所の番号は重複しない', () => {
    expect(new Set(PLACES.map((p) => p.id)).size).toBe(PLACES.length)
  })
})
