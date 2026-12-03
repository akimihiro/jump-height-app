// 足の高さの時系列から、空中にいた区間をおおまかに見つける。離陸と着地の正確な時刻は foot_contact.js で出す。

import { fitFreeFall, isPlausibleLegLength } from "./free_fall.js";

// 足がこれより高ければ「浮いている」とみなす（脚の長さに対する割合）
const AIRBORNE_CLEARANCE = 0.06;
// かかと上げ程度の浮きをジャンプに数えないため
const MIN_PEAK_CLEARANCE = 0.08;
const MIN_FLIGHT_SECONDS = 0.15;

/** 数の並びの中央値を返す。 */
export function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = (sorted.length - 1) / 2;
  return (sorted[Math.floor(middle)] + sorted[Math.ceil(middle)]) / 2;
}

/** 隣り合う 2 つの値を直線で結び、level を横切る時刻を返す。 */
export function crossingTime(times, values, index, level) {
  const progress = (level - values[index]) / (values[index + 1] - values[index]);
  return times[index] + progress * (times[index + 1] - times[index]);
}

/** 足の高さの時系列から、浮いていた区間の { takeoffTime, landingTime } を順に返す。 */
export function findAirborneSpans(times, clearances) {
  const spans = [];
  let takeoffTime = null;
  let peakClearance = 0;
  for (let index = 0; index < times.length - 1; index += 1) {
    const isAirborne = clearances[index] > AIRBORNE_CLEARANCE;
    const isNextAirborne = clearances[index + 1] > AIRBORNE_CLEARANCE;
    if (isAirborne) peakClearance = Math.max(peakClearance, clearances[index]);
    if (isAirborne === isNextAirborne) continue;

    const edgeTime = crossingTime(times, clearances, index, AIRBORNE_CLEARANCE);
    if (isNextAirborne) {
      takeoffTime = edgeTime;
      peakClearance = 0;
    } else if (takeoffTime !== null) {
      spans.push({ takeoffTime, landingTime: edgeTime, peakClearance });
    }
  }
  return spans.filter(
    (span) => span.landingTime - span.takeoffTime >= MIN_FLIGHT_SECONDS && span.peakClearance >= MIN_PEAK_CLEARANCE,
  );
}

/**
 * 時系列（times・clearances・hipHeights）から、ジャンプのおおまかな離陸・着地の時刻を返す。
 * 歩いたときの足の上げ下ろしは、腰が自由落下していないことで見分けて除く。
 */
export function findJumps(series) {
  return findAirborneSpans(series.times, series.clearances)
    .map((span) => ({ ...span, legLengthMeters: fitFreeFall(series, span)?.legLengthMeters ?? null }))
    .filter((span) => isPlausibleLegLength(span.legLengthMeters));
}
