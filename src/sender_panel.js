// 名前の選択・合言葉の設定・「記録を送信」ボタン・いつもの値との比べの、画面の動きをまとめる。

import { compareWithUsual, NOTABLE_DROP_RATIO } from "./history_comparison.js";
import {
  buildRecord,
  fetchHistory,
  fetchRoster,
  isSendingConfigured,
  loadSetting,
  pendingCount,
  RecordRejectedError,
  saveSetting,
  sendPendingRecords,
  sendRecord,
} from "./record_sender.js";

const elements = {
  setup: document.querySelector("#sender-setup"),
  nameSelect: document.querySelector("#name-select"),
  rosterSettings: document.querySelector("#roster-settings"),
  passcodeInput: document.querySelector("#passcode-input"),
  loadRosterButton: document.querySelector("#load-roster-button"),
  rosterStatus: document.querySelector("#roster-status"),
  sendButton: document.querySelector("#send-button"),
  sendStatus: document.querySelector("#send-status"),
  comparison: document.querySelector("#comparison"),
};

let latestAnalysis = null;

/** 名簿を、チームごとのまとまりに分けて名前の選択肢にする。 */
function fillNameOptions(roster) {
  const teams = [...new Set(roster.map((member) => member.team || "その他"))];
  const groups = teams.map((team) => {
    const group = document.createElement("optgroup");
    group.label = team;
    roster
      .filter((member) => (member.team || "その他") === team)
      .forEach((member) => group.append(new Option(member.name, member.name)));
    return group;
  });
  const placeholder = roster.length ? "名前を選んでください" : "先に名簿を読み込んでください";
  elements.nameSelect.replaceChildren(new Option(placeholder, ""), ...groups);
  elements.nameSelect.value = loadSetting("name") ?? "";
  // 名簿がまだない端末では、最初にやることが合言葉の入力なので、その欄を開いておく
  elements.rosterSettings.open = roster.length === 0;
}

/** 送信ボタンを押せるかどうかを、今の状態に合わせて切り替える。 */
function refreshSendButton() {
  const hasReliableValue = latestAnalysis?.averageHeightCm != null;
  elements.sendButton.disabled = !(hasReliableValue && elements.nameSelect.value && elements.passcodeInput.value);
}

/** 合言葉で名簿を取り寄せて、名前の選択肢を作り直す。 */
async function loadRoster() {
  elements.rosterStatus.textContent = "名簿を読み込んでいます…";
  try {
    const roster = await fetchRoster(elements.passcodeInput.value);
    saveSetting("passcode", elements.passcodeInput.value);
    fillNameOptions(roster);
    elements.rosterStatus.textContent = `${roster.length}人の名簿を読み込みました。名前を選んでください。`;
  } catch (error) {
    elements.rosterStatus.textContent = `読み込めませんでした：${error.message}`;
  }
  refreshSendButton();
}

/** 端末に残っている、まだ送れていない記録を送り直し、結果を知らせる。 */
async function retryPendingRecords() {
  if (pendingCount() === 0 || !elements.passcodeInput.value) return;
  const { sentCount, rejectedCount } = await sendPendingRecords(elements.passcodeInput.value);
  const messages = [];
  if (sentCount > 0) messages.push(`前に送れなかった記録を${sentCount}件送りました。`);
  if (rejectedCount > 0) messages.push(`${rejectedCount}件は受け付けられなかったので消しました。`);
  if (pendingCount() > 0) messages.push(`まだ${pendingCount()}件が送れていません（電波があるときに自動で送ります）。`);
  if (messages.length) elements.rosterStatus.textContent = messages.join("");
}

/** 送ったあとに、その人のいつもの値と今回を比べて見せる。比べられなければ何も出さない。 */
async function showComparison(record) {
  try {
    const history = await fetchHistory(record.name, elements.passcodeInput.value);
    const comparison = compareWithUsual(record.averageHeightCm, history, record.submissionId);
    if (!comparison) return;
    const sign = comparison.changeRatio >= 0 ? "+" : "−";
    const percent = `${sign}${Math.abs(comparison.changeRatio * 100).toFixed(1)}%`;
    const usualHeight = `${comparison.usualHeightCm.toFixed(1)}cm`;
    const usual = `いつもの値（直近${comparison.usedCount}回の中央値）<strong>${usualHeight}</strong>`;
    const lowerNote = comparison.isNotablyLower ? `。いつもより${NOTABLE_DROP_RATIO * 100}%以上低い記録です` : "";
    elements.comparison.innerHTML = `${usual}に対して、今回は <strong>${percent}</strong>${lowerNote}`;
    elements.comparison.classList.toggle("is-lower", comparison.isNotablyLower);
    elements.comparison.hidden = false;
  } catch {
    // 比べられなくても、送信そのものはできているので何も出さない
  }
}

/** 「記録を送信」が押されたときの処理。 */
async function sendLatestRecord() {
  elements.sendButton.disabled = true;
  elements.sendStatus.textContent = "送っています…";
  const record = buildRecord(latestAnalysis, elements.nameSelect.value);
  try {
    const outcome = await sendRecord(record, elements.passcodeInput.value);
    if (outcome === "sent") {
      elements.sendStatus.textContent = "送信しました。";
      elements.sendButton.textContent = "送信済み";
      await showComparison(record);
    } else {
      elements.sendStatus.textContent = "電波がないので、この端末に残しました。次にアプリを開いたときに送ります。";
    }
  } catch (error) {
    const reason = error instanceof RecordRejectedError ? error.message : "送れませんでした";
    elements.sendStatus.textContent = `送れませんでした：${reason}`;
    elements.sendButton.disabled = false;
  }
}

/** 解析が終わったら呼ぶ。送信ボタンを出して、押せるかどうかを決める。 */
export function offerToSend(analysis) {
  if (!isSendingConfigured()) return;
  latestAnalysis = analysis;
  elements.sendButton.hidden = false;
  elements.sendButton.textContent = "記録を送信";
  elements.sendStatus.textContent = elements.nameSelect.value ? "" : "上の「名前」を選ぶと送信できます。";
  elements.comparison.hidden = true;
  refreshSendButton();
}

/** 送信まわりの画面を準備する。受け口が設定されていなければ何も出さない。 */
export function setUpSenderPanel() {
  if (!isSendingConfigured()) return;
  elements.setup.hidden = false;
  elements.passcodeInput.value = loadSetting("passcode") ?? "";
  fillNameOptions(loadSetting("roster") ?? []);

  elements.nameSelect.addEventListener("change", () => {
    saveSetting("name", elements.nameSelect.value);
    if (elements.nameSelect.value && elements.sendStatus.textContent.startsWith("上の")) {
      elements.sendStatus.textContent = "";
    }
    refreshSendButton();
  });
  elements.passcodeInput.addEventListener("input", refreshSendButton);
  elements.loadRosterButton.addEventListener("click", loadRoster);
  elements.sendButton.addEventListener("click", sendLatestRecord);
  window.addEventListener("online", retryPendingRecords);
  retryPendingRecords();
}
