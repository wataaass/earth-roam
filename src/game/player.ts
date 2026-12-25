// プレイヤーの動き。描画に依存しないので、そのままテストできる。
import { A, DEG, E2, MAX_LAT, wrapLon } from '../world/geo'

export interface Controls {
  forward: number; right: number; up: number // -1〜1
  boost: boolean; jump: boolean
}
export interface World {
  ground(lon: number, lat: number): number
  solids(lon: number, lat: number): { top: number; bottom: number }[]
}

export const EYE = 1.7
const STEP = 0.7
const GRAVITY = 9.8

export class Player {
  mode: 'fly' | 'walk' = 'fly'
  /** h は目の高さ（標高） */
  h = 500
  heading = 0
  pitch = -10
  speedScale = 1
  grounded = false
  /** 東・北・上の速度（m/s） */
  readonly vel = [0, 0, 0]
  agl = 500

  constructor(public lon = 0, public lat = 0) {}

  look(dx: number, dy: number) {
    this.heading = (((this.heading + dx) % 360) + 360) % 360
    this.pitch = Math.max(-89, Math.min(89, this.pitch + dy))
  }

  toggleMode() {
    this.mode = this.mode === 'fly' ? 'walk' : 'fly'
    this.vel[2] = this.mode === 'fly' ? 3 : 0
    this.grounded = false
  }

  get speed() { return Math.hypot(this.vel[0], this.vel[1], this.vel[2]) }

  /** 飛行速度は高さに比例させる。低空ではゆっくり、宇宙からは一気に動ける */
  flySpeed(): number {
    return Math.min(400000, Math.max(10, this.agl * 0.7)) * this.speedScale
  }

  update(dt: number, c: Controls, w: World) {
    const sh = Math.sin(this.heading * DEG), ch = Math.cos(this.heading * DEG)
    const v = this.vel
    if (this.mode === 'fly') {
      const sp = this.flySpeed() * (c.boost ? 4 : 1)
      const cp = Math.cos(this.pitch * DEG), spi = Math.sin(this.pitch * DEG)
      const len = Math.max(1, Math.hypot(c.forward, c.right, c.up))
      const f = c.forward / len, r = c.right / len, u = c.up / len
      const target = [
        (f * cp * sh + r * ch) * sp, (f * cp * ch - r * sh) * sp, (f * spi + u) * sp,
      ]
      const k = 1 - Math.exp(-dt * (Math.hypot(...target) > 0.01 ? 3 : 5))
      for (let i = 0; i < 3; i++) v[i] += (target[i] - v[i]) * k
    } else {
      const sp = c.boost ? 9 : 3.2
      const len = Math.max(1, Math.hypot(c.forward, c.right))
      const f = c.forward / len, r = c.right / len
      const k = 1 - Math.exp(-dt * (this.grounded ? 12 : 2))
      v[0] += ((f * sh + r * ch) * sp - v[0]) * k
      v[1] += ((f * ch - r * sh) * sp - v[1]) * k
      if (this.grounded && c.jump) { v[2] = 4.6; this.grounded = false }
      v[2] = Math.max(-55, v[2] - GRAVITY * dt)
    }
    this.move(dt, w)
  }

  private move(dt: number, w: World) {
    const s = Math.sin(this.lat * DEG)
    const q = Math.sqrt(1 - E2 * s * s)
    const n = A / q
    const m = (A * (1 - E2)) / (q * q * q)
    const dLon = (this.vel[0] * dt) / ((n + this.h) * Math.cos(this.lat * DEG)) / DEG
    const dLat = (this.vel[1] * dt) / (m + this.h) / DEG
    const clear = this.mode === 'walk' ? EYE : 1.5
    const feet = this.h - clear
    const blocked = (lon: number, lat: number) =>
      w.solids(lon, lat).some((b) => b.top > feet + STEP && b.bottom < this.h)

    // 今いる場所がすでに建物の中なら（読み込み直後など）、閉じ込めずに動けるようにする
    const inside = blocked(this.lon, this.lat)
    // 壁に当たったら、東西・南北の片方だけ動かして壁沿いに滑らせる
    if (inside || !blocked(this.lon + dLon, this.lat + dLat)) { this.lon += dLon; this.lat += dLat }
    else if (!blocked(this.lon + dLon, this.lat)) { this.lon += dLon; this.vel[1] = 0 }
    else if (!blocked(this.lon, this.lat + dLat)) { this.lat += dLat; this.vel[0] = 0 }
    else this.vel[0] = this.vel[1] = 0
    this.lon = wrapLon(this.lon)
    this.lat = Math.max(-MAX_LAT + 0.05, Math.min(MAX_LAT - 0.05, this.lat))
    this.h = Math.min(3e7, this.h + this.vel[2] * dt)

    let floor = w.ground(this.lon, this.lat)
    const terrain = floor
    if (!inside) for (const b of w.solids(this.lon, this.lat)) if (b.top <= feet + STEP) floor = Math.max(floor, b.top)
    this.grounded = false
    if (this.h - clear <= floor || (this.mode === 'walk' && this.vel[2] <= 0 && this.h - clear < floor + 0.25)) {
      this.h = floor + clear
      this.vel[2] = Math.max(0, this.vel[2])
      this.grounded = true
    }
    this.agl = this.h - Math.max(terrain, floor)
  }
}
