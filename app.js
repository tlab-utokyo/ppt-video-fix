// PPT動画修復ツール (web版)
// ffmpeg.wasm v0.12 を使ってブラウザ内で動画を診断・変換する。
// 全てクライアントサイドで完結 (アップロード・サーバー処理一切なし)。

import { FFmpeg } from "https://unpkg.com/@ffmpeg/ffmpeg@0.12.15/dist/esm/index.js";
import { toBlobURL } from "https://unpkg.com/@ffmpeg/util@0.12.2/dist/esm/index.js";

const CORE_BASE = "https://unpkg.com/@ffmpeg/core@0.12.10/dist/umd";

const QUALITY_PRESETS = {
  high:  { name: "高画質",   maxH: null, crf: 23, preset: "medium" },
  ppt:   { name: "PPT推奨",  maxH: 1080, crf: 26, preset: "slow"   },
  light: { name: "軽量",     maxH: 720,  crf: 28, preset: "slow"   },
};

const VIDEO_OK = new Set(["h264"]);
const AUDIO_OK = new Set(["aac"]);
const PIX_FMT_OK = "yuv420p";
const BITRATE_WARN = 4_000_000;

let ffmpeg = null;
let logBuffer = [];
let currentFile = null;
let currentDiag = null;

// ---------- ffmpeg.wasm ロード ----------

async function ensureFFmpeg(onLoadingMsg) {
  if (ffmpeg) return ffmpeg;
  onLoadingMsg("ffmpeg.wasm をダウンロード中... (初回のみ約30MB)");
  ffmpeg = new FFmpeg();
  ffmpeg.on("log", ({ message }) => logBuffer.push(message));
  await ffmpeg.load({
    coreURL: await toBlobURL(`${CORE_BASE}/ffmpeg-core.js`, "text/javascript"),
    wasmURL: await toBlobURL(`${CORE_BASE}/ffmpeg-core.wasm`, "application/wasm"),
  });
  return ffmpeg;
}

// ---------- 診断 ----------

function findBytes(uint8, ascii) {
  const target = new TextEncoder().encode(ascii);
  outer: for (let i = 0; i <= uint8.length - target.length; i++) {
    for (let j = 0; j < target.length; j++) {
      if (uint8[i + j] !== target[j]) continue outer;
    }
    return i;
  }
  return -1;
}

function detectFaststart(arrayBuffer) {
  const head = new Uint8Array(arrayBuffer, 0, Math.min(65536, arrayBuffer.byteLength));
  const moov = findBytes(head, "moov");
  const mdat = findBytes(head, "mdat");
  if (moov === -1) return false;
  if (mdat === -1) return true;
  return moov < mdat;
}

