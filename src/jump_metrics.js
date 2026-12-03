// 足と腰の高さの時系列から、ジャンプごとの高さ・RSImod と、その値を信じてよいかを出す。動画や画面には触らない。

import { findMovementOnset } from "./countermovement.js";
import { findJumps, jumpHeightFromFlightTime } from "./jump_detection.js";
import { flightTimeSpread, hipFlightCheck, PLAUSIBLE_LEG_LENGTH_METERS } from "./jump_quality.js";

// 本物の人物の切り抜きを決まった高さで跳ばせた動画（tools/make_known_jump_video.py）で決めた下限。
// 高さの誤差は 60fps で最大 1.6cm、30fps で最大 2.2cm。RSImod の誤差は 60fps で最大 5%、30fps で最大 10%
export const MIN_FPS_FOR_HEIGHT = 25;
export const MIN_FPS_FOR_RSI_MOD = 50;
// 「浮いた」とみなす高さ（脚の長さに対する割合）がこれより大きければ、床の高さが決まっていないとみなす。
// 立ち止まる時間がある動画では 0.02、立ち止まらずに跳び続けた動画では 0.28 以上だった
const MAX_AIRBORNE_THRESHOLD = 0.1;
// 離陸か着地の前後で、コマがこれより長く抜けていたら使わない（30fps の 1 コマ分は許す）
const MAX_FRAME_GAP_SECONDS = 0.045;
// 高さの誤差の目安（95% の幅）がこれを超えたら、確かな値として扱わない
const MAX_HEIGHT_MARGIN_CM = 2;
// 腰の頂点が離陸と着地の真ん中よりこれ以上早ければ、着地の姿勢が違うとみなす。
// 作り物のジャンプでは、5ms は着地で脚を約 2.5cm 曲げた分（高さが約 1.4cm 高く出る）にあたり、
// 曲げていないときの推定のぶれ（最大で標準偏差 1.5ms）の 3 倍以上なので、取り違えはほぼ起きない
const MAX_LANDING_DELAY_SECONDS = 0.005;
// 当てはめ直しで出したばらつきは、作り物のジャンプで実際の誤差より 2 割ほど小さく出たので、
// 標準偏差の 2 倍ではなく 2.5 倍を「誤差の目安（95% の幅）」とする
const MARGIN_SPREADS = 2.5;
// 手で選んだ離陸と着地が、それぞれ本当の時刻から ±半コマの範囲で一様にずれるとき、
// 滞空時間のずれの 95% は ±0.776 コマに収まる（2 つの一様分布の和は三角分布）
const MANUAL_FLIGHT_MARGIN_FRAMES = 1 - Math.sqrt(0.05);
// 着地のあと、次の踏み切りのしゃがみを探し始めるまでの時間
const SETTLE_AFTER_LANDING_SECONDS = 0.5;

/** 前のジャンプの着地から少したったコマの番号を返す（次のしゃがみ探しをそこから始める）。 */
function firstIndexAfterSettling(times, previousJump) {
  if (!previousJump) return 0;
  const settledTime = previousJump.landingTime + SETTLE_AFTER_LANDING_SECONDS;
  const index = times.findIndex((time) => time >= settledTime);
  return index === -1 ? times.length - 1 : index;
}

/** 離陸か着地のすぐ前後で、コマが抜けているか（人が見つからない、録画で落ちた）を返す。 */
function hasMissingFramesAroundEvents(times, jump) {
  const isGap = (earlier, later) => times[later] - times[earlier] > MAX_FRAME_GAP_SECONDS;
  return isGap(jump.takeoffIndex - 1, jump.takeoffIndex) || isGap(jump.landingIndex, jump.landingIndex + 1);
}

/**
 * 1 回のジャンプの値から、信じてよくない理由の一覧を作る（空なら確か）。
 * 手で離陸・着地を直したときも同じ決まりで判定し直せるよう、値だけから決める。
 */
