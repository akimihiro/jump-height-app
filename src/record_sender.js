// 記録をスプレッドシートの受け口へ送る。電波がなくて送れなかった記録は端末に残し、あとで送り直す。

import { APP_VERSION, RECORD_ENDPOINT } from "./config.js";

const STORAGE_KEYS = {
  passcode: "jump-height.passcode",
  name: "jump-height.name",
  roster: "jump-height.roster",
  outbox: "jump-height.outbox",
};

/** 受け口が依頼を断った（合言葉違い・名簿にない名前など）ことを表す。送り直しても通らない。 */
export class RecordRejectedError extends Error {}

/** 電波がないなどで、受け口まで届かなかったことを表す。あとで送り直せば通る見込みがある。 */
class UnreachableError extends Error {}

/** 端末に保存した値を読む。読めない端末（非公開モードなど）では null を返す。 */
export function loadSetting(key) {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEYS[key]));
  } catch {
    return null;
  }
}

/** 端末に値を保存する。保存できない端末では何もしない。 */
export function saveSetting(key, value) {
  try {
    localStorage.setItem(STORAGE_KEYS[key], JSON.stringify(value));
  } catch {
    // 保存できなくても、その場の操作は続けられる
  }
}

/** 受け口の URL が設定されているかを返す。 */
export function isSendingConfigured() {
  return RECORD_ENDPOINT !== "";
}

/**
 * 受け口に依頼を送り、返事を返す。断られたら RecordRejectedError、届かなければ UnreachableError を投げる。
 * Content-Type を text/plain にするのは、Apps Script が受け付けない事前確認（CORS のプリフライト）を起こさないため。
 */
async function postToEndpoint(body) {
  let response;
  try {
    response = await fetch(RECORD_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new UnreachableError("電波がないか、受け口につながりません");
  }
  let reply;
  try {
    reply = await response.json();
  } catch {
    // 受け口の一時的な不調（Google 側のエラーページなど）。記録は捨てずに、あとで送り直す
    throw new UnreachableError("受け口から正しい返事が返ってきませんでした");
  }
  if (!reply.ok) throw new RecordRejectedError(reply.error ?? "受け口に断られました");
  return reply;
}

/** 合言葉を使って名簿を取り寄せ、端末にも保存する。 */
export async function fetchRoster(passcode) {
  const reply = await postToEndpoint({ action: "roster", passcode });
  saveSetting("roster", reply.roster);
  return reply.roster;
}

/** その人のこれまでの記録（新しい順）を取り寄せる。 */
export async function fetchHistory(name, passcode) {
  const reply = await postToEndpoint({ action: "history", passcode, name });
  return reply.history;
}

/** 解析の結果から、送る記録を作る。 */
export function buildRecord(analysis, name) {
  return {
    submissionId: crypto.randomUUID(),
    measuredAt: new Date().toISOString(),
    name,
    test: "反動つき垂直跳び",
    averageHeightCm: analysis.averageHeightCm,
    reliableCount: analysis.reliableCount,
    averageRsiMod: analysis.averageRsiMod,
    jumps: analysis.jumps.map((jump) => ({
      heightCm: jump.heightCm,
      heightMarginCm: jump.heightMarginCm,
      flightSeconds: jump.flightSeconds,
      timeToTakeoffSeconds: jump.timeToTakeoffSeconds,
      rsiMod: jump.rsiMod,
      isReliable: jump.isReliable,
      isManuallyAdjusted: jump.isManuallyAdjusted,
      problems: jump.problems,
    })),
    recordingFps: analysis.recordingFps,
    captureMode: analysis.wasModeDetected ? `自動判定:${analysis.captureMode}` : analysis.captureMode,
    warnings: analysis.warnings,
    appVersion: APP_VERSION,
  };
}

/** 送れなかった記録の数を返す。 */
export function pendingCount() {
  return (loadSetting("outbox") ?? []).length;
}

/** 記録を、送れなかった記録の置き場に足す。 */
function keepForLater(record) {
  saveSetting("outbox", [...(loadSetting("outbox") ?? []), record]);
}

/** 記録 1 件を送る。受け口に届かなければ端末に残し、"saved-for-later" を返す。断られたら投げる。 */
export async function sendRecord(record, passcode) {
  try {
    await postToEndpoint({ action: "record", passcode, record });
    return "sent";
  } catch (error) {
    if (error instanceof RecordRejectedError) throw error;
    keepForLater(record);
    return "saved-for-later";
  }
}

/** 端末に残っている記録を、古い順に送り直す。送れた件数と、断られて捨てた件数を返す。 */
export async function sendPendingRecords(passcode) {
  const stillPending = [];
  let sentCount = 0;
  let rejectedCount = 0;
  for (const record of loadSetting("outbox") ?? []) {
    try {
      await postToEndpoint({ action: "record", passcode, record });
      sentCount += 1;
    } catch (error) {
      if (error instanceof RecordRejectedError) rejectedCount += 1;
      else stillPending.push(record);
    }
  }
  saveSetting("outbox", stillPending);
  return { sentCount, rejectedCount };
}
