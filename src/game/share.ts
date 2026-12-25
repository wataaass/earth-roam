import type { Pose } from './flight'

/** 今の場所を URL の # 以降に書く。例: #35.65858,139.74543,300,20,-10,15.5 */
export function encodePose(p: Pose, hour: number): string {
  return [p.lat.toFixed(6), p.lon.toFixed(6), p.h.toFixed(1), p.heading.toFixed(1), p.pitch.toFixed(1), hour.toFixed(2)].join(',')
}

export function decodePose(hash: string): { pose: Pose; hour: number } | null {
  const v = hash.replace(/^#/, '').split(',').map((s) => (s.trim() === '' ? NaN : Number(s)))
  if (v.length !== 6 || v.some((n) => !Number.isFinite(n))) return null
  const [lat, lon, h, heading, pitch, hour] = v
  if (Math.abs(lat) > 85 || Math.abs(lon) > 180 || h < -500 || h > 3e7 || hour < 0 || hour > 24) return null
  return { pose: { lat, lon, h, heading: ((heading % 360) + 360) % 360, pitch: Math.max(-89, Math.min(89, pitch)) }, hour }
}
