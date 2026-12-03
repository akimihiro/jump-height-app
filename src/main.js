// 画面の操作（動画を選ぶ・解析する・結果を見せる・手で直す）をつなぐ。

import { analyzeJumpVideo } from "./analysis.js";
import { selectedCaptureMode } from "./capture_mode.js";
import { drawFootChart } from "./chart.js";
import { captureEventFrames } from "./event_frames.js";
import { shiftJumpEdge } from "./jump_metrics.js";
import { createPoseEstimator } from "./pose_estimator.js";
import { offerToSend, setUpSenderPanel } from "./sender_panel.js";

const CAPTURE_MODE_LABELS = { normal: "ふつうの動画", slow120: "スロー（120fps）", slow240: "スロー（240fps）" };
// 進み具合がこれ未満のうちは、残り時間の見積もりがぶれるので出さない
const MIN_PROGRESS_FOR_ESTIMATE = 0.05;

const elements = {
  videoInput: document.querySelector("#video-input"),
  fileButtonLabel: document.querySelector("#file-button-label"),
  video: document.querySelector("#video"),
  analyzeButton: document.querySelector("#analyze-button"),
  progressArea: document.querySelector("#progress-area"),
  progressBar: document.querySelector("#progress-bar"),
  status: document.querySelector("#status"),
  result: document.querySelector("#result"),
  averageHeight: document.querySelector("#average-height"),
  averageSub: document.querySelector("#average-sub"),
  videoWarnings: document.querySelector("#video-warnings"),
  jumpList: document.querySelector("#jump-list"),
  copyButton: document.querySelector("#copy-button"),
  checkSection: document.querySelector("#check-section"),
  chart: document.querySelector("#foot-chart"),
  eventFrames: document.querySelector("#event-frames"),
};

let poseEstimatorPromise = null;
let selectedVideoFile = null;
let currentAnalysis = null;

/** 推定器は重いので、最初の解析のときに 1 回だけ作る。 */
function getPoseEstimator() {
  poseEstimatorPromise ??= createPoseEstimator();
  return poseEstimatorPromise;
}

/** クラス名と文字を持った要素を作る。 */
function element(tagName, className, text) {
  return Object.assign(document.createElement(tagName), { className, textContent: text });
}

/** 動画を読み込んで、解析ボタンを押せるようにする。 */
function loadVideoFile(file) {
  selectedVideoFile = file;
  elements.video.src = URL.createObjectURL(file);
  elements.video.hidden = false;
  elements.result.hidden = true;
  elements.analyzeButton.disabled = false;
  elements.fileButtonLabel.textContent = "動画を選び直す";
  elements.status.textContent = "";
}

/** 一番上の大きな数字（確かな回の平均）と、その下の説明を出す。 */
function renderHeadline(analysis) {
  const { averageHeight, averageSub } = elements;
  averageHeight.replaceChildren();
  averageHeight.classList.toggle("is-empty", analysis.averageHeightCm === null);
  if (analysis.jumps.length === 0) {
    averageHeight.textContent = "ジャンプが見つかりませんでした";
    averageSub.textContent = "下の「撮り方」を見て、撮り直してください";
    return;
  }
  if (analysis.averageHeightCm === null) {
    averageHeight.textContent = "確かな値がありません";
    averageSub.textContent = "各回の注意を見て、撮り直してください";
    return;
  }
  averageHeight.append(analysis.averageHeightCm.toFixed(1), element("small", "", "cm"));
  const rsi = analysis.averageRsiMod === null ? "" : `　RSImod ${analysis.averageRsiMod.toFixed(2)}`;
  averageSub.textContent = `確かな${analysis.reliableCount}回の平均${rsi}`;
}

/** 1 回のジャンプを一覧の 1 行にする。確かでない回は線を引いて、理由を下に添える。 */
function jumpListItem(jump, jumpNumber) {
  const item = element("li", jump.isReliable ? "jump-item" : "jump-item unreliable", "");
  const value = element("span", "jump-value", jump.heightCm.toFixed(1));
  value.append(element("span", "unit", "cm"));
  if (jump.heightMarginCm !== null) value.append(element("span", "margin", `±${jump.heightMarginCm.toFixed(1)}`));
  const meta = element("span", "jump-meta", jump.rsiMod === null ? "" : `RSImod ${jump.rsiMod.toFixed(2)}`);
  if (jump.isManuallyAdjusted) meta.append(element("span", "badge", "手で直した"));
  item.append(element("span", "jump-number", `${jumpNumber}回目`), value, meta);
  if (!jump.isReliable) item.append(element("p", "jump-problems", jump.problems.join(" / ")));
  return item;
}

/** LINE などに貼れる形の、結果の文章を作る。確かでない回には × を付ける。 */
function summaryText(analysis) {
  const date = new Date().toLocaleDateString("ja-JP");
  const eachJump = analysis.jumps
    .map((jump, index) => `${index + 1}回目 ${jump.heightCm.toFixed(1)}cm${jump.isReliable ? "" : "×"}`)
    .join(" / ");
  const average = `平均 ${analysis.averageHeightCm.toFixed(1)}cm（確かな${analysis.reliableCount}回）`;
  const lines = [`垂直跳び ${date}`, eachJump, average];
  if (analysis.averageRsiMod !== null) lines.push(`RSImod ${analysis.averageRsiMod.toFixed(2)}`);
  return lines.join("\n");
}

/** 離陸か着地を手で 1 コマずらして、結果を出し直す。 */
async function adjustJump(jumpIndex, edge, frameSteps) {
  currentAnalysis = shiftJumpEdge(currentAnalysis, jumpIndex, edge, frameSteps);
  await showResult(currentAnalysis);
}

