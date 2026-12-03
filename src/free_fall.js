// 空中にいる間は重力だけで動く、という物理の決まりで、ジャンプかどうかと時間の物差しを確かめる。

export const GRAVITY = 9.81;

const MIN_FIT_SAMPLES = 4;
// 放物線の曲がりから逆算した脚の長さ（股関節〜足首）が、この範囲に入っていなければ、
// 跳んでいない（歩いただけ）か、時間の物差し（撮影モード）が合っていない
const PLAUSIBLE_LEG_LENGTH_METERS = { min: 0.6, max: 1.2 };

/** 3 元の連立方程式をクラメルの公式で解く。 */
function solveThreeByThree(matrix, vector) {
  const determinant = (m) =>
    m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
    m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
    m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const whole = determinant(matrix);
  return [0, 1, 2].map((column) => {
    const replaced = matrix.map((row, rowIndex) => row.map((value, j) => (j === column ? vector[rowIndex] : value)));
    return determinant(replaced) / whole;
  });
}

/** 時刻と高さの組に放物線 高さ = a t² + b t + c を当てはめ、{ a, b, c } を返す（最小二乗法）。 */
function fitParabola(times, heights) {
  const sums = { t0: times.length, t1: 0, t2: 0, t3: 0, t4: 0, h: 0, ht: 0, ht2: 0 };
  times.forEach((time, index) => {
    const height = heights[index];
    sums.t1 += time;
    sums.t2 += time ** 2;
    sums.t3 += time ** 3;
    sums.t4 += time ** 4;
    sums.h += height;
    sums.ht += height * time;
    sums.ht2 += height * time ** 2;
  });
  const [a, b, c] = solveThreeByThree(
    [
      [sums.t4, sums.t3, sums.t2],
      [sums.t3, sums.t2, sums.t1],
      [sums.t2, sums.t1, sums.t0],
    ],
    [sums.ht2, sums.ht, sums.h],
  );
  return { a, b, c };
}

/**
 * 空中にいる間の腰の高さ（脚の長さに対する割合）に放物線を当てはめ、次の 2 つを返す。当てはまらなければ null。
 * - apexTime：腰が一番高くなった時刻。離陸と着地で姿勢が同じなら、離陸と着地のちょうど真ん中に来る
 * - legLengthMeters：放物線の曲がりが重力加速度になるとして逆算した脚の長さ
 */
export function fitFreeFall({ times, hipHeights }, { takeoffTime, landingTime }) {
  // 時刻の桁が大きいと計算の誤差が増えるので、真ん中を 0 にしてから当てはめる
  const centerTime = (takeoffTime + landingTime) / 2;
  const inAir = times.map((_, index) => index).filter((i) => times[i] > takeoffTime && times[i] < landingTime);
  if (inAir.length < MIN_FIT_SAMPLES) return null;
  const { a, b } = fitParabola(
    inAir.map((index) => times[index] - centerTime),
    inAir.map((index) => hipHeights[index]),
  );
  return a < 0 ? { apexTime: centerTime - b / (2 * a), legLengthMeters: GRAVITY / (-2 * a) } : null;
}

/** 逆算した脚の長さが、人の脚としてありえるかを返す。 */
export function isPlausibleLegLength(legLengthMeters) {
  return legLengthMeters >= PLAUSIBLE_LEG_LENGTH_METERS.min && legLengthMeters <= PLAUSIBLE_LEG_LENGTH_METERS.max;
}
