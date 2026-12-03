// 姿勢推定の 33 点から、足の高さと膝の角度の時系列を作る。

import { median, percentile } from "./jump_detection.js";

// 足の低い点の高さ（画面の下向きが正）を小さい順に並べ、この位置の値を床の高さとみなす
const GROUND_PERCENTILE = 0.8;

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

/** 両足それぞれでいちばん低い点（かかとかつま先）の高さを平均する（ピクセル、下向きが正）。 */
function footBottomY(landmarks, frameSize) {
  // 横から撮ると奥の足は隠れてぶれやすいので、片足だけに頼らず両足を平均する
  const lowestOfEachFoot = LEGS.map((leg) =>
    Math.max(toPixels(landmarks[leg.heel], frameSize).y, toPixels(landmarks[leg.toe], frameSize).y),
  );
  return (lowestOfEachFoot[0] + lowestOfEachFoot[1]) / 2;
}

/** 両側の股関節の真ん中の、画面上の高さ（ピクセル、下向きが正）を返す。 */
function hipCenterY(landmarks, frameSize) {
  const hipYs = LEGS.map((leg) => toPixels(landmarks[leg.hip], frameSize).y);
  return (hipYs[0] + hipYs[1]) / 2;
}

/** 股関節から足首までの長さ（ピクセル、両脚の平均）を返す。 */
function legLengthPixels(landmarks, frameSize) {
  const lengths = LEGS.map((leg) => {
    const hip = toPixels(landmarks[leg.hip], frameSize);
    const ankle = toPixels(landmarks[leg.ankle], frameSize);
    return Math.hypot(hip.x - ankle.x, hip.y - ankle.y);
  });
  return (lengths[0] + lengths[1]) / 2;
}

/**
 * 姿勢推定の結果の並びから、時刻・足の高さ・腰の高さの並びを作る。
 * 高さはどれも床からの高さを脚の長さで割った値にする。撮る距離が変わっても同じしきい値で判定できるようにするため。
 */
export function buildFootSeries(samples, frameSize) {
  const detected = samples.filter((sample) => sample.landmarks);
  const footBottoms = detected.map((sample) => footBottomY(sample.landmarks, frameSize));
  // 連続で跳ぶと空中にいる時間のほうが長くなることもあるので、中央値ではなく低い側（画面の下側）の値を床とみなす
  const groundY = percentile(footBottoms, GROUND_PERCENTILE);
  const legLength = median(detected.map((sample) => legLengthPixels(sample.landmarks, frameSize)));

  return {
    samples: detected,
    times: detected.map((sample) => sample.time),
    clearances: footBottoms.map((footY) => (groundY - footY) / legLength),
    hipHeights: detected.map((sample) => (groundY - hipCenterY(sample.landmarks, frameSize)) / legLength),
    groundY,
    legLength,
  };
}
