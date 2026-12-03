# IRONYARD — スマホのブラウザで遊べる 3D FPS

夜明け前の廃工場で、押し寄せるドローン部隊を迎え撃つウェーブ制のソロ FPS です。
iPhone Safari / Android Chrome でURLを開くだけで遊べます（PC のマウス＋キーボードにも対応）。

- 公開URL（GitHub Pages）: https://rc66b94g62-crypto.github.io/mobile-fps/
- ビルド不要：`index.html` + ES Modules。Three.js r187 を importmap で CDN（jsDelivr）から読み込み
- 外部アセットなし：テクスチャ・モデル・効果音・アイコンはすべてコードで手続き生成（[CREDITS.md](CREDITS.md)）

## 遊び方

| 操作 | スマホ（横持ち） | PC |
|---|---|---|
| 移動 | 画面左側をドラッグ（触れた場所にスティックが出る） | WASD / 矢印キー |
| 視点 | 画面右側をドラッグ | マウス（クリックでポインタロック） |
| 射撃 | 右下の赤いボタン（押しっぱなしで連射。押したまま指をずらすと視点も動く） | 左クリック |
| ジャンプ | ↑ボタン | Space |
| リロード | ↻ボタン（弾切れ時は自動） | R |
| 武器切替 | 武器名ボタン（AR → SG → SN） | 1 / 2 / 3、Q、ホイール |
| スコープ | スナイパー装備中だけ出る照準ボタン（トグル） | 右クリック（押している間） |
| ポーズ | 右上の ‖ ボタン | Esc |

- 武器：VK-12（アサルトライフル・連射）／ BRK-8（ショットガン・近距離）／ LNC-50（スナイパー・スコープ）
- 敵：スカウト（速い・脆い）、トルーパー（遮蔽物を使う）、ヘビー（遅い・硬い・プラズマ弾）
- ドローンの「目」が弱点（ヘッドショット）。目が強く光ったら射撃の予兆
- ウェーブをクリアするとボーナス＋HP回復。被弾しなければHPは自然回復
- ベストスコアと設定（感度・音量・画質など）は端末に保存されます

## ローカルで動かす

```sh
python3 -m http.server 8123   # リポジトリ直下で
# http://localhost:8123/ を開く（スマホ実機なら同じLANのIPで）
```

URL パラメータ（デバッグ用）: `?seed=7`（乱数固定） `?q=high|medium|low`（初期画質を強制）

## テスト（Playwright）

```sh
node tools/playtest.mjs --scenario play --out ./shots            # スマホ横画面(844x390)で一通りプレイ
node tools/playtest.mjs --scenario multitouch --out ./shots      # 3本指同時（移動+視点+射撃）
node tools/playtest.mjs --scenario combat --out ./shots          # 自動照準ボットで3ウェーブ
node tools/playtest.mjs --scenario desktop --desktop --viewport 1280x720 --out ./shots
node tools/playtest.mjs --scenario perf --query "seed=7&q=high" --out ./shots
```

シナリオ: `smoke` `play` `multitouch` `combat` `drones` `vm` `ui` `desktop` `perf` `arena`。
CDN に繋がらない環境では `--three <three の npm パッケージのパス>` でローカルに差し替えます。
ゲームは `window.render_game_to_text()`（状態JSON）と `window.advanceTime(ms)`（決定的なステップ実行）を公開しています。

## 構成

```
index.html            HUD / タッチUI / 各画面のDOM、importmap
css/style.css         UI（セーフエリア対応、横向き案内）
js/main.js            起動・画面遷移・設定UI・テスト用フック
js/config.js          プレイヤー・武器・敵・ウェーブの調整値
js/core/              入力（Pointer Events マルチタッチ / Pointer Lock）、合成音声、乱数、保存
js/world/             手続きテクスチャ、ジオメトリ結合、衝突判定、ライトベイク、アリーナ＋ナビグラフ
js/render/pipeline.js HDR レンダーターゲット＋ブルーム＋最終合成（ACES/グレーディング/被弾演出）、画質レベル
js/game/              ゲーム本体、プレイヤー、武器＋ビューモデル、敵AI、ウェーブ、HUD、エフェクト
tools/                Playwright テストループ、アイコン生成
```

## 性能の計測（スマホで数字を見る）
- 設定 →「計測」の「表示」をオン：プレイ中に fps・フレーム時間・ドローコール・三角形数・メモリ推定・画質段階・1分ごとの平均fps を表示
- 設定 →「性能テスト（約35秒）」（タイトル画面から）：固定視点で画質や機能を切り替えて計測し、表で表示。「結果をコピー」で文字として貼り付けできます
- URL に `?debug=1` を付けると計測表示がオン、`?bench=1` で起動直後に性能テスト

## 見た目の切り替え（比較用）
- 通常：写真ベースの素材（Poly Haven・CC0）と夕暮れの空
- `?look=classic`：以前のコード生成の素材と空
- `?tm=aces` / `?tm=agx` / `?tm=neutral`：トーンマッピングの方式（通常は neutral）
- `?lm=0`：焼き込みライトマップを使わず、以前の頂点ライティングにする

## ライトマップの焼き直し（アリーナの形を変えたとき）
ライトマップは形状のハッシュと一緒に保存しているので、形を変えると自動で頂点ライティングに戻ります（計測表示に「照明 頂点(ライトマップ不一致)」と出ます）。焼き直す手順:
```
python3 -m http.server 8123
node tools/playtest.mjs --scenario lmexport --dump /tmp/lm/scene.json
pip install bpy        # Blender を Python モジュールとして（作業環境のみ）
python -I tools/bake-lightmap.py --scene /tmp/lm/scene.json --hdr <qwantani_dusk_2_puresky_4k.hdr> --out assets --samples 512 --lamp-gain 0.8
```
4コアCPUで約13分。HDRI は `tools/fetch-assets.py --raw` のキャッシュにあります。
