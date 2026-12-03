// 反動つき垂直跳びで、しゃがみ始めた時刻を腰の高さから見つける。RSImod（高さ ÷ 踏み切りまでの時間）に使う。

import { median } from "./jump_detection.js";

// 踏み切りの前、これだけさかのぼって一番深くしゃがんだところを探す
const SQUAT_SEARCH_SECONDS = 1.5;
// 一番深いところより、これだけ前から立っている高さを測る（しゃがみ始めが混ざらないように少し離す）
const STANDING_WINDOW = { startBefore: 2.0, endBefore: 0.6 };
const MIN_STANDING_SAMPLES = 5;
// 立っている高さからこれだけ腰が下がった時刻を、しゃがみ始めとする（脚の長さに対する割合、約 2cm）
export const ONSET_DROP = 0.02;
// しゃがみ始めの時刻を逆算するのに使う、腰の下がり幅の範囲。下限は脚の長さ、上限は一番深いところに対する割合
const MIN_FITTED_DROP = 0.03;
const MAX_FITTED_DEPTH_FRACTION = 0.7;

/** 点の並びに直線 y = slope × x + intercept を当てはめる（最小二乗法）。 */
function fitLine(points) {
  const meanX = points.reduce((sum, { x }) => sum + x, 0) / points.length;
  const meanY = points.reduce((sum, { y }) => sum + y, 0) / points.length;
  const covariance = points.reduce((sum, { x, y }) => sum + (x - meanX) * (y - meanY), 0);
  const variance = points.reduce((sum, { x }) => sum + (x - meanX) ** 2, 0);
  const slope = covariance / variance;
  return { slope, intercept: meanY - slope * meanX };
}

/**
 * 踏み切りの前に、腰が立っている高さより ONSET_DROP だけ下がった時刻を返す。見つからなければ null。
 * 2cm の下がりは 1 コマの推定のぶれに埋もれるので、しゃがんでいく途中の動きから逆算する。
 * 動き始めの下がり幅は時間の 2 乗に比例するので、下がり幅の平方根に直線を当てはめる。
 * earliestTime より前（前のジャンプの着地など）は見ない。
 */
export function findMovementOnset({ times, hipHeights }, takeoffTime, earliestTime) {
  const samples = times
    .map((time, index) => ({ time, hipHeight: hipHeights[index] }))
    .filter(({ time }) => time >= earliestTime && time <= takeoffTime);
  const isSquatting = ({ time }) => time >= takeoffTime - SQUAT_SEARCH_SECONDS;
  const lowerOf = (a, b) => (b.hipHeight < a.hipHeight ? b : a);
  const deepest = samples.filter(isSquatting).reduce(lowerOf, { hipHeight: Infinity });

  const standing = samples.filter(
    ({ time }) =>
      time >= deepest.time - STANDING_WINDOW.startBefore && time <= deepest.time - STANDING_WINDOW.endBefore,
  );
  if (standing.length < MIN_STANDING_SAMPLES) return null;
  const standingHeight = median(standing.map(({ hipHeight }) => hipHeight));
  const maxFittedDrop = MAX_FITTED_DEPTH_FRACTION * (standingHeight - deepest.hipHeight);

  const descent = samples
    .filter(({ time }) => time <= deepest.time)
    .map(({ time, hipHeight }) => ({ time, drop: standingHeight - hipHeight }));
  const lastStandingIndex = descent.findLastIndex(({ drop }) => drop < MIN_FITTED_DROP);
  const fitted = descent.slice(lastStandingIndex + 1).filter(({ drop }) => drop < maxFittedDrop);
  if (fitted.length < 2) return null;
  const { slope, intercept } = fitLine(fitted.map(({ time, drop }) => ({ x: time, y: Math.sqrt(drop) })));
  return (Math.sqrt(ONSET_DROP) - intercept) / slope;
}
