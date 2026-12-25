import { DEG, distance, wrapLon } from '../world/geo'

export interface Pose { lon: number; lat: number; h: number; heading: number; pitch: number }

const smooth = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
const mix = (a: number, b: number, t: number) => a + (b - a) * t

/** 遠くの場所へ、いったん高く上がってから降りていく移動 */
export class Flight {
  readonly duration: number
  readonly peak: number
  private t = 0
  private a: number[]
  private b: number[]
  private omega: number

  constructor(private from: Pose, readonly to: Pose) {
    const d = distance(from.lon, from.lat, to.lon, to.lat)
    this.duration = Math.min(9, Math.max(2.5, 2.5 + Math.log10(1 + d / 1000) * 1.7))
    this.peak = Math.min(9e6, d * 0.45)
    this.a = unit(from.lon, from.lat)
    this.b = unit(to.lon, to.lat)
    this.omega = Math.acos(Math.max(-1, Math.min(1, this.a[0] * this.b[0] + this.a[1] * this.b[1] + this.a[2] * this.b[2])))
  }

  get done() { return this.t >= this.duration }

  step(dt: number): Pose {
    this.t = Math.min(this.duration, this.t + dt)
    const x = this.t / this.duration
    const s = smooth(x)
    let lon = this.to.lon
    let lat = this.to.lat
    if (this.omega > 1e-9 && this.omega < Math.PI - 1e-6) {
      const w0 = Math.sin((1 - s) * this.omega) / Math.sin(this.omega)
      const w1 = Math.sin(s * this.omega) / Math.sin(this.omega)
      const p = [0, 1, 2].map((i) => this.a[i] * w0 + this.b[i] * w1)
      lon = Math.atan2(p[1], p[0]) / DEG
      lat = Math.atan2(p[2], Math.hypot(p[0], p[1])) / DEG
    }
    if (this.done) return { ...this.to }
    const arc = Math.sin(Math.PI * x) ** 2 * this.peak
    const dh = ((this.to.heading - this.from.heading + 540) % 360) - 180
    // 上空では下を向き、着くころに目的の向きへ戻す
    const down = Math.sin(Math.PI * x) * Math.min(1, this.peak / 20000)
    return {
      lon: wrapLon(lon), lat, h: mix(this.from.h, this.to.h, s) + arc,
      heading: (this.from.heading + dh * s + 360) % 360,
      pitch: mix(mix(this.from.pitch, this.to.pitch, s), -75, down),
    }
  }
}

function unit(lon: number, lat: number) {
  const c = Math.cos(lat * DEG)
  return [c * Math.cos(lon * DEG), c * Math.sin(lon * DEG), Math.sin(lat * DEG)]
}
