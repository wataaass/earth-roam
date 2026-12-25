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
  assert.deepEqual(errors, [])
  console.log('ok: 開始・着地・歩行・壁・座標検索・名所めぐり')
} finally {
  await browser.close()
}
