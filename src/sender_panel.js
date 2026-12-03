// 名前の入力・いつもの値との比べ・「記録を送信」ボタンの、画面の動きをまとめる。

import {
  compareWithUsual,
  loadPreviousHeights,
  NOTABLE_DROP_RATIO,
  rememberHeight,
} from "./history_comparison.js";
import {
  buildRecord,
  isSendingConfigured,
  pendingCount,
  RecordRejectedError,
  sendPendingRecords,
  sendRecord,
} from "./record_sender.js";
import { loadSetting, saveSetting } from "./settings.js";

const elements = {
  area: document.querySelector("#sender-area"),
  nameInput: document.querySelector("#name-input"),
  sendButton: document.querySelector("#send-button"),
  sendStatus: document.querySelector("#send-status"),
  pendingStatus: document.querySelector("#pending-status"),
  comparison: document.querySelector("#comparison"),
};

let latestAnalysis = null;
let isLatestSent = false;

/** 入力されている名前を返す。空白の入れ方が違っても同じ人になるよう、空白は取り除く。 */
function enteredName() {
  return elements.nameInput.value.replace(/\s/g, "");
}

/** 送信ボタンを押せるかどうかを、今の状態に合わせて切り替える。 */
function refreshSendButton() {
  const hasReliableValue = latestAnalysis?.averageHeightCm != null;
  elements.sendButton.disabled = isLatestSent || !hasReliableValue || enteredName() === "";
}

/** 今回の高さと、その人のいつもの値を比べて見せる。比べられなければ何も出さない。 */
function showComparison() {
  const comparison = compareWithUsual(latestAnalysis.averageHeightCm, loadPreviousHeights(enteredName()));
  elements.comparison.hidden = comparison === null;
  if (comparison === null) return;
  const sign = comparison.changeRatio >= 0 ? "+" : "−";
  const percent = `${sign}${Math.abs(comparison.changeRatio * 100).toFixed(1)}%`;
  const usual = `いつもの値（直近${comparison.usedCount}回の中央値）${comparison.usualHeightCm.toFixed(1)}cm`;
  const lowerNote = comparison.isNotablyLower ? `。いつもより${NOTABLE_DROP_RATIO * 100}%以上低い記録です` : "";
  elements.comparison.textContent = `${usual}に対して、今回は ${percent}${lowerNote}`;
  elements.comparison.classList.toggle("is-lower", comparison.isNotablyLower);
}

/** 端末に残っている、まだ送れていない記録を送り直し、結果を知らせる。 */
async function retryPendingRecords() {
  if (pendingCount() === 0) return;
  const { sentCount, rejectedCount } = await sendPendingRecords();
  const messages = [];
  if (sentCount > 0) messages.push(`前に送れなかった記録を${sentCount}件送りました。`);
  if (rejectedCount > 0) messages.push(`${rejectedCount}件は受け付けられなかったので消しました。`);
  if (pendingCount() > 0) messages.push(`まだ${pendingCount()}件が送れていません（電波があるときに自動で送ります）。`);
  elements.pendingStatus.textContent = messages.join("");
}

/** 「記録を送信」が押されたときの処理。 */
async function sendLatestRecord() {
  elements.sendButton.disabled = true;
  elements.sendStatus.textContent = "送っています…";
  const record = buildRecord(latestAnalysis, enteredName());
  try {
    const outcome = await sendRecord(record);
    isLatestSent = true;
    rememberHeight(record.name, record.averageHeightCm);
    elements.sendButton.textContent = "送信済み";
    elements.sendStatus.textContent =
      outcome === "sent" ? "" : "電波がないので、この端末に残しました。次にアプリを開いたときに送ります。";
  } catch (error) {
    const reason = error instanceof RecordRejectedError ? error.message : "もう一度押してください";
    elements.sendStatus.textContent = `送れませんでした：${reason}`;
  }
  refreshSendButton();
}

/** 解析が終わったとき（手で直したときも）に呼ぶ。いつもの値と比べ、送信ボタンを出す。 */
export function offerToSend(analysis) {
  if (!isSendingConfigured()) return;
  latestAnalysis = analysis;
  isLatestSent = false;
  elements.sendButton.textContent = "記録を送信";
  elements.sendStatus.textContent = "";
  showComparison();
  refreshSendButton();
}

/** 送信まわりの画面を準備する。受け口が設定されていなければ何も出さない。 */
export function setUpSenderPanel() {
  if (!isSendingConfigured()) return;
  elements.area.hidden = false;
  elements.nameInput.value = loadSetting("name") ?? "";
  elements.nameInput.addEventListener("input", () => {
    saveSetting("name", elements.nameInput.value);
    if (latestAnalysis) showComparison();
    refreshSendButton();
  });
  elements.sendButton.addEventListener("click", sendLatestRecord);
  window.addEventListener("online", retryPendingRecords);
  retryPendingRecords();
}
