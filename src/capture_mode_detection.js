// 撮影モード（ふつう・スロー 120fps・スロー 240fps）を、空中の腰が重力で描く放物線から判定する。
// スロー動画はファイルの中で引き延ばされていることがあり、選び間違えると高さが何十倍もずれるため、
// 人に選ばせずに物理で決める。

import { findJumps, median } from "./jump_detection.js";
import { hipFlightCheck, PLAUSIBLE_LEG_LENGTH_METERS } from "./jump_quality.js";

// 撮影モードごとの、実際に撮ったコマ数（1 秒あたり）。null は動画ファイルのコマ数をそのまま使う
export const CAPTURE_FPS = { normal: null, slow120: 120, slow240: 240 };
// 候補が 2 つ以上もっともらしいときに、どれが一番人らしいかを比べる基準の脚の長さ
const TYPICAL_LEG_LENGTH_METERS = 0.85;

/**
 * 動画ファイル上の 1 秒が、実際の何秒にあたるかを返す。
 * スロー動画はファイル上で引き延ばされていることがあるので、1 コマ＝撮影時の 1 コマとして時間を数え直す。
 */
export function realSecondsPerMediaSecond(captureMode, frameInterval) {
  const captureFps = CAPTURE_FPS[captureMode];
  return captureFps ? 1 / captureFps / frameInterval : 1;
}

/**
 * ファイルの時間のままで逆算した脚の長さから、撮影モードを選ぶ。
 * 時間を s 倍に直すと放物線の曲がりは 1/s² 倍になり、逆算した脚の長さは s² 倍になる。
 * もっともらしい長さになるモードがなければ null。
 */
export function chooseCaptureMode(legLengthAtMediaScale, frameInterval) {
  const candidates = Object.keys(CAPTURE_FPS).map((mode) => {
    const scale = realSecondsPerMediaSecond(mode, frameInterval);
    return { mode, scale, legLength: legLengthAtMediaScale * scale ** 2 };
  });
  const plausible = candidates.filter(
    ({ legLength }) => legLength >= PLAUSIBLE_LEG_LENGTH_METERS.min && legLength <= PLAUSIBLE_LEG_LENGTH_METERS.max,
  );
  if (plausible.length === 0) return null;
  const distanceFromTypical = ({ legLength }) => Math.abs(Math.log(legLength / TYPICAL_LEG_LENGTH_METERS));
  // 同じくらいもっともらしければ、先に並んでいる「ふつう」を選ぶ（本物の高 fps の動画はどのモードでも同じ答えになる）
  return plausible.reduce((best, candidate) =>
    distanceFromTypical(candidate) < distanceFromTypical(best) - 1e-9 ? candidate : best,
  );
}

/** ファイルの時間のままの時系列から、撮影モードを判定する。ジャンプが見つからなければ null。 */
export function detectCaptureMode(mediaSeries, frameInterval) {
  const { jumps } = findJumps(mediaSeries.times, mediaSeries.clearances);
  const legLengths = jumps
    .map((jump) => hipFlightCheck(mediaSeries.times, mediaSeries.hipHeights, jump)?.impliedLegLengthMeters)
    .filter((legLength) => Number.isFinite(legLength));
  if (legLengths.length === 0) return null;
  return chooseCaptureMode(median(legLengths), frameInterval);
}
