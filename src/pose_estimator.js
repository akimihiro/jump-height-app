// MediaPipe Pose Landmarker（Google が公開している学習済みの重み）で、1 コマごとに体の 33 点を推定する。

import {
  FilesetResolver,
  PoseLandmarker,
} from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/vision_bundle.mjs";

const WASM_DIRECTORY = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.21/wasm";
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

  // VIDEO モードは時刻が前のコマより後でないと受け付けないので、同じ動画を解析し直すときは時刻をずらす
  let timestampOffsetMs = 0;
  let latestTimestampMs = 0;

  return {
    /** 解析を始めるたびに呼んで、時刻のずらし幅を更新する。 */
    startNewVideo() {
      timestampOffsetMs = latestTimestampMs + 1000;
    },
    /** 動画に今映っているコマの 33 点（0〜1 の位置）を返す。人が見つからなければ null。 */
    detect(video, mediaTimeSeconds) {
      latestTimestampMs = timestampOffsetMs + mediaTimeSeconds * 1000;
      const result = landmarker.detectForVideo(video, latestTimestampMs);
      return result.landmarks[0] ?? null;
    },
  };
}
