import { Matrix4, PerspectiveCamera, Scene, Vector3 } from 'three'
import { Flight, type Pose } from './game/flight'
import { Input } from './game/input'
import { PLACES, viewpoint, type Place } from './game/places'
import { EYE, Player } from './game/player'
import { PRESETS, defaultQuality, type Quality } from './game/quality'
import { decodePose, encodePose } from './game/share'
import { Pacer } from './game/pacer'
import { Sound } from './game/sound'
import { RoadMap } from './render/roadmap'
import { shared } from './render/materials'
import { Sky } from './render/sky'
import { Ui } from './ui/ui'
import { City } from './world/city'
import { Frame } from './world/frame'
import { DEG, distance, enu } from './world/geo'
import { Landmarks, landmarkHeight } from './world/landmarks'
import { Terrain } from './world/terrain'

const params = new URLSearchParams(location.search)
const canvas = document.getElementById('view') as HTMLCanvasElement
const scene = new Scene()
const camera = new PerspectiveCamera(60, 1, 0.3, 4e7)
const frame = new Frame()
const city = new City(frame)
const terrain = new Terrain(frame, city)
const player = new Player()
const landmarks = new Landmarks(frame, (lon, lat) => terrain.heights.sample(lon, lat))
const sound = new Sound()
const pacer = new Pacer()
let hour = 15
let flight: Flight | null = null
let landAfter = false
let quality = (params.get('q') as Quality) in PRESETS ? (params.get('q') as Quality) : defaultQuality()

let sky: Sky
try {
  sky = new Sky(canvas, scene, camera, frame)
} catch (e) {
  document.getElementById('start')!.textContent = 'このブラウザでは WebGL2 が使えないため、遊べません'
  throw e
}
scene.add(terrain.group, city.group, landmarks.group)
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault()
  ui.toast('画面の描画が止まりました。再読み込みしてください')
})

const input = new Input(canvas, document.getElementById('knob')!)
input.bindHold(document.getElementById('t-up')!, 1)
input.bindHold(document.getElementById('t-down')!, -1)
const world = {
  ground: (lon: number, lat: number) => Math.max(terrain.heights.sample(lon, lat) ?? 0, landmarkHeight(lon, lat)),
  solids: (lon: number, lat: number) => city.solidsAt(lon, lat),
}

const pose = (): Pose => ({ lon: player.lon, lat: player.lat, h: player.h, heading: player.heading, pitch: player.pitch })
const setPose = (p: Pose) => Object.assign(player, p)

async function fly(lon: number, lat: number, agl: number, heading: number, pitch: number) {
  player.mode = 'fly'
  player.vel.fill(0)
  landAfter = false
  const g = await terrain.prefetchHeight(lon, lat)
  flight = new Flight(pose(), { lon, lat, h: Math.max(0, g) + agl, heading, pitch })
}

async function goPlace(p: Place) {
  const v = viewpoint(p)
  const [gv, gt] = await Promise.all([
    terrain.prefetchHeight(v.lon, v.lat), terrain.prefetchHeight(p.lon, p.lat),
  ])
  // 目標のほうが高いとき（山など）は、見上げすぎない高さまで上げる
  const h = Math.max(gv + Math.min(120, p.agl), gt + p.agl * 0.35, Math.min(gv, gt) + p.agl)
  const pitch = Math.atan2(gt + 40 - h, p.dist) / DEG
  hour = p.hour
  await fly(v.lon, v.lat, h - gv, v.heading, Math.max(-50, Math.min(12, pitch)))
}