function findProblems(jump, recordingFps) {
  const problems = [];
  if (recordingFps < MIN_FPS_FOR_HEIGHT) problems.push("コマ数が足りません（1秒に30コマ以上で撮ってください）");
  if (jump.isGroundUnclear) problems.push("立ち止まっている時間が足りず、床の高さが決まりません");
  if (jump.hasMissingFrames) problems.push("離陸か着地の前後でコマが抜けています");
  if (jump.heightMarginCm === null || jump.heightMarginCm > MAX_HEIGHT_MARGIN_CM) {
    problems.push("映像のぶれが大きく、誤差が大きいです");
  }
  if (jump.apexTime === null) {
    problems.push("空中の腰の動きを確かめられませんでした");
    return problems;
  }
  const legLength = jump.impliedLegLengthMeters;
  if (legLength < PLAUSIBLE_LEG_LENGTH_METERS.min || legLength > PLAUSIBLE_LEG_LENGTH_METERS.max) {
    problems.push("時間の物差しが合いません（撮影モードの選び間違いかもしれません）");
  }
  if (jump.landingDelaySeconds > MAX_LANDING_DELAY_SECONDS) {
    problems.push("着地の姿勢が離陸と違います（膝を曲げた着地は高く出ます）");
  }
  return problems;
}

/** 今の離陸と着地の時刻から、滞空時間・高さ・誤差の目安・RSImod・判定を計算し直す。 */
function withDerivedValues(jump, recordingFps) {
  const flightSeconds = jump.landingTime - jump.takeoffTime;
  const heightCm = jumpHeightFromFlightTime(flightSeconds) * 100;
  // 高さは滞空時間の 2 乗に比例するので、高さの相対誤差は滞空時間の相対誤差の 2 倍になる
  const heightMarginCm =
    jump.flightMarginSeconds === null ? null : ((2 * jump.flightMarginSeconds) / flightSeconds) * heightCm;
  const timeToTakeoffSeconds = jump.onsetTime === null ? null : jump.takeoffTime - jump.onsetTime;
  const derived = {
    ...jump,
    flightSeconds,
    heightCm,
    heightMarginCm,
    timeToTakeoffSeconds,
    rsiMod: timeToTakeoffSeconds === null ? null : heightCm / 100 / timeToTakeoffSeconds,
    landingDelaySeconds: jump.apexTime === null ? null : (jump.takeoffTime + jump.landingTime) / 2 - jump.apexTime,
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
 * 時系列（times・clearances・hipHeights）と実際のコマ数（fps）から、ジャンプごとの値をまとめて返す。
 * 平均は「信じてよい」と判定したジャンプだけで出す。
 */
export function measureJumps(series, recordingFps) {
  const { times, hipHeights } = series;
  const { jumps: foundJumps, heights: footHeights, threshold } = findJumps(times, series.clearances);
  const jumps = foundJumps.map((jump, index) => {
    const spreadSeconds = flightTimeSpread(times, footHeights, jump.footParabola);
    const hipCheck = hipFlightCheck(times, hipHeights, jump);
    const earliestIndex = firstIndexAfterSettling(times, foundJumps[index - 1]);
    const canMeasureRsiMod = recordingFps >= MIN_FPS_FOR_RSI_MOD;
    return withDerivedValues(
      {
        takeoffIndex: jump.takeoffIndex,
        landingIndex: jump.landingIndex,
        takeoffTime: jump.takeoffTime,
        landingTime: jump.landingTime,
        flightMarginSeconds: spreadSeconds === null ? null : MARGIN_SPREADS * spreadSeconds,
        apexTime: hipCheck?.apexTime ?? null,
        impliedLegLengthMeters: hipCheck?.impliedLegLengthMeters ?? null,
        onsetTime: canMeasureRsiMod ? findMovementOnset(times, hipHeights, jump.takeoffIndex, earliestIndex) : null,
        hasMissingFrames: hasMissingFramesAroundEvents(times, jump),
        isGroundUnclear: threshold > MAX_AIRBORNE_THRESHOLD,
        isManuallyAdjusted: false,
      },
      recordingFps,
    );
  });
  return { jumps, recordingFps, ...summarizeJumps(jumps) };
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
