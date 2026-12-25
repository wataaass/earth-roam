import type { Controls } from './player'

/** キーボード・マウス・タッチの入力をまとめる */
export class Input {
  readonly controls: Controls = { forward: 0, right: 0, up: 0, boost: false, jump: false }
  lookX = 0
  lookY = 0
  wheel = 0
  onKey: (code: string) => void = () => {}
  private keys = new Set<string>()
  private stick = { id: -1, x0: 0, y0: 0, x: 0, y: 0, far: false }
  private touchUp = 0
  private drag = -1
  private last = [0, 0]

  constructor(private canvas: HTMLCanvasElement, private knob: HTMLElement) {
    const typing = () => /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName ?? '')
    window.addEventListener('keydown', (e) => {
      if (typing() || e.ctrlKey || e.metaKey || e.altKey) return
      if (/^(Space|Arrow)/.test(e.code) && document.activeElement?.tagName !== 'BUTTON') e.preventDefault()
      if (!e.repeat) this.onKey(e.code)
      this.keys.add(e.code)
    })
    window.addEventListener('keyup', (e) => this.keys.delete(e.code))
    window.addEventListener('blur', () => this.keys.clear())
    canvas.addEventListener('pointerdown', (e) => this.down(e))
    window.addEventListener('pointermove', (e) => this.move(e))
    window.addEventListener('pointerup', (e) => this.end(e))
    window.addEventListener('pointercancel', (e) => this.end(e))
    canvas.addEventListener('wheel', (e) => { e.preventDefault(); this.wheel += Math.sign(e.deltaY) }, { passive: false })
    canvas.addEventListener('contextmenu', (e) => e.preventDefault())
  }

  bindHold(el: HTMLElement, dir: number) {
    el.addEventListener('pointerdown', (e) => { e.preventDefault(); this.touchUp = dir })
    for (const t of ['pointerup', 'pointerleave', 'pointercancel']) el.addEventListener(t, () => (this.touchUp = 0))
  }

  private down(e: PointerEvent) {
    ;(document.activeElement as HTMLElement | null)?.blur()
    if (e.pointerType === 'mouse') {
      // 固定できない環境では、ドラッグで見回せるようにしておく
      this.drag = e.pointerId
      this.last = [e.clientX, e.clientY]
      try { void Promise.resolve(this.canvas.requestPointerLock()).catch(() => {}) } catch { /* ドラッグで操作 */ }
      return
    }
    if (e.clientX < innerWidth * 0.4 && this.stick.id < 0) {
      this.stick = { id: e.pointerId, x0: e.clientX, y0: e.clientY, x: 0, y: 0, far: false }
      this.knob.style.cssText = `left:${e.clientX}px;top:${e.clientY}px;opacity:1`
    } else {
      this.drag = e.pointerId
      this.last = [e.clientX, e.clientY]
    }
  }

  private move(e: PointerEvent) {
    if (document.pointerLockElement === this.canvas) {
      this.lookX += e.movementX * 0.09
      this.lookY -= e.movementY * 0.09
    } else if (e.pointerId === this.stick.id) {
      this.stick.x = Math.max(-1, Math.min(1, (e.clientX - this.stick.x0) / 55))
      this.stick.y = Math.max(-1, Math.min(1, (e.clientY - this.stick.y0) / 55))
      this.stick.far = Math.hypot(e.clientX - this.stick.x0, e.clientY - this.stick.y0) > 95
    } else if (e.pointerId === this.drag) {
      this.lookX -= (e.clientX - this.last[0]) * 0.16
      this.lookY += (e.clientY - this.last[1]) * 0.16
      this.last = [e.clientX, e.clientY]
    }
  }

  private end(e: PointerEvent) {
    if (e.pointerId === this.drag) this.drag = -1
    if (e.pointerId === this.stick.id) {
      this.stick = { id: -1, x0: 0, y0: 0, x: 0, y: 0, far: false }
      this.knob.style.opacity = '0'
    }
  }

  read(): Controls {
    const k = (...c: string[]) => (c.some((x) => this.keys.has(x)) ? 1 : 0)
    const c = this.controls
    c.forward = k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown') - this.stick.y
    c.right = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft') + this.stick.x
    c.up = k('Space', 'KeyE') - k('KeyQ', 'KeyC') + this.touchUp
    c.boost = !!k('ShiftLeft', 'ShiftRight') || this.stick.far
    c.jump = !!k('Space') || this.touchUp > 0
    return c
  }
}
