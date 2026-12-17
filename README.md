# Hair Gloss Lab v0.9.1

Browser-only exploratory PSD / Differential Box Counting comparison. Media never leave the browser. No runtime dependencies, build step or external scripts.

## Use
Serve this directory (`python3 -m http.server 8000`) or use GitHub Pages. Select multiple images/videos, choose a source, then register its image/current video frame in each scene. Native video controls support playback and seeking. Choose 2–9 scenes, independent names and square pointer/touch ROIs. Reducing the count retains hidden scenes in memory; reload clears all media. “次と入れ替え” swaps complete scenes. “削除” clears the selected scene. Analyze again after changing ROI or resolution. Unassigned scenes are skipped. Default ROI is the centered maximal square; minimum side is 5 original pixels. Coordinates are in the decoded source image, including browser orientation handling.

Monochrome display defaults ON; OFF retains color display only. Both modes analyze the same scalar Rec.709 encoded-RGB luma, not RGB channels or radiometrically linear luminance. Transparent images are composited on white. Canvas resizes the square to 128, 256 or 512 pixels; each value is rounded to 8bit using 0.2126R+0.7152G+0.0722B, then divided by 255. Exported RGB PNG has identical grayscale channels and is the authoritative analysis input. Browser resizing/color management may vary; use the exported PNG for numerical comparisons.

## PSD definition
Subtract the unwindowed mean, apply separable symmetric Hann w(j)=0.5−0.5 cos(2πj/(N−1)), then unnormalized forward 2D FFT. Power is |FFT|² without window-energy or N normalization. Radial bins use floor(sqrt(kx²+ky²)), wrapped FFT indices, and arithmetic mean power per bin, for radius 2 through N/2−1. Frequency is bin radius/N cycles per resized pixel. Fit log10(power) vs log10(frequency), inclusively 4/N to 0.25; β is negative slope. Zero-power bins are excluded, not replaced by an arbitrary floor. Fewer than two usable points gives null β/R². Constant-response R² is undefined (null). Fits use ordinary least squares.

## DBC definition
Based on the differential box-counting approach of Sarkar & Chaudhuri, “An efficient differential box-counting approach to compute fractal dimension of image”, IEEE Transactions on Systems, Man, and Cybernetics 24(1), 115–120 (1994). This implementation specifies a normalized-height variant: square spatial boxes s=2,4,…,N/4; normalized luminance height bins h=s/N; count floor(max/h)−floor(min/h)+1 in each spatial box. Endpoint luminance 1 is assigned floor(1/h), with no clamping. Sum counts to N(r), r=s/N. Sizes divide N exactly, so no partial boundary boxes or padding. Fit all scales log10 N(r) vs log10(1/r); slope is D. This explicit variant should not be assumed identical to all published DBC variants.

## Export and verification
Summary, PSD and DBC CSV include scene ID/name, source filename, video time, ROI coordinates and resolution. Curve CSV includes fit membership. JSON includes all log-space data, fits, ranges and algorithm parameters. ROI PNG and comparison graph PNG are available separately and as multiple-file downloads. Browsers may require permission for multiple downloads; individual ROI buttons are available. ZIP export is not implemented.

Run `node --check app.js`, `node --check analysis.js`, `node validation/test.cjs`. Artificial-image tests check constant-image D=2, undefined constant PSD, sinusoidal peak and impulse FFT at all supported resolutions. These are limited known-property checks, not proof of research validity.

MATLAB: `out = validate_roi('A_roi.png')` in `validation/` uses MATLAB fft2 and polyfit independently. Compare its power/count tables and fits with exported CSV/JSON. MATLAB execution and cross-language agreement have **not** been verified. Agreement testing is distinct from known-property validity testing. Metrics are not direct measures of perceived gloss.

