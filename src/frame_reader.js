// 動画のすべてのコマへ順にシークして、コマごとに姿勢推定をかける。
// 再生しながら拾う方式は、端末や画面の状態によってコマを取りこぼすので使わない。

import { median } from "./jump_detection.js";

// コマの境目ちょうどにシークすると前のコマが出ることがあるので、コマの途中を狙う
const SEEK_POSITION_IN_FRAME = 0.25;

/** 指定した時刻へシークし、そのコマが表示できるようになるまで待つ。 */
export function seekTo(video, mediaTime) {
  return new Promise((resolve) => {
    video.addEventListener("seeked", resolve, { once: true });
    video.currentTime = mediaTime;
  });
}

/** 動画の最初のコマが読み込まれるまで待つ。 */
function waitUntilLoaded(video) {
  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return Promise.resolve();
  return new Promise((resolve) => video.addEventListener("loadeddata", resolve, { once: true }));
}

/** コマの時刻の並びから、ふだんのコマの間隔（秒）を返す。 */
export function typicalFrameInterval(frameTimes) {
  return median(frameTimes.slice(1).map((time, index) => time - frameTimes[index]));
}

/** すべてのコマについて、時刻と姿勢推定の結果（33 点）の組を集める。 */
export async function readPoseFrames(video, poseEstimator, frameTimes, onProgress) {
  await waitUntilLoaded(video);
  video.pause();
  const frameInterval = typicalFrameInterval(frameTimes);
  poseEstimator.startNewVideo();

  const samples = [];
  for (const [index, mediaTime] of frameTimes.entries()) {
    await seekTo(video, mediaTime + SEEK_POSITION_IN_FRAME * frameInterval);
    samples.push({ mediaTime, landmarks: poseEstimator.detect(video, mediaTime) });
    onProgress((index + 1) / frameTimes.length);
  }
  return { samples, frameInterval };
}
