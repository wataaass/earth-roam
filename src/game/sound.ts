/** 風の音と足音。音声ファイルは使わず、その場で合成する */
export class Sound {
  muted = false
  private ctx: AudioContext | null = null
  private wind!: BiquadFilterNode
  private gain!: GainNode
  private master!: GainNode
  private noise!: AudioBuffer
  private walked = 0

  /** ブラウザの制限で、クリックなどの操作のあとにしか始められない */
  start() {
    if (this.ctx) return void this.ctx.resume()
    try {
      const c = (this.ctx = new AudioContext())
      this.noise = c.createBuffer(1, c.sampleRate * 4, c.sampleRate)
      const d = this.noise.getChannelData(0)
      let brown = 0
      for (let i = 0; i < d.length; i++) d[i] = (brown = (brown + (Math.random() * 2 - 1) * 0.06) * 0.985) * 2.2
      this.master = c.createGain()
      this.master.gain.value = this.muted ? 0 : 1
      this.master.connect(c.destination)
      const src = c.createBufferSource()
      src.buffer = this.noise
      src.loop = true
      this.wind = c.createBiquadFilter()
      this.wind.type = 'bandpass'
      this.wind.Q.value = 0.5
      this.gain = c.createGain()
      this.gain.gain.value = 0
      src.connect(this.wind).connect(this.gain).connect(this.master)
      src.start()
    } catch {
      this.ctx = null // 音が出せなくても遊べる
    }
  }

  setMuted(m: boolean) {
    this.muted = m
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 1, this.ctx.currentTime, 0.05)
  }

  update(dt: number, speed: number, height: number, walking: boolean) {
    if (!this.ctx) return
    const t = this.ctx.currentTime
    const air = Math.exp(-Math.max(0, height) / 9000) // 高いほど空気が薄く、宇宙では無音
    const v = Math.min(1, Math.log10(1 + speed) / 2.8)
    this.gain.gain.setTargetAtTime((0.03 + (walking ? 0 : v * 0.5)) * air, t, 0.25)
    this.wind.frequency.setTargetAtTime(180 + v * 900, t, 0.25)
    if (!walking) return
    this.walked += speed * dt
    if (this.walked < (speed > 5 ? 1.5 : 0.8)) return
    this.walked = 0
    const s = this.ctx.createBufferSource()
    s.buffer = this.noise
    const f = this.ctx.createBiquadFilter()
    f.type = 'lowpass'
    f.frequency.value = 500 + Math.random() * 300
    const g = this.ctx.createGain()
    g.gain.setValueAtTime(0.35, t)
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.11)
    s.connect(f).connect(g).connect(this.master)
    s.start(t, Math.random() * 3, 0.13)
  }
}