/** 手で直すボタンの 1 行（「離陸」「1コマ前」「1コマ後」）を作る。 */
function adjustRow(label, jumpIndex, edge) {
  const row = element("div", "adjust-row", "");
  row.append(element("span", "", label));
  const steps = [
    [-1, "‹ 1コマ前"],
    [+1, "1コマ後 ›"],
  ];
  steps.forEach(([frameSteps, text]) => {
    const button = element("button", "button secondary small", text);
    button.type = "button";
    button.addEventListener("click", () => adjustJump(jumpIndex, edge, frameSteps));
    row.append(button);
  });
  return row;
}

/** ジャンプごとに、離陸と着地の前後のコマと、手で直すボタンを並べる。 */
async function showEventFrames(analysis) {
  const groups = [];
  for (const [index, jump] of analysis.jumps.entries()) {
    const frameRow = element("div", "frame-row", "");
    frameRow.append(...(await captureEventFrames(elements.video, jump, analysis.series, analysis.frameSize)));
    const group = element("div", "event-group", "");
    group.append(
      element("h3", "", `${index + 1}回目`),
      frameRow,
      adjustRow("離陸", index, "takeoffTime"),
      adjustRow("着地", index, "landingTime"),
    );
    groups.push(group);
  }
  elements.eventFrames.replaceChildren(...groups);
}

/** 確認欄が開いているときだけグラフを描く（閉じていると幅が 0 で描けないため）。 */
function drawChartIfVisible() {
  if (elements.checkSection.open && currentAnalysis) {
    drawFootChart(elements.chart, currentAnalysis.series, currentAnalysis.jumps);
  }
}

/** 解析の結果を画面に出す。 */
async function showResult(analysis) {
  elements.result.hidden = false;
  renderHeadline(analysis);
  elements.videoWarnings.replaceChildren(...analysis.warnings.map((warning) => element("li", "", warning)));
  elements.jumpList.replaceChildren(...analysis.jumps.map((jump, index) => jumpListItem(jump, index + 1)));
  elements.copyButton.disabled = analysis.averageHeightCm === null;
  elements.copyButton.textContent = "結果をコピー";
  offerToSend(analysis);
  drawChartIfVisible();
  await showEventFrames(analysis);
}

/** 進み具合のバーと、残り時間の見積もりを出す関数を作る。 */
function progressReporter() {
  const startedAt = performance.now();
  return (ratio) => {
    elements.progressBar.style.width = `${Math.round(ratio * 100)}%`;
    if (ratio < MIN_PROGRESS_FOR_ESTIMATE) return;
    const elapsedSeconds = (performance.now() - startedAt) / 1000;
    const remainingSeconds = Math.ceil((elapsedSeconds * (1 - ratio)) / ratio);
    elements.status.textContent = `解析しています（残り約${remainingSeconds}秒）。画面を閉じずにお待ちください。`;
  };
}

/** 解析のあいだ画面が消えないようにする（消えると端末が解析を止めてしまうため）。使えない端末では null。 */
async function keepScreenOn() {
  try {
    return (await navigator.wakeLock?.request("screen")) ?? null;
  } catch {
    return null;
  }
}

/** 解析ボタンが押されたときの一連の処理。 */
async function runAnalysis() {
  elements.analyzeButton.disabled = true;
  elements.progressArea.hidden = false;
  elements.progressBar.style.width = "0%";
  const wakeLock = await keepScreenOn();
  try {
    elements.status.textContent = "姿勢推定のモデルを読み込んでいます（初回だけ少し時間がかかります）…";
    const poseEstimator = await getPoseEstimator();
    elements.status.textContent = "解析しています。画面を閉じずにお待ちください。";
    currentAnalysis = await analyzeJumpVideo(
      elements.video,
      selectedVideoFile,
      poseEstimator,
      selectedCaptureMode(),
      progressReporter(),
    );
    const modeLabel = CAPTURE_MODE_LABELS[currentAnalysis.captureMode];
    const howDecided = currentAnalysis.wasModeDetected ? "と自動で判定" : "";
    const fps = Math.round(currentAnalysis.recordingFps);
    elements.status.textContent = `解析が終わりました（${modeLabel}${howDecided}・${fps}fps）。`;
    await showResult(currentAnalysis);
    elements.result.scrollIntoView({ behavior: "smooth", block: "start" });
  } catch (error) {
    elements.status.textContent = `解析できませんでした：${error.message}`;
  } finally {
    elements.progressArea.hidden = true;
    elements.analyzeButton.disabled = false;
    wakeLock?.release();
  }
}

/** ボタンと入力欄に処理をつなぐ。 */
async function setUp() {
  elements.videoInput.addEventListener("change", () => {
    const [file] = elements.videoInput.files;
    if (file) loadVideoFile(file);
  });
  elements.analyzeButton.addEventListener("click", runAnalysis);
  elements.checkSection.addEventListener("toggle", drawChartIfVisible);
  elements.copyButton.addEventListener("click", async () => {
    await navigator.clipboard.writeText(summaryText(currentAnalysis));
    elements.copyButton.textContent = "コピーしました";
  });

  setUpSenderPanel();

  // ホーム画面から電波なしでも開けるように、アプリのファイルを端末に保存する仕組みを登録する
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");

  // 開発中の確認用：?video=動画のパス で、ファイルを選ばずに読み込む
  const videoPath = new URLSearchParams(location.search).get("video");
  if (videoPath) loadVideoFile(await (await fetch(videoPath)).blob());
}

setUp();
