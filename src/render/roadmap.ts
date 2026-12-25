import { CanvasTexture, LinearFilter, LinearMipmapLinearFilter, SRGBColorSpace } from 'three'
import { lonLatToTile, tileSize } from '../world/geo'
import { paintRoads, type RoadLine } from '../world/roads'

export interface RoadSource {
  /** 指定した z14 タイルの道路。まだ読めていなければ null */
  roads(x: number, y: number): RoadLine[] | null
  readonly version: number
}

/** 足元の数百mだけを覆う、高精細な路面の絵。動いたら描き直す */
export class RoadMap {
  readonly texture: CanvasTexture
  active = false
  /** 絵の左上の位置と一辺の長さ（z14 タイル単位） */
  x0 = 0
  y0 = 0
  extent = 1
  private cx: CanvasRenderingContext2D
  private cxTile = NaN
  private cyTile = NaN
  private version = -1
  private paintedAt = -1e9

  constructor(private size: number, private meters: number, private source: RoadSource) {
    const cv = document.createElement('canvas')
    cv.width = cv.height = size
    this.cx = cv.getContext('2d')!
    this.texture = new CanvasTexture(cv)
    this.texture.flipY = false
    this.texture.colorSpace = SRGBColorSpace
    this.texture.magFilter = LinearFilter
    this.texture.minFilter = LinearMipmapLinearFilter
    this.texture.anisotropy = 8
  }

  update(lon: number, lat: number, agl: number, now: number) {
    if (agl > 450) { this.active = false; return }
    const [x, y] = lonLatToTile(lon, lat, 14)
    const tileM = tileSize(lat, 14)
    const moved = Math.hypot(x - this.cxTile, y - this.cyTile) * tileM
    const stale = !(moved < this.meters * 0.14) || this.version !== this.source.version || !this.active
    if (!stale || now - this.paintedAt < 700) return
    this.paintedAt = now
    this.version = this.source.version
    this.cxTile = x
    this.cyTile = y
    this.extent = this.meters / tileM
    this.x0 = x - this.extent / 2
    this.y0 = y - this.extent / 2
    const k = this.size / this.extent
    const sets = []
    for (let ty = Math.floor(this.y0); ty <= Math.floor(this.y0 + this.extent); ty++) {
      for (let tx = Math.floor(this.x0); tx <= Math.floor(this.x0 + this.extent); tx++) {
        const lines = this.source.roads(tx, ty)
        if (lines) {
          sets.push({
            lines,
            toPx: (p: { x: number; y: number }): [number, number] =>
              [(tx + p.x / 4096 - this.x0) * k, (ty + p.y / 4096 - this.y0) * k],
          })
        }
      }
    }
    this.active = sets.length > 0
    paintRoads(this.cx, this.size, this.size / this.meters, sets)
    this.texture.needsUpdate = true
  }
}
