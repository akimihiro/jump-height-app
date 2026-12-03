// 姿勢推定の 33 点から、足と腰の高さの時系列を作る。

import { median } from "./jump_detection.js";

// 床の高さを決めるのに、前後どれだけの時間の足の位置を見るか。滞空時間の半分より長くとる
const GROUND_WINDOW_SECONDS = 0.8;
// 片足の見えやすさ（0〜1）がもう片方よりこれ以上低ければ、隠れているとみなして使わない
const HIDDEN_LEG_VISIBILITY_GAP = 0.15;

// MediaPipe Pose の点の番号
export const LANDMARK = {
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
  leftHeel: 29,
  rightHeel: 30,
  leftToe: 31,
  rightToe: 32,
};

export const LEGS = [
  {
    hip: LANDMARK.leftHip,
    knee: LANDMARK.leftKnee,
    ankle: LANDMARK.leftAnkle,
    heel: LANDMARK.leftHeel,
    toe: LANDMARK.leftToe,
  },
  {
    hip: LANDMARK.rightHip,
    knee: LANDMARK.rightKnee,
    ankle: LANDMARK.rightAnkle,
    heel: LANDMARK.rightHeel,
    toe: LANDMARK.rightToe,
  },
];

/** 0〜1 で表された点の位置を、画面のピクセルに直す。 */
export function toPixels(point, frameSize) {
  return { x: point.x * frameSize.width, y: point.y * frameSize.height };
}

/** 数の並びの平均を返す。 */
function mean(values) {
  return values.reduce((total, value) => total + value, 0) / values.length;
}

/**
 * 高さを測るのに使う脚を選ぶ。横から撮ると奥の脚は隠れ、推定された点が何 cm もずれるので、よく見えるほうだけを使う。
 * 正面から撮ったときのように両方見えていれば、両方を見えやすい順に返す（平均したほうがぶれが小さい）。
 */
function chooseVisibleLegs(detectedSamples) {
  const visibilities = LEGS.map((leg) =>
    mean(detectedSamples.map(({ landmarks }) => mean([leg.heel, leg.toe].map((point) => landmarks[point].visibility)))),
  );
  const best = Math.max(...visibilities);
  return LEGS.map((leg, index) => ({ leg, visibility: visibilities[index] }))
    .filter(({ visibility }) => visibility > best - HIDDEN_LEG_VISIBILITY_GAP)
    .sort((a, b) => b.visibility - a.visibility)
    .map(({ leg }) => leg);
}

/** 足のいちばん低い点（かかとかつま先）の高さを、使う脚で平均する（ピクセル、下向きが正）。 */
function footBottomY(landmarks, legs, frameSize) {
  return mean(legs.map((leg) => Math.max(landmarks[leg.heel].y, landmarks[leg.toe].y) * frameSize.height));
}

/** 股関節の高さを、使う脚で平均する（ピクセル、下向きが正）。 */
function hipY(landmarks, legs, frameSize) {
  return mean(legs.map((leg) => landmarks[leg.hip].y * frameSize.height));
}

/** 股関節から足首までの長さを、使う脚で平均する（ピクセル）。 */
function legLengthPixels(landmarks, legs, frameSize) {
  return mean(
    legs.map((leg) => {
      const hip = toPixels(landmarks[leg.hip], frameSize);
      const ankle = toPixels(landmarks[leg.ankle], frameSize);
      return Math.hypot(hip.x - ankle.x, hip.y - ankle.y);
    }),
  );
}

/**
 * コマごとの床の高さ（ピクセル、下向きが正）を返す。前と後のそれぞれで足が一番低かった位置のうち、高いほうを床とする。
 * 動画全体で 1 つに決めないのは、撮り終わりにスマホへ歩いてくると、足が画面の下へ動いて床を読みちがえるため。
 */
function groundYs(times, footBottoms) {
  return times.map((time) => {
    const lowestBetween = (start, end) =>
      Math.max(...footBottoms.filter((_, index) => times[index] >= start && times[index] <= end));
    const lowestBefore = lowestBetween(time - GROUND_WINDOW_SECONDS, time);
    const lowestAfter = lowestBetween(time, time + GROUND_WINDOW_SECONDS);
    return Math.min(lowestBefore, lowestAfter);
  });
}

/**
 * 姿勢推定の結果の並びから、時刻・足の高さ（床から）・腰の高さ（画面の上端から下向きが負）の並びを作る。
 * 高さはどれも脚の長さで割った値にする。撮る距離が変わっても同じしきい値で判定できるようにするため。
 */
export function buildFootSeries(samples, frameSize) {
  const detected = samples.filter((sample) => sample.landmarks);
  const times = detected.map((sample) => sample.time);
  const legs = chooseVisibleLegs(detected);
  const footBottoms = detected.map((sample) => footBottomY(sample.landmarks, legs, frameSize));
  const grounds = groundYs(times, footBottoms);
  const legLength = median(detected.map((sample) => legLengthPixels(sample.landmarks, legs, frameSize)));

  return {
    samples: detected,
    times,
    clearances: footBottoms.map((footY, index) => (grounds[index] - footY) / legLength),
    hipHeights: detected.map((sample) => -hipY(sample.landmarks, legs, frameSize) / legLength),
    legLength,
    legs,
  };
}
