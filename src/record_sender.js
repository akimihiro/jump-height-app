// 記録をスプレッドシートの受け口へ送る。電波がなくて送れなかった記録は端末に残し、あとで送り直す。

import { APP_VERSION, RECORD_ENDPOINT } from "./config.js";
import { loadSetting, saveSetting } from "./settings.js";

/** 受け口が記録を断ったことを表す。送り直しても通らない。 */
export class RecordRejectedError extends Error {}

/** 電波がないなどで、受け口まで届かなかったことを表す。あとで送り直せば通る見込みがある。 */
class UnreachableError extends Error {}

/** 受け口の URL が設定されているかを返す。 */
export function isSendingConfigured() {
  return RECORD_ENDPOINT !== "";
}

/**
 * 記録 1 件を受け口に送る。断られたら RecordRejectedError、届かなければ UnreachableError を投げる。
 * Content-Type を text/plain にするのは、Apps Script が受け付けない事前確認（CORS のプリフライト）を起こさないため。
 */
async function postRecord(record) {
  let response;
  try {
    response = await fetch(RECORD_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ action: "record", record }),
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
export async function sendRecord(record) {
  try {
    await postRecord(record);
    return "sent";
  } catch (error) {
    if (error instanceof RecordRejectedError) throw error;
    keepForLater(record);
    return "saved-for-later";
  }
}

/** 端末に残っている記録を、古い順に送り直す。送れた件数と、断られて捨てた件数を返す。 */
export async function sendPendingRecords() {
  const stillPending = [];
  let sentCount = 0;
  let rejectedCount = 0;
  for (const record of loadSetting("outbox") ?? []) {
    try {
      await postRecord(record);
      sentCount += 1;
    } catch (error) {
      if (error instanceof RecordRejectedError) rejectedCount += 1;
      else stillPending.push(record);
    }
  }
  saveSetting("outbox", stillPending);
  return { sentCount, rejectedCount };
}
