// 足の高さの時系列から空中にいた区間を見つけ、滞空時間から跳んだ高さを出す。画面には触らない。

export const GRAVITY = 9.81;

// これより短い浮きは、ジャンプではなく推定のぶれとみなす
const MIN_FLIGHT_SECONDS = 0.15;
// 脚の長さに対する割合。かかと上げ程度の浮きをジャンプに数えないため
const MIN_PEAK_HEIGHT = 0.08;
const MIN_AIRBORNE_THRESHOLD = 0.02;
const NOISE_MULTIPLIER = 4;
// 空中で推定が 1〜2 コマだけ下にぶれても、1 回のジャンプとして扱うため
const MAX_MERGED_GAP_FRAMES = 2;
// 離陸・着地の時刻を出すために直線を当てはめる高さの上限（しきい値の何倍か）
const FIT_CEILING_MULTIPLIER = 3;
// しきい値の高さまで上がるのにかかる時間の上限。これより遠くへは直線を延ばさない
const MAX_EXTRAPOLATION_SECONDS = 0.05;
// 放物線から出した離陸・着地が、「浮いた」とみなした区間の端からずれてよい時間。
// 踏み切りの直前に足先の点がわずかに上がり、区間が 1〜2 コマ早く始まることがあるので、内側にも許す
const MAX_EDGE_GAP_SECONDS = 0.1;
// 放物線を当てはめるのに使う高さの上限（頂点の高さに対する割合）
const PARABOLA_FIT_FRACTION = 0.7;
// 床の高さを数え直すとき、目安からぶれの何倍までのコマを使うか、何回くり返すか
const GROUND_WINDOW_SPREADS = 3;
const GROUND_REFINE_ROUNDS = 3;
// 放物線の上での高さでコマを選び直して当てはめ直す回数
const REFIT_ROUNDS = 2;

/** 滞空時間（秒）から跳んだ高さ（m）を出す。離陸と着地で姿勢が同じという前提の式。 */
export function jumpHeightFromFlightTime(flightSeconds) {
  return (GRAVITY * flightSeconds ** 2) / 8;
}

/** 数の並びを小さい順に並べたとき、fraction（0〜1）の位置にある値を返す。 */
export function percentile(values, fraction) {
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * fraction;
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (position - lower);
}

/** 数の並びの中央値を返す。 */
export function median(values) {
  return percentile(values, 0.5);
}

/** 数の並びの中央値（level）と、外れ値に強い散らばりの大きさ（spread、MAD を標準偏差にそろえたもの）を返す。 */
function centerAndSpread(values) {
  const level = median(values);
  const spread = 1.4826 * median(values.map((value) => Math.abs(value - level)));
  return { level, spread };
}

/** 床に着いているときの足の高さ（level）と、そのぶれの大きさ（noise）を返す。 */
export function groundStatistics(clearances) {
  // 低い側の半分はほぼ床に着いているコマなので、まずその中央値と散らばりを目安にする
  const lowerHalf = clearances.filter((clearance) => clearance <= median(clearances));
  let { level, spread } = centerAndSpread(lowerHalf);
  // 低い側だけを選ぶと床の高さが下にずれて滞空時間が長く出るので、目安のまわりのコマで数え直す
  for (let round = 0; round < GROUND_REFINE_ROUNDS; round += 1) {
    const window = Math.max(MIN_AIRBORNE_THRESHOLD, GROUND_WINDOW_SPREADS * spread);
    ({ level, spread } = centerAndSpread(clearances.filter((clearance) => Math.abs(clearance - level) <= window)));
  }
  return { level, noise: spread };
}

/** 推定のぶれの大きさから、「浮いた」とみなす床からの高さを決める。 */
export function airborneThreshold(noise) {
  return Math.max(MIN_AIRBORNE_THRESHOLD, NOISE_MULTIPLIER * noise);
}

