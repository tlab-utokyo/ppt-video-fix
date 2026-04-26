# ppt-video-fix

PowerPointで再生途中に止まる動画を、ブラウザ内で診断 → 再エンコードする web ツール。

🌐 **Live**: https://tlab-utokyo.github.io/ppt-video-fix/

## 特徴

- **ブラウザ完結** — 動画ファイルはサーバーに送信されません ([ffmpeg.wasm](https://ffmpegwasm.netlify.app/) で全部ローカル処理)
- **インストール不要** — URL一発、Windows / Mac / iPad どこでも動く
- **診断 + 自動変換** — 映像/音声コーデック・faststart・解像度・ビットレートをチェックし、`H.264 + AAC + faststart` に変換
- **品質プリセット** — 高画質 / PPT推奨 / 軽量 から選択
- **倍速変更** — 1.0〜6.0倍 (小数点1桁、音程は維持)

## 使い方

1. https://tlab-utokyo.github.io/ppt-video-fix/ を開く
2. 動画ファイルをドラッグ&ドロップ (または「ファイルを選択」)
3. 診断結果を確認
4. 品質と速度を選んで「変換開始」
5. 完成したら「ダウンロード」

## 品質プリセット

| プリセット | 解像度 | CRF | preset | 用途 |
|---|---|---|---|---|
| 高画質 | 元のまま | 23 | medium | 配布・アーカイブ |
| **PPT推奨 ★** | 最大1920×1080 | 26 | slow | 画面投影 |
| 軽量 | 最大1280×720 | 28 | slow | メール添付 |

`max` 指定なので、元動画より高解像度にはなりません (アップスケールしない)。

## 注意事項

- **推奨ファイルサイズ: 500MB以下** — 超過するとブラウザのメモリ制限でクラッシュする可能性
- **初回ロード約30MB** — ffmpeg.wasm をダウンロードするため (キャッシュされるので2回目以降は速い)
- **ネイティブの数倍遅い** — WebAssemblyでシングルスレッド動作 (ネイティブ ffmpeg の 2〜5倍時間)
- **対応形式**: MP4 / MOV / WebM / MKV / AVI など主要なコンテナ
- **音声品質**: 4倍以上の倍速変更では `atempo` フィルタ特有のアーティファクトが目立ちます

## デスクトップ版

ファイルサイズが大きい・速度が必要な場合は、ローカルのバッチ処理ツールも別途あります (Windows / Python + ffmpeg portable)。詳細は社内連絡。

## 開発

ビルド不要 (vanilla JS + ESM)。ローカルで開く場合は静的サーバー経由で:

```bash
python -m http.server 8000
# → http://localhost:8000
```

`file://` スキームでは ffmpeg.wasm の動的ロードが CORS で失敗するため、必ず HTTP サーバー経由で開くこと。

### ファイル構成

```
ppt-video-fix/
├── index.html      # UI
├── app.js          # ロジック (ffmpeg.wasm 呼び出し、診断、変換)
├── style.css       # スタイル
├── .nojekyll       # GitHub Pages で _ で始まるファイルも配信
└── README.md
```

### 依存ライブラリ

CDN経由で動的ロード (バージョン固定):
- `@ffmpeg/ffmpeg@0.12.15`
- `@ffmpeg/util@0.12.2`
- `@ffmpeg/core@0.12.10` (シングルスレッド版)

## ライセンス

MIT (このリポジトリのコード)。
ffmpeg.wasm は LGPL/GPL — 詳細は https://ffmpegwasm.netlify.app/ 参照。