function parseFFmpegLog(log) {
  // Stream #0:0[0x1](und): Video: h264 (Constrained Baseline) ..., yuv420p, 1280x720 ...
  const v = log.match(/Stream\s+#\d+:\d+[^\n]*Video:\s+(\w+)[^\n]*?(?:,\s*(yuv\w+))?[^\n]*?(\d{2,5})x(\d{2,5})/);
  const a = log.match(/Stream\s+#\d+:\d+[^\n]*Audio:\s+(\w+)/);
  const d = log.match(/Duration:\s+(\d+):(\d+):(\d+\.\d+)/);
  const b = log.match(/bitrate:\s+(\d+)\s+kb\/s/);
  return {
    videoCodec: v?.[1] ?? null,
    pixFmt:     v?.[2] ?? null,
    width:      v ? parseInt(v[3], 10) : 0,
    height:     v ? parseInt(v[4], 10) : 0,
    audioCodec: a?.[1] ?? null,
    duration:   d ? (+d[1]) * 3600 + (+d[2]) * 60 + parseFloat(d[3]) : 0,
    bitrate:    b ? parseInt(b[1], 10) * 1000 : 0,
  };
}

async function diagnose(file, onLoadingMsg) {
  const ff = await ensureFFmpeg(onLoadingMsg);
  onLoadingMsg("ファイルを読み込み中...");
  const buf = await file.arrayBuffer();
  const u8  = new Uint8Array(buf);
  const faststart = detectFaststart(buf);

  onLoadingMsg("診断中...");
  await ff.writeFile("input", u8);
  logBuffer = [];
  try {
    // -i だけだと exit code 非0 だがメタデータはログに出る
    await ff.exec(["-i", "input", "-f", "null", "-"]);
  } catch (_) { /* expected for some inputs */ }
  const log = logBuffer.join("\n");
  const parsed = parseFFmpegLog(log);
  return { ...parsed, faststart };
}

// ---------- 表描画 ----------

function renderDiagnosis(diag) {
  const mark = (s) => `<td class="${s.toLowerCase()}">${s}</td>`;
  const rows = [
    ["映像コーデック",  diag.videoCodec || "(なし)",       VIDEO_OK.has(diag.videoCodec) ? "OK" : "NG", "h264"],
    ["音声コーデック",  diag.audioCodec || "(なし)",       !diag.audioCodec || AUDIO_OK.has(diag.audioCodec) ? "OK" : "NG", "aac"],
    ["pixel format",   diag.pixFmt || "-",                  !diag.pixFmt || diag.pixFmt === PIX_FMT_OK ? "OK" : "NG", PIX_FMT_OK],
    ["faststart",      diag.faststart ? "あり" : "なし",   diag.faststart ? "OK" : "NG", "あり"],
    ["解像度",          diag.width ? `${diag.width}×${diag.height}` : "-", "OK", "-"],
    ["長さ(秒)",        diag.duration ? diag.duration.toFixed(1) : "-",  "OK", "-"],
    ["ビットレート(bps)", diag.bitrate ? diag.bitrate.toLocaleString() : "-", diag.bitrate > BITRATE_WARN ? "WARN" : "OK", `〜${BITRATE_WARN.toLocaleString()}`],
  ];
  const tbl = document.getElementById("diagtable");
  tbl.innerHTML =
    `<thead><tr><th>項目</th><th>現在値</th><th>判定</th><th>推奨</th></tr></thead>` +
    `<tbody>` + rows.map(r => `<tr><td>${r[0]}</td><td>${r[1]}</td>${mark(r[2])}<td>${r[3]}</td></tr>`).join("") + `</tbody>`;
}

// ---------- 変換 ----------

function buildAtempoChain(speed) {
  const parts = [];
  let r = speed;
  while (r > 2.0) { parts.push("atempo=2.0"); r /= 2.0; }
  while (r < 0.5) { parts.push("atempo=0.5"); r /= 0.5; }
  parts.push(`atempo=${r.toFixed(4)}`);
  return parts.join(",");
}

function buildFilters(preset, speed, srcHeight) {
  const vf = [];
  const af = [];
  if (preset.maxH && srcHeight && srcHeight > preset.maxH) {
    vf.push(`scale=-2:${preset.maxH}`);
  }
  if (speed !== 1.0) {
    vf.push(`setpts=PTS/${speed}`);
    af.push(buildAtempoChain(speed));
  }
  return [vf.join(","), af.join(",")];
}

function suffixFor(quality, speed) {
  const parts = ["ppt"];
  if (quality !== "ppt") parts.push(quality);
  if (speed !== 1.0) {
    const s = Number.isInteger(speed) ? `${speed}x` : `${speed}x`;
    parts.push(s);
  }
  return parts.join("_");
}

async function convert() {
  const quality = document.querySelector('input[name="quality"]:checked').value;
  const rawSpeed = parseFloat(document.getElementById("speed").value) || 1.0;
  const speed = Math.round(Math.max(1.0, Math.min(6.0, rawSpeed)) * 10) / 10;
  const preset = QUALITY_PRESETS[quality];
  const [vf, af] = buildFilters(preset, speed, currentDiag.height);

  const ff = await ensureFFmpeg(setLoading);

  // input は diagnose 時点で書き込み済みのはずだが、念のため確認
  try { await ff.readFile("input"); }
  catch {
    await ff.writeFile("input", new Uint8Array(await currentFile.arrayBuffer()));
  }

  const args = ["-y", "-i", "input"];
  if (vf) args.push("-vf", vf);
  if (af) args.push("-af", af);
  args.push(
    "-c:v", "libx264", "-preset", preset.preset, "-crf", String(preset.crf),
    "-pix_fmt", PIX_FMT_OK,
    "-c:a", "aac", "-b:a", "128k",
    "-movflags", "+faststart",
    "output.mp4",
  );

  showSection("progressSection");
  setProgress(0);

  const effectiveDur = (currentDiag.duration || 1) / speed;
  const startedAt = performance.now();
  ff.on("progress", ({ time }) => {
    // ffmpeg.wasm v0.12: time は microseconds
    const sec = time / 1_000_000;
    const pct = Math.max(0, Math.min(100, sec / effectiveDur * 100));
    const elapsed = (performance.now() - startedAt) / 1000;
    const eta = pct > 0.5 ? elapsed * (100 - pct) / pct : 0;
    setProgress(pct, elapsed, eta);
  });

  logBuffer = [];
  await ff.exec(args);

  const data = await ff.readFile("output.mp4");
  const outBlob = new Blob([data.buffer], { type: "video/mp4" });

  const baseName = currentFile.name.replace(/\.[^.]+$/, "");
  const outName = `${baseName}_${suffixFor(quality, speed)}.mp4`;

  const inMB  = (currentFile.size / 1024 / 1024).toFixed(1);
  const outMB = (outBlob.size      / 1024 / 1024).toFixed(1);

  document.getElementById("sizeinfo").textContent =
    `${currentFile.name} (${inMB} MB) → ${outName} (${outMB} MB)`;
  const dl = document.getElementById("download");
  dl.href = URL.createObjectURL(outBlob);
  dl.download = outName;
  dl.textContent = `${outName} をダウンロード`;

  // クリーンアップ
  try { await ff.deleteFile("output.mp4"); } catch {}
  showSection("resultSection");
}

// ---------- 画面遷移 ----------

const SECTIONS = ["dropSection", "loadingSection", "diagSection", "settingsSection",
                  "progressSection", "resultSection", "errorSection"];

function showSection(...names) {
  for (const id of SECTIONS) {
    document.getElementById(id).classList.toggle("hidden", !names.includes(id));
  }
}

function setLoading(msg) {
  showSection("loadingSection");
  document.getElementById("loadingText").textContent = msg;
}

function fmtHMS(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

function setProgress(pct, elapsed = 0, eta = 0) {
  const pb = document.getElementById("progressbar");
  pb.value = pct;
  const txt = document.getElementById("progresstext");
  if (elapsed > 0) {
    txt.textContent = `${pct.toFixed(1)}%   経過 ${fmtHMS(elapsed)}   残り ${fmtHMS(eta)}`;
  } else {
    txt.textContent = `${pct.toFixed(1)}%`;
  }
}

function showError(err) {
  console.error(err);
  document.getElementById("errortext").textContent = err.message || String(err);
  showSection("errorSection");
}

function reset() {
  currentFile = null;
  currentDiag = null;
  document.getElementById("filepicker").value = "";
  showSection("dropSection");
}

// ---------- ファイル選択ハンドラ ----------

async function handleFile(file) {
  try {
    if (!file) return;
    if (!file.type.startsWith("video/") && !/\.(mp4|mov|m4v|webm|mkv|avi|wmv|flv)$/i.test(file.name)) {
      throw new Error(`動画ファイルではないようです: ${file.name}`);
    }
    currentFile = file;

    setLoading("ffmpeg.wasm を準備中...");
    currentDiag = await diagnose(file, setLoading);
    document.getElementById("filename").textContent =
      `${file.name} (${(file.size / 1024 / 1024).toFixed(1)} MB)`;
    renderDiagnosis(currentDiag);
    showSection("diagSection", "settingsSection");
  } catch (e) {
    showError(e);
  }
}

// ---------- 起動 ----------

function init() {
  const dz = document.getElementById("dropzone");
  const fp = document.getElementById("filepicker");

  dz.addEventListener("dragover", (e) => {
    e.preventDefault();
    dz.classList.add("dragover");
  });
  dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
  dz.addEventListener("drop", (e) => {
    e.preventDefault();
    dz.classList.remove("dragover");
    const f = e.dataTransfer.files[0];
    if (f) handleFile(f);
  });
  fp.addEventListener("change", (e) => {
    const f = e.target.files[0];
    if (f) handleFile(f);
  });

  document.getElementById("convertBtn").addEventListener("click", () => {
    convert().catch(showError);
  });
  document.getElementById("resetBtn").addEventListener("click", reset);
  document.getElementById("resetBtn2").addEventListener("click", reset);
  document.getElementById("resetBtn3").addEventListener("click", reset);
}

init();
