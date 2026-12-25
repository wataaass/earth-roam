// 緯度経度・ECEF・Webメルカトルの変換。描画に依存しない純粋な計算だけを置く。
export const A = 6378137
export const E2 = 6.69437999014e-3
const B = A * Math.sqrt(1 - E2)
export const DEG = Math.PI / 180

export type Vec3 = [number, number, number]

/** 度・メートル → ECEF（地球中心の直交座標、メートル） */
export function toECEF(lon: number, lat: number, h: number): Vec3 {
  const cl = Math.cos(lat * DEG)
  const sl = Math.sin(lat * DEG)
  const n = A / Math.sqrt(1 - E2 * sl * sl)
  return [
    (n + h) * cl * Math.cos(lon * DEG),
    (n + h) * cl * Math.sin(lon * DEG),
    (n * (1 - E2) + h) * sl,
  ]
}

/** ECEF → 度・メートル */
export function fromECEF(x: number, y: number, z: number): Vec3 {
  const p = Math.hypot(x, y)
  let lat = Math.atan2(z, p * (1 - E2))
  let h = 0
  for (let i = 0; i < 6; i++) {
    const s = Math.sin(lat)
    const n = A / Math.sqrt(1 - E2 * s * s)
    // 極付近では cos が 0 に近いので z 側から高さを求める
    h = Math.abs(lat) < 0.8 ? p / Math.cos(lat) - n : z / s - n * (1 - E2)
    lat = Math.atan2(z, p * (1 - (E2 * n) / (n + h)))
  }
  return [Math.atan2(y, x) / DEG, lat / DEG, h]
}

/** その地点の東・北・上の単位ベクトル（ECEF） */
export function enu(lon: number, lat: number): { e: Vec3; n: Vec3; u: Vec3 } {
  const sl = Math.sin(lon * DEG)
  const cl = Math.cos(lon * DEG)
  const sp = Math.sin(lat * DEG)
  const cp = Math.cos(lat * DEG)
  return { e: [-sl, cl, 0], n: [-sp * cl, -sp * sl, cp], u: [cp * cl, cp * sl, sp] }
}

export const MAX_LAT = 85.0511287798

/** 経度緯度 → ズーム z でのタイル座標（小数） */
export function lonLatToTile(lon: number, lat: number, z: number): [number, number] {
  const n = 2 ** z
  const la = Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)) * DEG
  return [((lon + 180) / 360) * n, ((1 - Math.asinh(Math.tan(la)) / Math.PI) / 2) * n]
}

export function tileToLonLat(x: number, y: number, z: number): [number, number] {
  const n = 2 ** z
  return [(x / n) * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) / DEG]
}

/** その緯度でのタイル1枚の幅（メートル） */
export function tileSize(lat: number, z: number): number {
  return (2 * Math.PI * A * Math.cos(lat * DEG)) / 2 ** z
}

/** 高さ h から見える地平線までの距離 */
export function horizonDistance(h: number): number {
  const hh = Math.max(h, 1)
  return Math.sqrt(2 * B * hh + hh * hh)
}

export function wrapLon(lon: number): number {
  return ((((lon + 180) % 360) + 360) % 360) - 180
}

/** 2地点間の地表距離（メートル、球近似） */
export function distance(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const dp = (lat2 - lat1) * DEG
  const dl = (lon2 - lon1) * DEG
  const a =
    Math.sin(dp / 2) ** 2 + Math.cos(lat1 * DEG) * Math.cos(lat2 * DEG) * Math.sin(dl / 2) ** 2
  return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(a)))
}