/** 足の高さがしきい値を超えている連続区間を、{ first, last }（コマの番号）の並びで返す。 */
function findAirborneRuns(clearances, threshold) {
  const runs = [];
  clearances.forEach((clearance, index) => {
    if (clearance <= threshold) return;
    const previousRun = runs.at(-1);
    const isContinuation = previousRun && index - previousRun.last <= MAX_MERGED_GAP_FRAMES + 1;
    if (isContinuation) previousRun.last = index;
    else runs.push({ first: index, last: index });
  });
  return runs;
}

/** 時刻と高さの組に直線を当てはめ、高さが 0 になる時刻を返す（最小二乗法）。 */
function zeroCrossingOfFittedLine(times, heights) {
  const meanTime = times.reduce((total, time) => total + time, 0) / times.length;
  const meanHeight = heights.reduce((total, height) => total + height, 0) / heights.length;
  let covariance = 0;
  let timeVariance = 0;
  times.forEach((time, index) => {
    covariance += (time - meanTime) * (heights[index] - meanHeight);
    timeVariance += (time - meanTime) ** 2;
  });
  const slope = covariance / timeVariance;
  return meanTime - meanHeight / slope;
}

/** start から step（+1 か -1）の向きに、条件を満たすあいだコマの番号を集める。 */
function collectIndicesWhile(start, step, length, condition) {
  const indices = [];
  for (let index = start; index >= 0 && index < length && condition(index); index += step) indices.push(index);
  return indices;
}

/**
 * 離陸（step=+1）か着地（step=-1）の側で、床に近い高さを飛んでいるコマに直線を当てはめ、
 * 足の高さが 0 になる時刻を返す。しきい値を横切った時刻のままだと、その分だけ滞空時間が短く出るため。
 */
