// 姿勢推定の 33 点から、足と腰の高さの時系列を作る。

import { median, percentile } from "./jump_detection.js";

// 足の低い点の高さ（画面の下向きが正）を小さい順に並べ、この位置の値を床の高さとみなす
const GROUND_PERCENTILE = 0.8;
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
 * 正面から撮ったときのように両方見えていれば、両方使う（平均したほうがぶれが小さい）。
 */
function chooseVisibleLegs(detectedSamples) {
  const visibilities = LEGS.map((leg) =>
    mean(detectedSamples.map(({ landmarks }) => mean([leg.heel, leg.toe].map((point) => landmarks[point].visibility)))),
  );
  const best = Math.max(...visibilities);
  return LEGS.filter((_, index) => visibilities[index] > best - HIDDEN_LEG_VISIBILITY_GAP);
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
 * 姿勢推定の結果の並びから、時刻・足の高さ・腰の高さの並びを作る。
 * 高さはどれも床からの高さを脚の長さで割った値にする。撮る距離が変わっても同じしきい値で判定できるようにするため。
 */
export function buildFootSeries(samples, frameSize) {
  const detected = samples.filter((sample) => sample.landmarks);
  const legs = chooseVisibleLegs(detected);
  const footBottoms = detected.map((sample) => footBottomY(sample.landmarks, legs, frameSize));
  // 連続で跳ぶと空中にいる時間のほうが長くなることもあるので、中央値ではなく低い側（画面の下側）の値を床とみなす
  const groundY = percentile(footBottoms, GROUND_PERCENTILE);
  const legLength = median(detected.map((sample) => legLengthPixels(sample.landmarks, legs, frameSize)));

  return {
    samples: detected,
    times: detected.map((sample) => sample.time),
    clearances: footBottoms.map((footY) => (groundY - footY) / legLength),
    hipHeights: detected.map((sample) => (groundY - hipY(sample.landmarks, legs, frameSize)) / legLength),
    groundY,
    legLength,
    legs,
  };
}
