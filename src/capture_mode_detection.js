// 撮影モード（ふつう・スロー 120fps・スロー 240fps）を、空中の腰が重力で描く放物線から判定する。
// スロー動画はファイルの中で引き延ばされていることがあり、選び間違えると高さが何十倍もずれるため、
// 人に選ばせずに物理で決める。

import { findJumps, median } from "./jump_detection.js";

// 撮影モードごとの、実際に撮ったコマ数（1 秒あたり）。null は動画ファイルのコマ数をそのまま使う
const CAPTURE_FPS = { normal: null, slow120: 120, slow240: 240 };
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
 * それぞれの撮影モードだと仮定してジャンプを探し、逆算した脚の長さが一番人らしいモードを返す。
 * seriesAtScale(scale) は、ファイルの時間を scale 倍した時系列を返す関数。どのモードでもジャンプがなければ null。
 */
export function detectCaptureMode(seriesAtScale, frameInterval) {
  const distanceFromTypical = (mode) => {
    const jumps = findJumps(seriesAtScale(realSecondsPerMediaSecond(mode, frameInterval)));
    if (jumps.length === 0) return Infinity;
    return Math.abs(Math.log(median(jumps.map((jump) => jump.legLengthMeters)) / TYPICAL_LEG_LENGTH_METERS));
  };
  let best = { mode: null, distance: Infinity };
  for (const mode of Object.keys(CAPTURE_FPS)) {
    const distance = distanceFromTypical(mode);
    // 同じくらいもっともらしければ、先に並んでいる「ふつう」を選ぶ（本物の高 fps の動画はどのモードでも同じ答えになる）
    if (distance < best.distance - 1e-9) best = { mode, distance };
  }
  return best.mode;
}