## Tested in this cloud session
Chromium desktop and 390×844 mobile viewport: image decode, registration, 2/9-scene analysis and JSON download. Chromium: H.264 MP4 decode, seek/capture, mouse ROI, CSV and ROI PNG download. Syntax and artificial-image unit tests pass. Actual iPhone/Safari, HEIC/MOV codec behavior, physical touch gestures and graph PNG downloads are not verified. Unsupported media show a conversion suggestion. No production inference validation has been performed.

## Deployment
GitHub Pages: main branch, root directory. Public URL: https://kkodamalab.github.io/hair-gloss-lab/

## 輝度・ハイライト解析

画像または動画フレームを登録し、対象のROIを設定して「全シーンを解析」を押します。
単一正方形モードでは正方形（未指定時は中央最大正方形）と既存マスクの共通部分を使います。
マスクがなければ正方形全体を使います。通常・時系列とも他の2モードでは毛髪マスク全体を使います。
元フレーム上で集計するため、PSD用の拡縮、パッチの重複、マスク外補間、表示色は影響しません。
「抽出領域を表示」で表示色と不透明度を確認できます。マスク編集中は編集表示が優先されます。

- 各画素の輝度 Y = round(0.2126R + 0.7152G + 0.0722B)。8ビットのまま、マスク内の0も含めて平均と母標準偏差を求めます。
- 上下それぞれ k = max(1, ceil(N × p / 100)) 画素の平均を H、D とします。初期値は各10%。256階調の度数で順位を求め、同順位では暗部は行優先の先頭、ハイライトは末尾から選びます。画素数が少なく抽出が重なる場合は注意を表示します。
- HD Ratio = H / D、HD Difference = H − D、Michelson Contrast = (H − D) / (H + D)。分母0と空ROIはNA（CSVは空欄）。面積率は独立した閾値 T（初期180）に対する 100 × count(Y ≥ T) / N です。
- 各シーンのヒストグラムは共通軸で青が暗部、灰が中間、赤がハイライト、白線が平均、黄破線がTです。0と255の割合は露出確認用です。
- summary CSVには丸め前の値、抽出設定、境界輝度、画素数、対象範囲と注意事項を記録します。パッチCSVでも輝度列はシーン単位です。動画時系列CSVには動画解析実行時点の設定と各フレームの値を記録します。

