// MediaPipe Pose Landmarker（Google が公開している学習済みの重み）で、1 コマごとに体の 33 点を推定する。

import {
  FilesetResolver,
  PoseLandmarker,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/vision_bundle.mjs";

const WASM_DIRECTORY = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm";
// 推定器に伝えるコマの間隔（ミリ秒）。VIDEO モードは前のコマとならして点の動きを遅らせるので、
// 実際よりずっと長い間隔だと伝えて、ならしをほぼ効かなくする（離陸・着地が最大 1 コマほどずれるのを防ぐ）。
// 伝えられる時刻の上限が約 21 億ミリ秒なので、ページを開いたまま解析できるのは約 21 万コマ（250 本ほど）
const REPORTED_FRAME_INTERVAL_MS = 10_000;
// lite より遅いが、足先の点が安定する full を使う
const MODEL_DIRECTORY = "https://storage.googleapis.com/mediapipe-models/pose_landmarker";
const MODEL_URL = `${MODEL_DIRECTORY}/pose_landmarker_full/float16/1/pose_landmarker_full.task`;

/** 指定した計算先（GPU か CPU）で推定器を作る。 */
async function createLandmarker(delegate) {
  const vision = await FilesetResolver.forVisionTasks(WASM_DIRECTORY);
  return PoseLandmarker.createFromOptions(vision, {
    baseOptions: { modelAssetPath: MODEL_URL, delegate },
    runningMode: "VIDEO",
    numPoses: 1,
  });
}

/** 推定器を作る。GPU が使えない機種では CPU に切り替える。 */
export async function createPoseEstimator() {
  let landmarker;
  try {
    landmarker = await createLandmarker("GPU");
  } catch {
    landmarker = await createLandmarker("CPU");
  }

  let reportedTimeMs = 0;
  return {
    /** 渡された絵（動画の今のコマ）に映っている人の 33 点（0〜1 の位置）を返す。見つからなければ null。 */
    detect(picture) {
      reportedTimeMs += REPORTED_FRAME_INTERVAL_MS;
      return landmarker.detectForVideo(picture, reportedTimeMs).landmarks[0] ?? null;
    },
  };
}
