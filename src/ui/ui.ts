import { PLACES, type Place } from '../game/places'
import { PRESETS, type Quality } from '../game/quality'
import type { Player } from '../game/player'
import { BASE_IMAGERY, DATA_CREDITS, REGIONAL_IMAGERY, type ImagerySource } from '../world/sources'

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const STAMPS = 'earth-roam:stamps'

export interface UiHandlers {
  goPlace(p: Place): void
  goPoint(lon: number, lat: number, name: string): void
  random(): void
  photo(): void
  share(): void
  mode(): void
  time(hour: number): void
  quality(q: Quality): void
  mute(m: boolean): void
}

const meters = (m: number) =>
  Math.abs(m) >= 10000 ? `${(m / 1000).toLocaleString('ja-JP', { maximumFractionDigits: m >= 1e5 ? 0 : 1 })} km`
    : `${Math.round(m).toLocaleString('ja-JP')} m`

/** 「35.6, 139.7」の形なら座標として読む */
export function parseLatLon(s: string): [number, number] | null {
  const m = s.trim().match(/^(-?\d+(?:\.\d+)?)\s*[,、\s]\s*(-?\d+(?:\.\d+)?)$/)
  if (!m) return null
  const lat = Number(m[1])
  const lon = Number(m[2])
  return Math.abs(lat) <= 85 && Math.abs(lon) <= 180 ? [lat, lon] : null
}

export class Ui {
  sensitivity = 1
  readonly stamps: Set<string>
  private toastTimer = 0
  private creditKey = ''

  constructor(private on: UiHandlers, quality: Quality) {
    let saved: string[] = []
    try { saved = JSON.parse(localStorage.getItem(STAMPS) ?? '[]') } catch { /* 壊れていたら最初から */ }
    this.stamps = new Set(Array.isArray(saved) ? saved : [])

    for (const id of ['places', 'settings', 'help']) {
      $(`b-${id}`).onclick = () => this.sheet(id)
      $(id).querySelector<HTMLElement>('.close')!.onclick = () => this.sheet(null)
    }
    $('b-random').onclick = () => on.random()
    $('b-photo').onclick = () => on.photo()
    $('b-share').onclick = () => on.share()
    $('b-mode').onclick = () => on.mode()
    $<HTMLInputElement>('time').oninput = (e) => on.time(Number((e.target as HTMLInputElement).value))
    $<HTMLInputElement>('sens').oninput = (e) => (this.sensitivity = Number((e.target as HTMLInputElement).value))

    $<HTMLInputElement>('sound').onchange = (e) => on.mute(!(e.target as HTMLInputElement).checked)
    const sel = $<HTMLSelectElement>('quality')
    for (const [k, v] of Object.entries(PRESETS)) sel.add(new Option(v.label, k, false, k === quality))
    sel.onchange = () => on.quality(sel.value as Quality)

    $('search').addEventListener('submit', (e) => { e.preventDefault(); void this.search() })
    const all = [BASE_IMAGERY, ...REGIONAL_IMAGERY].map((s) => ({ text: s.attribution, link: s.link }))
    $('credits').replaceChildren(...[...all, ...DATA_CREDITS].map((c) => {
      const li = document.createElement('li')
      li.append(link(c.text, c.link))
      return li
    }))
    this.renderPlaces()
  }

  toggleMute() {
    const s = $<HTMLInputElement>('sound')
    s.checked = !s.checked
    this.on.mute(!s.checked)
    this.toast(s.checked ? '音を出します' : '音を消しました')
  }

  sheet(id: string | null) {
    for (const s of document.querySelectorAll<HTMLElement>('.sheet')) s.hidden = s.id !== id || !s.hidden
  }

  private renderPlaces() {
    $('count').textContent = `${PLACES.filter((p) => this.stamps.has(p.id)).length}/${PLACES.length}`
    $('place-list').replaceChildren(...PLACES.map((p) => {
      const li = document.createElement('li')
      const b = document.createElement('button')
      const name = document.createElement('b')
      name.textContent = p.name
      const note = document.createElement('small')
      note.textContent = `${p.area}。${p.note}`
      b.append(name, note)
      if (this.stamps.has(p.id)) b.append(seal())
      b.onclick = () => { this.sheet(null); this.on.goPlace(p) }
      li.append(b)
      return li
    }))
  }

