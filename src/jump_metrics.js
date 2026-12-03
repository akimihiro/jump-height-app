// 離陸・着地の時刻と腰の高さから、ジャンプごとの高さ・RSImod と、その値を信じてよいかを出す。動画や画面には触らない。

import { findMovementOnset } from "./countermovement.js";
import { fitFreeFall, GRAVITY, isPlausibleLegLength } from "./free_fall.js";

// 答えのわかっている動画では、30fps だと RSImod が最大 19% ずれた（60fps 以上では最大 8%）
const MIN_FPS_FOR_HEIGHT = 25;
export const MIN_FPS_FOR_RSI_MOD = 50;
// 離陸か着地の前後で、コマがこれより長く抜けていたら使わない（30fps の 1 コマ分は許す）
const MAX_FRAME_GAP_SECONDS = 0.045;
// 腰の頂点が離陸と着地の真ん中よりこれ以上早ければ、しゃがんで着地したとみなす。
// 足の裏全体で着地した動画（高さが約 2cm 高く出る）でも 7ms 以内なので、ふつうの着地は引っかからない
const MAX_LANDING_DELAY_SECONDS = 0.02;
// 滞空時間の誤差の目安（95% の幅、秒）。答えのわかっている動画でのずれから決めた
const FLIGHT_MARGIN_SECONDS = 0.016;
// 手で選んだ離陸と着地が、それぞれ本当の時刻から ±半コマの範囲で一様にずれるとき、
// 滞空時間のずれの 95% は ±0.776 コマに収まる（2 つの一様分布の和は三角分布）
const MANUAL_FLIGHT_MARGIN_FRAMES = 1 - Math.sqrt(0.05);
// 着地のあと、次の踏み切りのしゃがみを探し始めるまでの時間
const SETTLE_AFTER_LANDING_SECONDS = 0.5;

/** 滞空時間（秒）から跳んだ高さ（m）を出す。離陸と着地で姿勢が同じという前提の式。 */
export function jumpHeightFromFlightTime(flightSeconds) {
  return (GRAVITY * flightSeconds ** 2) / 8;
}

/** 離陸か着地のすぐ前後で、コマが抜けているか（録画で落ちた）を返す。 */
function hasMissingFrames(frameTimes, eventTime) {
  const nextIndex = frameTimes.findIndex((time) => time >= eventTime);
  return nextIndex < 1 || frameTimes[nextIndex] - frameTimes[nextIndex - 1] > MAX_FRAME_GAP_SECONDS;
}

/**
 * 1 回のジャンプの値から、信じてよくない理由の一覧を作る（空なら確か）。
 * 手で離陸・着地を直したときも同じ決まりで判定し直せるよう、値だけから決める。
 */
function findProblems(jump, recordingFps) {
  const problems = [];
  if (recordingFps < MIN_FPS_FOR_HEIGHT) problems.push("コマ数が足りません（1秒に30コマ以上で撮ってください）");
  if (jump.hasMissingFrames) problems.push("離陸か着地の前後でコマが抜けています");
  if (!jump.isContactClear && !jump.isManuallyAdjusted) {
    problems.push("足と床の見分けがつきません（明るい場所で、足先まで映してください）");
  }
  if (!isPlausibleLegLength(jump.legLengthMeters)) {
    problems.push("時間の物差しが合いません（撮影モードの選び間違いかもしれません）");
  }
  if (jump.landingDelaySeconds > MAX_LANDING_DELAY_SECONDS) {
    problems.push("深くしゃがんで着地したので、高く出ています");
  }
  return problems;
}

/** 今の離陸と着地の時刻から、滞空時間・高さ・RSImod・判定を計算し直す。 */
function withDerivedValues(jump, recordingFps) {
  const flightSeconds = jump.landingTime - jump.takeoffTime;
  const heightCm = jumpHeightFromFlightTime(flightSeconds) * 100;
  const timeToTakeoffSeconds = jump.onsetTime === null ? null : jump.takeoffTime - jump.onsetTime;
  const derived = {
    ...jump,
    flightSeconds,
    heightCm,
    // 高さは滞空時間の 2 乗に比例するので、高さの相対誤差は滞空時間の相対誤差の 2 倍になる
    heightMarginCm: ((2 * jump.flightMarginSeconds) / flightSeconds) * heightCm,
    timeToTakeoffSeconds,
    rsiMod: timeToTakeoffSeconds === null ? null : heightCm / 100 / timeToTakeoffSeconds,
    landingDelaySeconds: (jump.takeoffTime + jump.landingTime) / 2 - jump.apexTime,
  };
  const problems = findProblems(derived, recordingFps);
  return { ...derived, problems, isReliable: problems.length === 0 };
}

/** ジャンプの一覧から、「確か」と判定した回だけの平均を出す。 */
function summarizeJumps(jumps) {
  const reliableJumps = jumps.filter((jump) => jump.isReliable);
  const average = (values) =>
    values.length ? values.reduce((total, value) => total + value, 0) / values.length : null;
  return {
    averageHeightCm: average(reliableJumps.map((jump) => jump.heightCm)),
    averageRsiMod: average(reliableJumps.map((jump) => jump.rsiMod).filter((value) => value !== null)),
    reliableCount: reliableJumps.length,
  };
}

/**
 * 時系列と、離陸・着地の時刻（jumps）から、ジャンプごとの値をまとめて返す。
 * frameTimes は動画のすべてのコマの時刻、recordingFps は実際に 1 秒あたり何コマ撮ったか。
 */
export function measureJumps(series, jumps, frameTimes, recordingFps) {
  const canMeasureRsiMod = recordingFps >= MIN_FPS_FOR_RSI_MOD;
  const measuredJumps = jumps.map((jump, index) => {
    const freeFall = fitFreeFall(series, jump);
    // 前のジャンプの着地の動きを、しゃがみ始めと取りちがえないようにする
    const earliestOnsetTime = index === 0 ? -Infinity : jumps[index - 1].landingTime + SETTLE_AFTER_LANDING_SECONDS;
    const values = {
      ...jump,
      apexTime: freeFall?.apexTime ?? null,
      legLengthMeters: freeFall?.legLengthMeters ?? null,
      onsetTime: canMeasureRsiMod ? findMovementOnset(series, jump.takeoffTime, earliestOnsetTime) : null,
      hasMissingFrames: [jump.takeoffTime, jump.landingTime].some((time) => hasMissingFrames(frameTimes, time)),
      flightMarginSeconds: FLIGHT_MARGIN_SECONDS,
      isManuallyAdjusted: false,
    };
    return withDerivedValues(values, recordingFps);
  });
  return { jumps: measuredJumps, recordingFps, ...summarizeJumps(measuredJumps) };
}

/**
 * 離陸（edge="takeoffTime"）か着地（edge="landingTime"）の時刻を、手で frameSteps コマだけずらした結果を返す。
 * 手で選んだコマの粗さを誤差の目安にし直し、判定と平均も計算し直す。元の結果は書き換えない。
 */
export function shiftJumpEdge(result, jumpIndex, edge, frameSteps) {
  const frameDuration = 1 / result.recordingFps;
  const jumps = result.jumps.map((jump, index) => {
    if (index !== jumpIndex) return jump;
    const shifted = {
      ...jump,
      [edge]: jump[edge] + frameSteps * frameDuration,
      flightMarginSeconds: MANUAL_FLIGHT_MARGIN_FRAMES * frameDuration,
      isManuallyAdjusted: true,
    };
    return withDerivedValues(shifted, result.recordingFps);
  });
  return { ...result, jumps, ...summarizeJumps(jumps) };
}