const ui = new Ui({
  goPlace: (p) => void goPlace(p),
  goPoint: (lon, lat) => void fly(lon, lat - 0.004, 420, 0, -38),
  random: () => {
    const rest = PLACES.filter((p) => !ui.stamps.has(p.id) && distance(p.lon, p.lat, player.lon, player.lat) > 5000)
    const list = rest.length ? rest : PLACES
    const p = list[Math.floor(Math.random() * list.length)]
    ui.toast(`${p.name}（${p.area}）へ向かいます`)
    void goPlace(p)
  },
  photo: () => {
    sky.composer.render(0)
    canvas.toBlob((b) => {
      if (!b) return ui.toast('写真を保存できませんでした')
      const a = document.createElement('a')
      a.href = URL.createObjectURL(b)
      a.download = `earth-roam_${player.lat.toFixed(4)}_${player.lon.toFixed(4)}.png`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
      ui.toast('写真を保存しました。公開するときは、画面右下の出典も添えてください')
    })
  },
  share: () => {
    const url = `${location.href.split('#')[0]}#${encodePose(pose(), hour)}`
    history.replaceState(null, '', url)
    navigator.clipboard?.writeText(url).then(
      () => ui.toast('この場所の URL をコピーしました'),
      () => ui.toast('アドレスバーの URL が、この場所を指しています'),
    )
  },
  mode: toggleMode,
  time: (h) => (hour = h),
  quality: (q) => { quality = q; pacer.scale = 1; applyQuality() },
  mute: (m) => sound.setMuted(m),
}, quality)

function toggleMode() {
  if (flight) return
  if (player.mode === 'fly' && player.agl > 3000) {
    // 高すぎるときは、まず真下へ降りてから歩き始める
    void fly(player.lon, player.lat, 60, player.heading, -5).then(() => (landAfter = true))
    return
  }
  player.toggleMode()
}

function applyQuality() {
  const p = PRESETS[quality]
  terrain.detail = p.detail
  city.radius = p.radius
  city.treeDensity = p.trees
  city.treeFar = p.treeFar
  terrain.roadMap?.texture.dispose()
  terrain.roadMap = new RoadMap(p.road[0], p.road[1], city)
  shared.uRoads.value = terrain.roadMap.texture
  sky.setShadowSize(p.shadow)
  resize()
}

function resize() {
  const w = innerWidth
  const h = innerHeight
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  sky.renderer.setPixelRatio(Math.min(devicePixelRatio, PRESETS[quality].dpr) * pacer.scale)
  sky.composer.setSize(w, h)
}
window.addEventListener('resize', resize)

input.onKey = (c) => {
  if (c === 'KeyF') toggleMode()
  if (c === 'KeyM') ui.toggleMute()
  if (c === 'KeyH') document.body.classList.toggle('bare')
}

const basis = new Matrix4()
const ground = new Vector3()
const up = new Vector3()

function placeCamera() {
  // 高い所では手前側の限界を遠くへ動かし、遠景の奥行きの精度を保つ
  const near = Math.min(3e5, Math.max(0.3, player.agl * 0.04))
  if (Math.abs(near / camera.near - 1) > 0.2) {
    camera.near = near
    camera.updateProjectionMatrix()
    sky.cameraChanged()
  }
  // 高く飛ぶほど原点の移動は少なくてよい
  frame.follow(player.lon, player.lat, Math.max(4000, player.agl * 2))
  const { e, n, u } = enu(player.lon, player.lat)
  const s = Math.sin(player.heading * DEG), c = Math.cos(player.heading * DEG)
  const sp = Math.sin(player.pitch * DEG), cp = Math.cos(player.pitch * DEG)
  const E = new Vector3(...e), N = new Vector3(...n), U = new Vector3(...u)
  const flat = E.clone().multiplyScalar(s).addScaledVector(N, c)
  const right = E.multiplyScalar(c).addScaledVector(N, -s)
  const fwd = flat.clone().multiplyScalar(cp).addScaledVector(U, sp)
  const cu = flat.multiplyScalar(-sp).addScaledVector(U, cp)
  basis.makeBasis(right, cu, fwd.negate()).premultiply(new Matrix4().extractRotation(frame.ecefToWorld))
  camera.quaternion.setFromRotationMatrix(basis)
  frame.toWorld(player.lon, player.lat, player.h, camera.position)
  camera.updateMatrixWorld()
  up.copy(U).transformDirection(frame.ecefToWorld)
  frame.toWorld(player.lon, player.lat, player.h - player.agl, ground)
}

