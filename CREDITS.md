# CREDITS

## ライブラリ

- **three.js r187** — MIT License — https://threejs.org/
  実行時に jsDelivr CDN（`https://cdn.jsdelivr.net/npm/three@0.187.0/`）から読み込みます。リポジトリには同梱していません。

## アセット

**外部のアセット（画像・3Dモデル・音声・フォント）は使用していません。**
開発環境から Kenney / Quaternius / Poly Haven 等のアセット配布サイトに接続できなかったため、すべてをコードで生成しています。

| 種類 | 生成方法 | ファイル |
|---|---|---|
| テクスチャ（コンクリート・地面・コンテナ・金属・木箱、法線/ORMマップ、弾痕デカール） | Canvas 2D + ノイズ関数で起動時に生成 | `js/world/textures.js` |
| アリーナ・小物・銃・腕・ドローン | Three.js のプリミティブを結合したジオメトリ（頂点カラー） | `js/world/arena.js`, `js/game/viewmodel.js`, `js/game/enemies.js` |
| 照明 | 頂点ごとのライトベイク（ランプ光＋AO＋日照） | `js/world/bake.js` |
| 空・光の筋・マズルフラッシュ・パーティクル | GLSL シェーダー | 各ファイル |
| 効果音・環境音 | JavaScript の DSP（ノイズ・フィルタ・エンベロープ）で AudioBuffer を合成 | `js/core/audio.js` |
| アプリアイコン | Canvas 2D で描画（`node tools/make-icons.mjs`） | `icons/` |
| フォント | OS 標準フォント（Hiragino / Noto Sans JP / Segoe UI など）を CSS で指定。Webフォントの読み込みなし | `css/style.css` |
