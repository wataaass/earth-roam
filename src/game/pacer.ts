/**
 * 処理の重さに合わせて描画解像度の倍率を決める。
 * 一時的な引っかかりで上下しないよう、2秒ぶんの中央値で判断する
 */
export class Pacer {
  scale = 1
  private times: number[] = []
  private sum = 0
  private calm = 0

  /** 1フレームの長さ（ms）を渡す。倍率が変わったら true */
  push(ms: number): boolean {
    if (ms > 1000) return false // タブを離れていた
    this.times.push(ms)
    this.sum += ms
    if (this.sum < 2000) return false
    const mid = this.times.sort((a, b) => a - b)[this.times.length >> 1]
    this.times = []
    this.sum = 0
    const old = this.scale
    if (mid > 26) { this.scale = Math.max(0.5, this.scale * 0.82); this.calm = 0 }
    else if (mid < 17.5 && this.scale < 1) {
      // 余裕が続いたときだけ、少しずつ戻す
      if (++this.calm >= 4) { this.scale = Math.min(1, this.scale * 1.1); this.calm = 0 }
    } else this.calm = 0
    return this.scale !== old
  }
}