[前田ら（1992）](https://doi.org/10.5107/sccj.25.215) の考え方を参考にした独自の簡易指標です。
近傍暗部を特定する原著の方法とは異なり、官能評価との対応は未検証です。自動判定や総合スコア化は行いません。
人工画像テストはリポジトリ直下で `node tests/luminance.test.cjs` を実行します。

## v0.9.1 動画フレームのグリッド補正

1. フレーム抽出後、サムネイルを開き、右側の「手動補正」で「グリッド」（初期設定）を選びます。
2. 「マスをON/OFF」では通常シーンと同じく選択画素が半分未満なら追加、半分以上なら削除します。「追加」「削除」で操作を固定することもできます。緑の実線が全選択、黄の破線が一部選択、赤の破線が未選択です。
3. クリックで1マス、ドラッグで連続して編集します。ドラッグ中は最初の操作を維持し、同じマスは1回だけ処理します。右端・下端の端数も画像内の部分だけ補正できます。
4. サイズは元画像上の32・64・128 px（初期64）です。解析のパッチサイズとは独立しています。「グリッド表示」を外すと線だけを隠せます。サイズや表示の変更でマスクは変わりません。
5. 細部は「ブラシ」に切り替え、追加・削除と半径を選びます。両方式で同じマスクを編集し、ドラッグ1回を1操作としてUndo・Redoできます。設定は次のフレームに引き継ぎ、履歴はフレームごとに保持します。
6. 確認後「全フレームを解析」を実行します。編集用の線は解析や保存画像に入りません。v0.9で保存したプロジェクトも読み込めます。

## v0.9 動画時系列解析

1. 「入力」で動画を選択します。通常シーンへの登録は不要です。プレイヤーをシークしてA・Bを設定するか、秒を直接入力します。
2. A–B等分は両端を含む2〜120点（初期20）。時刻は A + (B − A) × i / (N − 1) です。一定時間間隔では端数があればBを末尾に追加します。シーク精度はデコーダーに依存します。フレーム提示時刻はブラウザから取得できた場合だけ記録し、画素ハッシュまたは提示時刻の一致を重複候補とします。
3. 「フレーム抽出・自動ROI生成」で全フレームを保持します。別の動画・区間・点数を指定しても、再抽出を確定するまでは以前の作業を保持します。
4. サムネイルか「ROI確認・修正」で拡大します。グリッド、追加・削除ブラシ、Undo/Redo（各30操作）、前後からのコピーを使えます。自動抽出は従来の閾値で開始し、再抽出では入力した輝度未満から領域を求めます。再抽出は比較基準の自動マスクも更新します。コピー先の自動マスクはそのままです。編集後は「確認して次へ」で進みます。左右キーで確認せずに移動できます。
5. 共通の「時系列ROI」を選択します。既定の複数パッチとマスク探索では補正済みマスクを使用します。正方形では「正方形を描く」か一辺を入力し、サイズを全画像に適用して固定後、移動ツールで位置を合わせます。通常シーン同様、単一ROIのPSD・DBCは正方形全体、輝度はマスクとの共通部分、形状はマスク全体を使用します。
6. 「全フレームを解析」で現在の領域を使用します。未確認のまま実行することもできます。通常シーンとパッチ・輝度などの設定を共用します。解析後の編集は該当フレーム、解析条件変更は全フレームの結果を無効化します。除外はチェックを外し任意で理由を入力します。欠測点は補間しません。グラフ上の点で編集に戻れます。
7. 時系列CSVはUTF-8 BOM付きです。既存の time が指定秒（video_time_sec）、status が解析状態（analysis_status）に相当します。frame_index と copied_from_frame は1始まりです。マスクの増減は直近の自動マスクとの画素差です。除外、未解析、再解析待ちでは監査用の情報を残し測定値を空欄にします。抽出画像・確認用・二値マスク・解析ROIは個別PNGまたは一括ZIPで保存できます。マスク方式のROI画像は領域外を黒にした確認用で、黒をPSD入力には加えません。正方形方式は解析解像度のモノクロROIを保存します。

### 中断と再開

作業状態はブラウザのメモリ内です。ページを閉じる前に「作業プロジェクト保存」を使用してください。「作業プロジェクト読込」で、元動画なしで再編集・再解析できます。プロジェクトZIPには元フレームPNG、1ビット単位の自動・最終マスクと履歴、動画識別情報・設定・状態・結果のJSONを含みます。通常シーンは保存対象外です。読込時に共用設定を復元するため、通常シーンの解析は再実行してください。自分で保存した信頼できるZIPを再圧縮せずに使ってください。画像を含む無暗号化ファイルは研究データと同じ基準で保管してください。

全処理はブラウザ内で実行します。元解像度のまま処理し、20枚のフルHD画像と基本マスクだけで約237 MiB、別途デコード・履歴・出力用のメモリを消費します。ZIPは無圧縮格納、4 GiB未満です。大きな動画では点数を減らしてください。

### 検証

`node tests/series.test.cjs` でサンプリング、マスク差分、独立コピー、履歴を検証します。
PythonのPlaywright・Pillow、Chromium、FFmpegを用意し、ローカル配信中に
`python tests/browser_series.py http://127.0.0.1:8000/` を実行します。環境変数 BASELINE_URL にv0.8.0の別サーバーを指定すれば回帰比較、V09_URL にv0.9.0の別サーバーを指定すれば同一マスクの解析値と旧プロジェクト読込の確認、FULL_HD=1 で1920×1080の負荷確認を行います。テスト映像は一時ディレクトリに生成されます。
