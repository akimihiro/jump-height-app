// 離陸と着地の前後のコマの、足元を拡大した画像を作る。判定を目で確かめるため。

import { seekTo } from "./frame_reader.js";

const THUMBNAIL_SIZE = 132;
// 足元の画像の一辺（脚の長さに対する割合）
const VIEW_SIZE = 0.6;
// シーク先を 1 コマの途中にして、前のコマが出てしまうのを防ぐ
const SEEK_OFFSET_SECONDS = 0.001;

/** 今映っているコマから、見る場所（patch）のまわりを切り出したキャンバスを返す。 */
function drawFeet(video, patch, series, frameSize) {
  const canvas = Object.assign(document.createElement("canvas"), { width: THUMBNAIL_SIZE, height: THUMBNAIL_SIZE });
  const viewSize = VIEW_SIZE * series.legLength;
  const left = (patch.x + patch.width / 2) * frameSize.width - viewSize / 2;
  const top = (patch.y + patch.height / 2) * frameSize.height - 0.7 * viewSize;
  canvas.getContext("2d").drawImage(video, left, top, viewSize, viewSize, 0, 0, THUMBNAIL_SIZE, THUMBNAIL_SIZE);
  return canvas;
}

/** 1 つのコマを取り出して、説明つきの画像にする。 */
async function captureFeet(video, mediaTime, patch, series, frameSize, caption) {
  await seekTo(video, mediaTime + SEEK_OFFSET_SECONDS);
  const figure = document.createElement("figure");
  const figcaption = Object.assign(document.createElement("figcaption"), { textContent: caption });
  figure.append(drawFeet(video, patch, series, frameSize), figcaption);
  return figure;
}

/** 1 回のジャンプについて、離陸の直前・直後と着地の直前・直後の 4 コマの足元を返す。 */
export async function captureEventFrames(video, jump, { series, frameSize, frameTimes, realFrameTimes }) {
  const edges = [
    { label: "離陸", time: jump.takeoffTime, patch: jump.contactPatches.takeoff },
    { label: "着地", time: jump.landingTime, patch: jump.contactPatches.landing },
  ];
  const figures = [];
  for (const { label, time, patch } of edges) {
    if (!patch) continue;
    const afterIndex = realFrameTimes.findIndex((frameTime) => frameTime >= time);
    const frames = [
      { index: afterIndex - 1, caption: `${label}の直前` },
      { index: afterIndex, caption: `${label}の直後` },
    ];
    for (const { index, caption } of frames) {
      // シークは同時に走らせると混ざるので、1 コマずつ順に取り出す
      figures.push(await captureFeet(video, frameTimes[index], patch, series, frameSize, caption));
    }
  }
  return figures;
}