function groundContactTime(times, clearances, threshold, edgeIndex, step) {
  // 床から離れすぎると放物線の曲がりで直線からずれるので、しきい値の数倍の高さまでで当てはめる
  const fitCeiling = FIT_CEILING_MULTIPLIER * threshold;
  let fitIndices = collectIndicesWhile(edgeIndex, step, clearances.length, (index) => clearances[index] < fitCeiling);
  if (fitIndices.length < 2) fitIndices = [edgeIndex, edgeIndex + step];
  const contactTime = zeroCrossingOfFittedLine(
    fitIndices.map((index) => times[index]),
    fitIndices.map((index) => clearances[index]),
  );

  // 推定のぶれで線が寝たときに、ありえないほど遠くまで延ばさないようにする
  const edgeTime = times[edgeIndex];
  const farthestTime = edgeTime - step * MAX_EXTRAPOLATION_SECONDS;
  if (!Number.isFinite(contactTime)) return edgeTime;
  return Math.min(Math.max(edgeTime, farthestTime), Math.max(Math.min(edgeTime, farthestTime), contactTime));
}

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
export function fitParabola(times, heights) {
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

/** 下に開いた放物線が高さ 0 を横切る 2 つの時刻を、早い順に返す。横切らなければ null。 */
export function parabolaGroundCrossings({ a, b, c }) {
  const discriminant = b ** 2 - 4 * a * c;
  if (!(a < 0) || !(discriminant > 0)) return null;
  const roots = [(-b + Math.sqrt(discriminant)) / (2 * a), (-b - Math.sqrt(discriminant)) / (2 * a)];
  return [Math.min(...roots), Math.max(...roots)];
}

/** 空中にいた区間のうち、放物線の当てはめに使うコマの番号を返す。 */
export function parabolaFitIndices(heights, run) {
  const runIndices = Array.from({ length: run.last - run.first + 1 }, (_, offset) => run.first + offset);
  const peak = Math.max(...runIndices.map((index) => heights[index]));
  // 頂点の近くは脚を曲げるなどして足先が放物線から外れやすいので、床に近い側のコマだけ使う
  return runIndices.filter((index) => heights[index] <= PARABOLA_FIT_FRACTION * peak);
}

/**
 * 空中にいたコマに放物線を当てはめ、高さ 0 を横切る 2 つの時刻（離陸と着地）を返す。
 * 床に近いコマだけで直線を引くより使うコマが多く、推定のぶれに強い。当てはまらなければ null。
 */
function flightEdgesByParabola(times, heights, run) {
  let fitIndices = parabolaFitIndices(heights, run);
  if (fitIndices.length < 4) return null;

  // 時刻の桁が大きいと計算の誤差が増えるので、区間の真ん中を 0 にしてから当てはめる
  const centerTime = (times[run.first] + times[run.last]) / 2;
  const fitTo = (indices) =>
    fitParabola(
      indices.map((index) => times[index] - centerTime),
      indices.map((index) => heights[index]),
    );
  let fit = fitTo(fitIndices);
  let crossings = parabolaGroundCrossings(fit);
  if (!crossings) return null;

  // ぶれた値でコマを選ぶと、しきい値の近くで上にぶれたコマばかり残って滞空時間が長く出る。
  // そこで一度当てはめた放物線の上での高さでコマを選び直し、もう一度当てはめる
  for (let round = 0; round < REFIT_ROUNDS; round += 1) {
    const fittedPeak = fit.c - fit.b ** 2 / (4 * fit.a);
    const fittedHeightAt = (index) => {
      const time = times[index] - centerTime;
      return fit.a * time ** 2 + fit.b * time + fit.c;
    };
    const refitIndices = times
      .map((_, index) => index)
      .filter((index) => {
        const time = times[index] - centerTime;
        const isInAir = time > crossings[0] && time < crossings[1];
        return isInAir && fittedHeightAt(index) <= PARABOLA_FIT_FRACTION * fittedPeak;
      });
    if (refitIndices.length < 4) break;
    const refit = fitTo(refitIndices);
    const refitCrossings = parabolaGroundCrossings(refit);
    if (!refitCrossings) break;
    [fitIndices, fit, crossings] = [refitIndices, refit, refitCrossings];
  }

  const takeoffTime = centerTime + crossings[0];
  const landingTime = centerTime + crossings[1];
  const isNearEdges =
    Math.abs(takeoffTime - times[run.first]) <= MAX_EDGE_GAP_SECONDS &&
    Math.abs(landingTime - times[run.last]) <= MAX_EDGE_GAP_SECONDS;
  return isNearEdges ? { takeoffTime, landingTime, fitIndices, centerTime, fit } : null;
}

/**
 * 足の高さの時系列から、ジャンプごとの離陸・着地の時刻と滞空時間を返す。
 * threshold は「浮いた」とみなした床からの高さ（グラフに描くため一緒に返す）。
 */
export function findJumps(times, clearances) {
  const ground = groundStatistics(clearances);
  // 床に着いているときの高さを 0 にそろえてから、0 を横切る時刻を離陸・着地とする
  const heights = clearances.map((clearance) => clearance - ground.level);
  const threshold = airborneThreshold(ground.noise);
  const lastIndex = heights.length - 1;
  const isComplete = (run) => run.first > 0 && run.last < lastIndex && run.last > run.first;

  const jumps = findAirborneRuns(heights, threshold)
    .filter(isComplete)
    .map((run) => {
      const parabolaEdges = flightEdgesByParabola(times, heights, run);
      const { takeoffTime, landingTime } = parabolaEdges ?? {
        takeoffTime: groundContactTime(times, heights, threshold, run.first, +1),
        landingTime: groundContactTime(times, heights, threshold, run.last, -1),
      };
      return {
        takeoffIndex: times.findIndex((time) => time >= takeoffTime),
        landingIndex: times.findLastIndex((time) => time <= landingTime),
        takeoffTime,
        landingTime,
        flightSeconds: landingTime - takeoffTime,
        peakHeight: Math.max(...heights.slice(run.first, run.last + 1)),
        // 確かさを見積もるのに使う。直線で出したときは null
        footParabola: parabolaEdges,
      };
    })
    .filter((jump) => jump.flightSeconds >= MIN_FLIGHT_SECONDS && jump.peakHeight >= MIN_PEAK_HEIGHT);
  return { jumps, heights, threshold, groundLevel: ground.level };
}
