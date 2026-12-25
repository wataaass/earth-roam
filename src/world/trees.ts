import { BufferGeometry, CanvasTexture, Color, Float32BufferAttribute, SRGBColorSpace } from 'three'

let seed = 7
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)

/** 左半分=葉の束、右半分=幹の色 */
export function leafTexture(): CanvasTexture {
  const cv = document.createElement('canvas')
  cv.width = 512
  cv.height = 256
  const cx = cv.getContext('2d')!
  for (let i = 0; i < 420; i++) {
    const a = rnd() * Math.PI * 2
    const r = Math.sqrt(rnd()) * 112
    const l = 26 + rnd() * 26
    cx.save()
    cx.translate(128 + Math.cos(a) * r, 128 + Math.sin(a) * r)
    cx.rotate(rnd() * 6.3)
    cx.fillStyle = `hsl(${78 + rnd() * 26} ${22 + rnd() * 14}% ${l}%)`
    cx.beginPath()
    cx.ellipse(0, 0, 11, 5, 0, 0, 7)
    cx.fill()
    cx.restore()
  }
  cx.fillStyle = '#6b5a48'
  cx.fillRect(256, 0, 256, 256)
  for (let i = 0; i < 500; i++) {
    cx.fillStyle = `rgba(30,22,16,${rnd() * 0.4})`
    cx.fillRect(256 + rnd() * 256, rnd() * 256, 2 + rnd() * 3, 20 + rnd() * 50)
  }
  const t = new CanvasTexture(cv)
  t.colorSpace = SRGBColorSpace
  t.anisotropy = 4
  return t
}

/** 高さ 1 の木。葉の板の法線を外向きにして、丸い塊として陰影がつくようにする */
export function treeGeometry(conifer: boolean, simple = false): BufferGeometry {
  const sides = simple ? 3 : 6
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = []
  const trunkH = conifer ? 0.9 : 0.5
  for (let i = 0; i <= sides; i++) {
    const a = (i / sides) * Math.PI * 2
    for (const [y, r] of [[0, 0.03], [trunkH, conifer ? 0.004 : 0.014]]) {
      pos.push(Math.cos(a) * r, y, Math.sin(a) * r)
      nor.push(Math.cos(a), 0, Math.sin(a))
      uv.push(0.55 + (i / sides) * 0.4, y)
      col.push(1, 1, 1)
    }
    if (i < sides) { const o = i * 2; idx.push(o, o + 1, o + 2, o + 2, o + 1, o + 3) }
  }
  const c = new Color()
  const cards = simple ? 9 : conifer ? 34 : 38
  const grow = simple ? 1.9 : 1
  for (let i = 0; i < cards; i++) {
    let x: number, y: number, z: number, s: number
    if (conifer) {
      const t = i / cards
      const a = i * 2.4
      const r = (1 - t) * 0.15
      x = Math.cos(a) * r; z = Math.sin(a) * r; y = 0.17 + t * 0.75; s = (0.17 * (1 - t) + 0.05) * (simple ? 1.35 : 1)
    } else {
      const v = 1 - (2 * (i + 0.5)) / cards
      const a = i * 2.39996
      const q = Math.sqrt(1 - v * v)
      const r = 0.62 + rnd() * 0.4
      x = Math.cos(a) * q * 0.27 * r; z = Math.sin(a) * q * 0.27 * r; y = 0.64 + v * 0.28 * r
      s = (0.14 + rnd() * 0.05) * grow
    }
    const cy = conifer ? y - 0.1 : 0.58
    const nl = Math.hypot(x, y - cy, z) || 1
    const n = [x / nl, (y - cy) / nl, z / nl]
    const a1 = rnd() * 6.3, tilt = (rnd() - 0.5) * 1.6
    const ux = Math.cos(a1), uz = Math.sin(a1)
    const vx = -uz * Math.sin(tilt), vy = Math.cos(tilt), vz = ux * Math.sin(tilt)
    // 内側と下側ほど暗くして、枝葉の奥行きを出す
    c.setHSL(0.23 + rnd() * 0.04, 0.12, conifer ? 0.3 + 0.25 * y : 0.32 + 0.4 * Math.max(0, y - 0.35))
    const o = pos.length / 3
    for (const [du, dv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      pos.push(x + (ux * du + vx * dv) * s, y + vy * dv * s, z + (uz * du + vz * dv) * s)
      nor.push(...n)
      uv.push((du + 1) / 4, (dv + 1) / 2)
      col.push(c.r, c.g, c.b)
    }
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3)
  }
  const g = new BufferGeometry()
  g.setAttribute('position', new Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new Float32BufferAttribute(nor, 3))
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  g.setAttribute('color', new Float32BufferAttribute(col, 3))
  g.setIndex(idx)
  return g
}
