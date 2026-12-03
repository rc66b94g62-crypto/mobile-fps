# CREDITS

## ライブラリ

- **three.js r187** — MIT License — https://threejs.org/
  実行時に jsDelivr CDN（`https://cdn.jsdelivr.net/npm/three@0.187.0/`）から読み込みます。リポジトリには同梱していません。

## アセット

### 外部アセット（Poly Haven・すべて CC0 1.0）
CC0（パブリックドメイン相当）のため、商用利用可・クレジット表記は不要ですが、記録として掲載します。
`tools/fetch-assets.py` で取得し、明るさの校正・縮小・JPEG化をしたものを `assets/` に置いています（URL に `?look=classic` を付けると使わない元の見た目になります）。

| 用途 | 素材 | 作者 | URL |
|---|---|---|---|
| 地面 | Asphalt 02 | Rob Tuytel | https://polyhaven.com/a/asphalt_02 |
| 壁・台座 | Concrete Wall 008 | Dario Barresi, Charlotte Baglioni | https://polyhaven.com/a/concrete_wall_008 |
| コンテナ | Container Side | Dimitrios Savva | https://polyhaven.com/a/container_side |
| 鉄骨・手すり | Metal Plate 02 | Rob Tuytel | https://polyhaven.com/a/metal_plate_02 |
| 木箱 | Wood Planks Grey | Rob Tuytel | https://polyhaven.com/a/wood_planks_grey |
| 空・環境光（HDRI） | Qwantani Dusk 2 (Pure Sky) | Greg Zaal, Jarod Guest | https://polyhaven.com/a/qwantani_dusk_2_puresky |

ライセンス: https://polyhaven.com/license （CC0 1.0）

### コードで生成しているもの
| 種類 | 生成方法 | ファイル |
|---|---|---|
| テクスチャ（`?look=classic` 時と取得失敗時の代替、ペイント・弾痕デカール） | 型付き配列＋ノイズ関数で起動時に生成 | `js/world/textures.js` |
| アリーナ・小物・銃・腕・ドローン | Three.js のプリミティブを結合したジオメトリ（頂点カラー） | `js/world/arena.js`, `js/game/viewmodel.js`, `js/game/enemies.js` |
| 照明（通常） | Blender（Cycles）で焼いたライトマップ画像 `assets/lightmap/arena.jpg`。空は上記 Poly Haven の HDRI、光源・形状はこのゲームのもの。UV配置は `js/world/lightmap.js`、焼き込みは `tools/bake-lightmap.py` | `assets/lightmap/` |
| 照明（`?lm=0`・`?look=classic`・形状が変わった時の代替） | 頂点ごとのライトベイク（ランプ光＋AO＋日照） | `js/world/bake.js` |
| 光の筋・マズルフラッシュ・パーティクル（`?look=classic` 時は空も） | GLSL シェーダー | 各ファイル |
| 効果音・環境音 | JavaScript の DSP（ノイズ・フィルタ・エンベロープ）で AudioBuffer を合成 | `js/core/audio.js` |
| アプリアイコン | Canvas 2D で描画（`node tools/make-icons.mjs`） | `icons/` |
| フォント | OS 標準フォント（Hiragino / Noto Sans JP / Segoe UI など）を CSS で指定。Webフォントの読み込みなし | `css/style.css` |

### 制作ツール
- Blender 5.3（GPL）を Python モジュール（PyPI の `bpy`）として作業環境でのみ使用し、ライトマップを焼き込み。Blender で作った画像は制作者のもので、GPL はかからない（https://www.blender.org/about/license/ ）。ゲームには Blender のコードは含まれない。

### トーンマッピング
- Khronos PBR Neutral / AgX の GLSL は three.js r187（MIT）の実装を写したもの（`js/render/pipeline.js`）
