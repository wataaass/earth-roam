# Earth Roam

@DECISIONS.md

UE5 版は `ue5/` で進める。作業前に `ue5/PLAN.md` の「現在地」を読み、終わったら書き換える

- 確認: `npm run check`（型・文法・単体テスト・ビルド）
- 操作の流れ: `npm run build && npm run preview` を動かし、別の端末で `npm run test:e2e`。
  Playwright の場所が違うときは `PLAYWRIGHT=<パス>` を渡す
- 依存の追加は `npm install --legacy-peer-deps`（大気ライブラリが使わない React を要求するため）
- three は postprocessing の対応範囲（0.188 未満）に固定している
- `src/world/geo.ts`・`city-build.ts`・`src/game/player.ts` は描画に依存させない（単体テストのため）
- 写真や地図のデータを足すときは、利用条件を確かめて `src/world/sources.ts` に出典を書く
- URL の `#緯度,経度,標高,向き,上下,時刻` で場所を、`?auto&q=low` で開始画面の省略と画質を指定できる
