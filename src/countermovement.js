// 反動つき垂直跳びで、しゃがみ始めた時刻を腰の高さから見つける。RSImod（高さ ÷ 踏み切りまでの時間）に使う。
// 「立っている高さから腰が一定の量だけ下がった時刻」をしゃがみ始めとする。下がる量を映像のぶれに合わせて変えると、
// 映像の質で値が動いてしまうので、量は固定にする。

import { median } from "./jump_detection.js";

// 踏み切りの前、これだけさかのぼって一番深くしゃがんだところを探す
const SQUAT_SEARCH_SECONDS = 1.5;
// 一番深いところより、これだけ前から立っている高さを測る（しゃがみ始めが混ざらないように少し離す）
const STANDING_WINDOW = { startBefore: 2.0, endBefore: 0.6 };
const MIN_STANDING_FRAMES = 5;
// 立っている高さからこれだけ下がった時刻を、しゃがみ始めとする（脚の長さに対する割合、約 2cm）
export const ONSET_DROP = 0.02;
// 横切りを探すときと、横切った時刻を直線で求めるときに使う、前後の時間の幅（秒）。
// コマ数でなく時間で決めるのは、fps が高いほど 1 コマのぶれに引っかかりやすくなるため
const SMOOTHING_HALF_SECONDS = 0.04;

/** 時刻が範囲に入っているコマの番号を返す。 */
function indicesBetween(times, startTime, endTime, earliestIndex) {
  const indices = [];
  times.forEach((time, index) => {
    if (index >= earliestIndex && time >= startTime && time <= endTime) indices.push(index);
  });
  return indices;
}

/** centerIndex の前後 SMOOTHING_HALF_SECONDS に入るコマの番号を返す。 */
function neighborIndices(times, centerIndex) {
  const centerTime = times[centerIndex];
  const indices = [];
  for (let index = centerIndex; index >= 0 && centerTime - times[index] <= SMOOTHING_HALF_SECONDS; index -= 1) {
    indices.unshift(index);
  }
  for (let index = centerIndex + 1; index < times.length; index += 1) {
    if (times[index] - centerTime > SMOOTHING_HALF_SECONDS) break;
    indices.push(index);
  }
  return indices;
}

/** 前後の時間の幅で平均した値を返す（横切りを探すときに、1 コマのぶれで止まらないように）。 */
function smoothedValue(times, values, centerIndex) {
  const indices = neighborIndices(times, centerIndex);
  return indices.reduce((total, index) => total + values[index], 0) / indices.length;
}

/** 前後のコマに直線を当てはめ、その直線が level を横切る時刻を返す。 */
function levelCrossingTime(times, values, centerIndex, level) {
  const indices = neighborIndices(times, centerIndex);
  const fitTimes = indices.map((index) => times[index]);
  const fitValues = indices.map((index) => values[index]);
  const meanTime = fitTimes.reduce((total, time) => total + time, 0) / fitTimes.length;
  const meanValue = fitValues.reduce((total, value) => total + value, 0) / fitValues.length;
  let covariance = 0;
  let timeVariance = 0;
  fitTimes.forEach((time, index) => {
    covariance += (time - meanTime) * (fitValues[index] - meanValue);
    timeVariance += (time - meanTime) ** 2;
  });
  const slope = covariance / timeVariance;
  return meanTime + (level - meanValue) / slope;
}

/**
 * 踏み切りの前で一番深くしゃがんだところからさかのぼり、腰が立っている高さより ONSET_DROP だけ下がった時刻を返す。
 * earliestIndex より前（前のジャンプの着地など）は見ない。見つからなければ null。
 */
export function findMovementOnset(times, hipHeights, takeoffIndex, earliestIndex = 0) {
  const takeoffTime = times[takeoffIndex];
  const squatIndices = indicesBetween(times, takeoffTime - SQUAT_SEARCH_SECONDS, takeoffTime, earliestIndex);
  if (squatIndices.length === 0) return null;
  const deepestIndex = squatIndices.reduce((deepest, index) =>
    hipHeights[index] < hipHeights[deepest] ? index : deepest,
  );

  const deepestTime = times[deepestIndex];
  const standingIndices = indicesBetween(
    times,
    deepestTime - STANDING_WINDOW.startBefore,
    deepestTime - STANDING_WINDOW.endBefore,
    earliestIndex,
  );
  if (standingIndices.length < MIN_STANDING_FRAMES) return null;
  const onsetLevel = median(standingIndices.map((index) => hipHeights[index])) - ONSET_DROP;

  for (let index = deepestIndex; index > earliestIndex; index -= 1) {
    if (smoothedValue(times, hipHeights, index - 1) >= onsetLevel) {
      return levelCrossingTime(times, hipHeights, index - 1, onsetLevel);
    }
  }
  return null;
}
