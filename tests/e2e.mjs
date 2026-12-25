// 実際のブラウザで、開始→歩行→検索→名所めぐりの流れを確かめる。
// 先に `npm run build && npm run preview` を動かしておくこと。描画は止めて操作の論理だけを見る。
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { chromium } = require(process.env.PLAYWRIGHT ?? 'playwright')
const url = process.env.URL ?? 'http://localhost:4173/'
const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] })
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } })
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const state = () => page.evaluate(() => {
  const { lon, lat, h, agl, mode, grounded } = window.__game.player
  return { lon, lat, h, agl, mode, grounded }
})
const until = (label, fn) => page.waitForFunction(fn, undefined, { timeout: 25000 }).then(
  () => console.log('  ', label), (e) => { throw new Error(`${label}: ${e.message}`) })

try {
  // 渋谷の上空 60m から始める
  await page.goto(`${url}?q=low#35.65920,139.70020,80,350,0,11`)
  await until('大気の読み込み', () => window.__game?.sky.ready)
  await page.evaluate(() => { window.__game.sky.composer.render = () => {} })
  await page.click('#start')
  await until('街の読み込み', () => window.__game.city.readyAt(139.7002, 35.6592))
  assert.equal((await state()).mode, 'fly')

  await page.keyboard.press('KeyF')
  await until('着地', () => window.__game.player.grounded)
  const landed = await state()
  assert.equal(landed.mode, 'walk')

  await page.keyboard.down('KeyW')
  await page.waitForTimeout(3000)
  await page.keyboard.up('KeyW')
  const walked = await state()
  assert.ok(Math.abs(walked.lat - landed.lat) + Math.abs(walked.lon - landed.lon) > 5e-6, '歩いて移動できる')
  const inside = await page.evaluate(() => {
    const p = window.__game.player
    return window.__game.city.solidsAt(p.lon, p.lat).some((b) => b.top > p.h && b.bottom < p.h - 1)
  })
  assert.equal(inside, false, '建物の中に入り込まない')

  await page.keyboard.press('KeyF')
  assert.equal((await state()).mode, 'fly')

  // 座標で検索（外部の検索サービスは使わない）
  await page.fill('#q', '45.9764, 7.6586')
  await page.press('#q', 'Enter')
  await until('座標へ移動', () => Math.abs(window.__game.player.lat - 45.9724) < 1e-4)
  const alps = await state()
  assert.ok(alps.h > 3000, `山の高さに合わせて着く（${Math.round(alps.h)}m）`)

  // 名所帖から移動し、朱印が押される
  await page.click('#b-places')
  await page.click('#place-list button:has-text("富士山")')
  await until('朱印', () => [...window.localStorage['earth-roam:stamps']?.matchAll('fuji') ?? []].length > 0)
  assert.match(await page.textContent('#count'), /\d+\/26/)
  await page.keyboard.press('Escape')

  // 地名検索。検索サービスには負荷をかけず、決まった返事で画面の流れだけを見る
  await page.route('**/nominatim.openstreetmap.org/**', (r) => r.fulfill({ json: [
    { lat: '29.9792', lon: '31.1342', display_name: 'クフ王のピラミッド' }, { lat: '0', lon: '0', display_name: '別の場所' },
  ] }))
  await page.fill('#q', 'ピラミッドの場所')
  await page.press('#q', 'Enter')
  await page.click('#results button:has-text("クフ王")')
  await until('地名へ移動', () => Math.abs(window.__game.player.lat - 29.9752) < 0.01)

  // 専用の模型: 頂上に降り立てる（移動の演出が終わるまで待つ）
  await until('移動の終わり', () => {
    const p = window.__game.player, k = `${p.lat},${p.lon}`
    window.__same = window.__last === k ? (window.__same ?? 0) + 1 : 0
    window.__last = k
    return window.__same > 30
  })
  await page.evaluate(() => {
    const p = window.__game.player
    Object.assign(p, { lon: 31.1342, lat: 29.9792, h: 230, mode: 'walk', grounded: false })
  })
  await until('ピラミッドの頂上に着地', () => window.__game.player.grounded && window.__game.player.h > 185)

  await page.keyboard.press('KeyM')
  assert.equal(await page.isChecked('#sound'), false)

  // スマホ: 左半分で移動、右半分で見回す
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  const m = await phone.newPage()
  m.on('pageerror', (e) => errors.push(e.message))
  await m.goto(`${url}?q=low#35.65920,139.70020,300,0,0,11`)
  await m.waitForFunction(() => window.__game?.sky.ready, undefined, { timeout: 25000 })
  await m.evaluate(() => { window.__game.sky.composer.render = () => {} })
  await m.tap('#start')
  await m.waitForTimeout(800)
  const pose = () => m.evaluate(() => { const p = window.__game.player; return { lat: p.lat, heading: p.heading, h: p.h } })
  const cdp = await phone.newCDPSession(m)
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
  const swipe = async (x0, y0, x1, y1, hold) => {
    await touch('touchStart', x0, y0)
    for (let i = 1; i <= 5; i++) await touch('touchMove', x0 + ((x1 - x0) * i) / 5, y0 + ((y1 - y0) * i) / 5)
    await m.waitForTimeout(hold)
    await touch('touchEnd')
    await m.waitForTimeout(300)
  }
  const a = await pose()
  await swipe(80, 560, 80, 505, 1500)
  const b = await pose()
  assert.ok(b.lat > a.lat + 1e-5, `左半分のスワイプで前へ進む（${b.lat - a.lat}）`)
  await swipe(300, 450, 220, 450, 100)
  const c = await pose()
  assert.ok(Math.abs(c.heading - b.heading) > 3, `右半分のスワイプで向きが変わる（${c.heading - b.heading}）`)
  const up = await m.locator('#t-up').boundingBox()
  await swipe(up.x + up.width / 2, up.y + up.height / 2, up.x + up.width / 2, up.y + up.height / 2, 1200)
  assert.ok((await pose()).h > c.h + 1, '▲で上がる')
  await m.tap('#b-mode')
  assert.equal(await m.evaluate(() => window.__game.player.mode), 'walk')

  assert.deepEqual(errors, [])
  console.log('ok: 開始・着地・歩行・壁・検索・名所めぐり・模型・消音・タッチ操作')
} finally {
  await browser.close()
}
