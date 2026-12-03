// 1 回のジャンプの値がどれだけ確かかを、データのぶれと物理の決まり（空中では重力だけ）から確かめる。

import { fitParabola, GRAVITY, parabolaGroundCrossings } from "./jump_detection.js";

const BOOTSTRAP_ROUNDS = 200;
// 毎回同じ答えが出るように、乱数の種を固定する
const BOOTSTRAP_SEED = 20261201;
const MIN_HIP_FIT_FRAMES = 5;
// 放物線の曲がりから逆算した脚の長さ（股関節〜足首）が、この範囲に入っていなければ時間の物差しが合っていない
export const PLAUSIBLE_LEG_LENGTH_METERS = { min: 0.6, max: 1.2 };

/** 毎回同じ並びになる 0〜1 の乱数を返す関数を作る。 */
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

/** 数の並びの標準偏差を返す。 */
function standardDeviation(values) {
  const mean = values.reduce((total, value) => total + value, 0) / values.length;
  return Math.sqrt(values.reduce((total, value) => total + (value - mean) ** 2, 0) / (values.length - 1));
}

/**
 * 足先の放物線の当てはまらなかった分（残差）を入れ替えて何度も当てはめ直し、滞空時間のばらつき（秒）を返す。
 * そのジャンプの映像の荒さやぶれが、そのまま値の誤差の目安になる。放物線で出していなければ null。
 */
export function flightTimeSpread(times, heights, footParabola) {
  if (!footParabola) return null;
  const { fitIndices, centerTime, fit } = footParabola;
  const fitTimes = fitIndices.map((index) => times[index] - centerTime);
  const fitted = fitTimes.map((time) => fit.a * time ** 2 + fit.b * time + fit.c);
  const residuals = fitIndices.map((index, position) => heights[index] - fitted[position]);

  const random = seededRandom(BOOTSTRAP_SEED);
  const flightTimes = [];
  for (let round = 0; round < BOOTSTRAP_ROUNDS; round += 1) {
    const resampled = fitted.map((height) => height + residuals[Math.floor(random() * residuals.length)]);
    const crossings = parabolaGroundCrossings(fitParabola(fitTimes, resampled));
    if (crossings) flightTimes.push(crossings[1] - crossings[0]);
  }
  return flightTimes.length > 10 ? standardDeviation(flightTimes) : null;
}

/**
 * 空中にいる間の腰の高さ（脚の長さに対する割合）に放物線を当てはめ、次の 2 つを返す。
 * - apexTime：腰が一番高くなった時刻。離陸と着地で姿勢が同じなら、離陸と着地のちょうど真ん中に来る。
 *   着地で膝を曲げるなど姿勢が違うと、着地が遅れて真ん中より早くなる。
 * - impliedLegLengthMeters：放物線の曲がりが重力加速度になるとして逆算した脚の長さ。
 *   人の脚の長さから外れていれば、時間の物差し（fps や撮影モード）が合っていない。
 */
export function hipFlightCheck(times, hipHeights, jump) {
  const airborneIndices = [];
  for (let index = jump.takeoffIndex; index <= jump.landingIndex; index += 1) airborneIndices.push(index);
  if (airborneIndices.length < MIN_HIP_FIT_FRAMES) return null;

  const centerTime = (jump.takeoffTime + jump.landingTime) / 2;
  const { a, b } = fitParabola(
    airborneIndices.map((index) => times[index] - centerTime),
    airborneIndices.map((index) => hipHeights[index]),
  );
  if (!(a < 0)) return null;
  return {
    apexTime: centerTime - b / (2 * a),
    impliedLegLengthMeters: GRAVITY / (-2 * a),
  };
}
