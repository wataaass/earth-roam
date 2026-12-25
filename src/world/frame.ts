import { Matrix4, Vector3 } from 'three'
import { distance, enu, fromECEF, toECEF } from './geo'

/**
 * 描画の原点をプレイヤーの近くに置くための座標系（X=東, Y=上, Z=南）。
 * 地球サイズの座標をそのまま GPU に渡すと精度不足で震えるため、離れたら原点を移す。
 */
export class Frame {
  readonly ecefToWorld = new Matrix4()
  readonly worldToECEF = new Matrix4()
  lon = 0
  lat = 0
  version = 0

  setAnchor(lon: number, lat: number) {
    this.lon = lon
    this.lat = lat
    const { e, n, u } = enu(lon, lat)
    const o = toECEF(lon, lat, 0)
    this.worldToECEF.set(
      e[0], u[0], -n[0], o[0],
      e[1], u[1], -n[1], o[1],
      e[2], u[2], -n[2], o[2],
      0, 0, 0, 1,
    )
    this.ecefToWorld.copy(this.worldToECEF).invert()
    this.version++
  }

  /** 離れすぎていたら原点を移す。移したら true */
  follow(lon: number, lat: number, limit: number): boolean {
    if (this.version > 0 && distance(lon, lat, this.lon, this.lat) < limit) return false
    this.setAnchor(lon, lat)
    return true
  }

  toWorld(lon: number, lat: number, h: number, out = new Vector3()): Vector3 {
    return out.set(...toECEF(lon, lat, h)).applyMatrix4(this.ecefToWorld)
  }

  toGeodetic(v: Vector3) {
    const p = v.clone().applyMatrix4(this.worldToECEF)
    return fromECEF(p.x, p.y, p.z)
  }
}