/**
 * 現地時刻（太陽の位置で決まる時刻）→ UTC。
 * 季節は春分に固定する。実際の日付だと、冬の高緯度が一日中暗くなって探索しにくい
 */
function localDate() {
  return new Date(Date.UTC(2026, 2, 20) + (hour - player.lon / 15) * 3600e3)
}

let last = performance.now()
let hudAt = 0
let started = false

function tick(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000)
  // 重い環境では解像度を自動で下げて、動きの滑らかさを優先する
  if (started && !document.hidden && !params.has('auto') && pacer.push(now - last)) resize()
  last = now
  shared.uTime.value = (now / 1000) % 10000

  const c = input.read()
  if (flight) {
    setPose(flight.step(dt))
    const g = world.ground(player.lon, player.lat)
    player.h = Math.max(player.h, g + 5)
    player.agl = player.h - g
    if (flight.done) {
      flight = null
      if (landAfter) player.toggleMode()
      landAfter = false
    }
  } else if (started) {
    const k = ui.sensitivity
    player.look(input.lookX * k, input.lookY * k)
    if (input.wheel && player.mode === 'fly') {
      player.speedScale = Math.max(0.1, Math.min(8, player.speedScale * 0.85 ** input.wheel))
    }
    player.update(dt, c, world)
  } else {
    // 開始画面では、ゆっくり見回す
    player.look(dt * 1.2, 0)
    player.agl = player.h - world.ground(player.lon, player.lat)
  }
  input.lookX = input.lookY = input.wheel = 0

  placeCamera()
  terrain.update(camera, innerHeight, player.lon, player.lat, player.h)
// 移動中は、行き先の街を先に作り始める
  const at = flight ? flight.to : player
  city.setCamera(camera.position)
  landmarks.update(player.lon, player.lat)
  terrain.roadMap?.update(player.lon, player.lat, player.agl, now)
  sound.update(dt, player.speed, player.h, player.mode === 'walk' && player.grounded)
  city.update(at.lon, at.lat, at.h - world.ground(at.lon, at.lat), terrain.pending === 0)
  if (!sky.ready) return // 大気のデータを待つ間も、地形と街は読み進める
  sky.update(localDate(), ground, up, player.agl)
  sky.composer.render(dt)

  if (now - hudAt > 150) {
    hudAt = now
    ui.hud(player, hour, terrain.credits())
    if (started && !flight) {
      for (const p of PLACES) {
        if (!ui.stamps.has(p.id) && player.agl < Math.max(4000, p.dist) && distance(p.lon, p.lat, player.lon, player.lat) < p.dist * 1.15) ui.stamp(p)
      }
    }
  }
}

async function init() {
  const s = decodePose(location.hash)
  if (s) {
    setPose(s.pose)
    hour = s.hour
  } else {
    const p = PLACES[0]
    const v = viewpoint(p)
    setPose({ ...v, h: p.agl + 30, pitch: -12 })
    hour = p.hour
  }
  applyQuality()
  placeCamera()
  // 先に1回動かして地形と街を取りに行かせる。大気の展開は重く、その間は何も始められないため
  sky.renderer.setAnimationLoop(tick)
  tick(performance.now())
  const atmosphere = sky.load()
  const g = await terrain.prefetchHeight(player.lon, player.lat)
  if (s) player.h = Math.max(player.h, g + EYE)
  player.agl = player.h - g
  await atmosphere
  if (params.has('auto')) {
    document.getElementById('intro')!.classList.add('gone')
    started = true
  } else ui.ready(() => { started = true; sound.start() })
}

init().catch((e) => {
  console.error(e)
  ui.fail('読み込めませんでした。通信環境を確かめて、再読み込みしてください')
})

// 動作確認用（tests/e2e から使う）
Object.assign(window, { __game: { player, terrain, city, sky, frame } })
