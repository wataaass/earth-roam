# Earth Roam

地球上のどこへでも飛んで、降りて、歩けるブラウザゲーム。航空写真・標高・建物の形といった公開データから、遊ぶ人のブラウザの中で世界を組み立てます。

![夕方の東京](docs/tokyo.jpg)
![ゴールデンゲートブリッジ](public/ogp.jpg)

## 制作情報
- 制作期間: 2026-12-25 〜 （制作中）
- 使った AI ツール: Claude Code
- AI の役割と自分の役割:（自分: 遊びの方針、場所選び、操作感の判断 / AI: 設計案、実装、テスト）

## 使い方
```bash
npm install --legacy-peer-deps
npm run dev
```

| 操作 | 内容 |
| --- | --- |
| クリック → マウス | 見回す（Esc で解除） |
| W A S D | 移動 |
| Space / Q | 上がる / 下がる（歩行中の Space はジャンプ） |
| Shift | 速く動く |
| ホイール | 飛ぶ速さを変える |
| F | 飛ぶ・歩くの切り替え |
| M | 音を消す・出す |
| H | 画面の表示を消す |

スマホでは、画面の左側で移動、右側で見回し、▲▼で上下します。

動きが重いときは解像度が自動で下がります。それでも重ければ、設定で画質を「軽い」にしてください。

### 確認
```bash
npm run check
```
型チェック・文法チェック・単体テスト・ビルドをまとめて実行します。

実際のブラウザで操作の流れを試すときは、`npm run preview` を動かしたまま `npm run test:e2e` を実行します（Playwright が別途必要です）。

### 公開
`main` に push すると、GitHub Actions が GitHub Pages へ配信します。最初の1回だけ、リポジトリの Settings → Pages で Source を「GitHub Actions」にしてください。

## 使っている技術
- TypeScript、Vite、Three.js（WebGL2）
- 大気と空の色: [@takram/three-atmosphere](https://github.com/takram-design-engineering/three-geospatial)
- 後処理: postprocessing
- 地図データの読み取り: @mapbox/vector-tile、earcut
- テスト: Vitest、Playwright

## 仕組み
1. **地形**: 近いほど細かいタイルに分割し、標高データで凹凸をつけて航空写真を貼る（`src/world/terrain.ts`）
2. **街**: OpenStreetMap の建物の形と高さから、壁・窓・屋根を作る。木は、航空写真で緑に写っている所に植える（`src/world/city.worker.ts`）
3. **道路**: 足元の数百mだけ、白線や横断歩道まで描いた細かい絵を航空写真に重ねる（`src/world/roads.ts`）
4. **名所の模型**: 東京タワー、姫路城、宮島の大鳥居、エッフェル塔、モン・サン・ミシェル、ゴールデンゲートブリッジ、ギザのピラミッドは、寸法から組み立てる（`src/world/landmarks.ts`）
5. **精度**: 地球サイズの座標は GPU の精度では震えるので、描画の原点をプレイヤーの近くへ移し続ける（`src/world/frame.ts`）

## 見た目が場所によって違う理由
自由に使える写真の細かさが、国によって違います。
- **細かい**: 日本、アメリカ、フランス、スイス、スペイン、オランダ、オーストリア
- **粗い**: それ以外の地域（1画素が約10m の衛星写真。地上では近くの模様を計算で補う）

建物は OpenStreetMap の登録に沿って出るので、未登録の地域では少なくなります。模型を用意した名所のほかは、塔や寺社も箱の組み合わせになります。

## 設計上の判断
- 写真並みの画質は今後の Unreal Engine 5 版で追い、ブラウザ版は軽さを優先する。多くの人にすぐ遊んでもらうため
- Google の実写3D は使わない。無料枠が月1,000回で、保存して使うことも規約で禁止されているため
- 季節は春分に固定する。実際の日付だと、冬の高緯度が一日中暗くなるため

詳しくは [DECISIONS.md](DECISIONS.md) を参照してください。

## データの出典
© OpenStreetMap contributors / OpenFreeMap © OpenMapTiles / Sentinel-2 cloudless by EOX (Contains modified Copernicus Sentinel data 2016 & 2017) / 国土地理院（シームレス空中写真・標高タイル） / USGS The National Map / IGN-F Géoplateforme / swisstopo / PDOK / basemap.at / PNOA © IGN España / Mapzen Terrain Tiles / 場所の検索: Nominatim

各データの利用条件は `src/world/sources.ts` のリンク先にあります。
