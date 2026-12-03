// 動画から、指定したコマを順に取り出す。速い WebCodecs の方式（frame_decoder.js）を先に使い、
// 使えないか途中で失敗したコマは、1 コマずつシークして取り出す。
// 再生しながら拾う方式は、端末や画面の状態によってコマを取りこぼすので使わない。

import { openDecoder } from "./frame_decoder.js";
import { readFrameTimes } from "./frame_times.js";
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

/** 1 コマずつシークして、onFrame(絵, 何コマ目か) を呼ぶ。 */
async function readFramesBySeeking(video, frameTimes, frameIndices, onFrame) {
  const offset = SEEK_POSITION_IN_FRAME * typicalFrameInterval(frameTimes);
  const canvas = document.createElement("canvas");
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext("2d");
  video.pause();
  for (const frameIndex of frameIndices) {
    await seekTo(video, frameTimes[frameIndex] + offset);
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    await onFrame(canvas, frameIndex);
  }
}

/**
 * 動画を開き、すべてのコマの時刻 frameTimes（秒）と、コマを取り出す関数 readFrames を返す。
 * readFrames(frameIndices, onFrame) は、1 コマごとに onFrame(絵, 何コマ目か) を呼ぶ。
 */
export async function openVideoFrames(video, file) {
  await waitUntilLoaded(video);
  const frameTimes = await readFrameTimes(file);
  const warnAndUseSeeking = (error) => {
    console.warn("WebCodecs が使えないので、シークする方式で読みます", error);
    return null;
  };
  let decoder = await openDecoder(file, video.videoHeight > video.videoWidth).catch(warnAndUseSeeking);

  async function readFrames(frameIndices, onFrame) {
    const remaining = new Set(frameIndices);
    const handleFrame = (picture, frameIndex) => {
      remaining.delete(frameIndex);
      return onFrame(picture, frameIndex);
    };
    if (decoder) {
      await decoder.readFrames(frameIndices, handleFrame).catch((error) => (decoder = warnAndUseSeeking(error)));
    }
    if (remaining.size > 0) await readFramesBySeeking(video, frameTimes, [...remaining], handleFrame);
  }
  return { frameTimes, readFrames };
}