  stamp(p: Place) {
    if (this.stamps.has(p.id)) return
    this.stamps.add(p.id)
    try { localStorage.setItem(STAMPS, JSON.stringify([...this.stamps])) } catch { /* 保存できなくても遊べる */ }
    this.renderPlaces()
    const el = $('stamp')
    const b = document.createElement('b')
    b.textContent = p.name
    el.replaceChildren(seal(), b)
    el.classList.add('on')
    setTimeout(() => el.classList.remove('on'), 2600)
  }

  toast(text: string) {
    const t = $('toast')
    t.textContent = text
    t.classList.add('on')
    clearTimeout(this.toastTimer)
    this.toastTimer = window.setTimeout(() => t.classList.remove('on'), 3200)
  }

  private async search() {
    const q = $<HTMLInputElement>('q').value.trim()
    if (!q) return
    const ll = parseLatLon(q)
    if (ll) return this.pick(() => this.on.goPoint(ll[1], ll[0], q))
    const local = PLACES.filter((p) => p.name.includes(q))
    if (local.length === 1) return this.pick(() => this.on.goPlace(local[0]))
    this.toast('探しています…')
    try {
      // 利用規約に従い、確定したときだけ1回問い合わせる（入力途中の自動検索はしない）
      const r = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&accept-language=ja&q=${encodeURIComponent(q)}`)
      if (!r.ok) throw new Error(String(r.status))
      const list: { lat: string; lon: string; display_name: string }[] = await r.json()
      if (!list.length) return this.toast(`「${q}」は見つかりませんでした。別の書き方でも試してください`)
      if (list.length === 1) return this.pick(() => this.on.goPoint(+list[0].lon, +list[0].lat, list[0].display_name))
      $('toast').classList.remove('on')
      $('results').replaceChildren(...list.map((x) => {
        const li = document.createElement('li')
        const b = document.createElement('button')
        b.type = 'button'
        b.textContent = x.display_name
        b.onclick = () => this.pick(() => this.on.goPoint(+x.lon, +x.lat, x.display_name))
        li.append(b)
        return li
      }))
      $('results').hidden = false
    } catch {
      this.toast('検索サービスにつながりませんでした。緯度,経度でも移動できます')
    }
  }

  private pick(go: () => void) {
    $('results').hidden = true
    ;(document.activeElement as HTMLElement | null)?.blur()
    go()
  }

  hud(p: Player, hour: number, credits: ImagerySource[]) {
    $('b-mode').textContent = p.mode === 'fly' ? '降りて歩く' : '飛び立つ'
    $('v-agl').textContent = meters(Math.max(0, p.agl))
    $('v-alt').textContent = meters(p.h)
    $('v-speed').textContent = `${Math.round(p.speed * 3.6).toLocaleString('ja-JP')} km/h`
    $('v-pos').textContent = `${Math.abs(p.lat).toFixed(4)}°${p.lat < 0 ? 'S' : 'N'} ${Math.abs(p.lon).toFixed(4)}°${p.lon < 0 ? 'W' : 'E'}`
    const m = Math.floor((hour * 60) % 1440)
    $('v-time').textContent = `現地 ${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`
    const t = $<HTMLInputElement>('time')
    if (document.activeElement !== t) t.value = String(hour)
    const key = credits.map((c) => c.id).sort().join()
    if (key !== this.creditKey) {
      this.creditKey = key
      const items = [...credits.map((c) => ({ text: c.attribution, link: c.link })), DATA_CREDITS[0], DATA_CREDITS[1]]
      $('attribution').replaceChildren(...items.flatMap((c, i) => (i ? [' ／ ', link(c.text, c.link)] : [link(c.text, c.link)])))
    }
  }

  ready(start: () => void) {
    const b = $<HTMLButtonElement>('start')
    b.disabled = false
    b.textContent = '飛び立つ'
    b.onclick = () => { $('intro').classList.add('gone'); b.disabled = true; $('view').focus(); start() }
  }

  fail(message: string) {
    $('start').textContent = message
  }
}

function link(text: string, href: string) {
  const a = document.createElement('a')
  a.textContent = text
  a.href = href
  a.target = '_blank'
  a.rel = 'noopener'
  return a
}

function seal() {
  const s = document.createElement('span')
  s.className = 'seal'
  s.textContent = '参\n着'
  s.title = '訪れた場所'
  return s
}
