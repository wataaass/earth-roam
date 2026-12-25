import { BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial } from 'three'
import { MAX_LAT, enu, toECEF } from './geo'

/** 地図タイルが届かない極点まわり（緯度85度より先）をふさぐ、氷の面 */
export function polarCap(sign: 1 | -1): Mesh {
  const rings = 8, segs = 96
  const pos: number[] = [], nor: number[] = [], idx: number[] = []
  for (let r = 0; r <= rings; r++) {
    const t = r / rings
    const lat = sign * (MAX_LAT - 0.02 + (90 - MAX_LAT + 0.02) * t)
    for (let i = 0; i <= segs; i++) {
      const lon = (i / segs) * 360 - 180
      // 南極点は標高約2,800m、北極は海氷
      pos.push(...toECEF(lon, lat, sign < 0 ? 2800 * Math.min(1, t * 2) : 0))
      nor.push(...enu(lon, lat).u)
      if (r < rings && i < segs) {
        const a = r * (segs + 1) + i, b = a + segs + 1
        if (sign > 0) idx.push(a, a + 1, b, b, a + 1, b + 1)
        else idx.push(a, b, a + 1, b, b + 1, a + 1)
      }
    }
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3))
  g.setAttribute('normal', new BufferAttribute(new Float32Array(nor), 3))
  g.setIndex(idx)
  const m = new Mesh(g, new MeshStandardMaterial({ color: 0xdfe6ea, roughness: 0.8 }))
  m.matrixAutoUpdate = false
  return m
}
