// 離陸と着地の前後のコマを小さな画像にして、足の点と床の線を重ねる。判定を目で確かめるため。

import { toPixels } from "./foot_series.js";
import { seekTo } from "./frame_reader.js";

const THUMBNAIL_WIDTH = 132;
// シーク先を 1 コマの途中にして、前のコマが出てしまうのを防ぐ
const SEEK_OFFSET_SECONDS = 0.001;

/** 今映っているコマを縮小して描き、足の点と床の線を重ねたキャンバスを返す。 */
function drawThumbnail(video, landmarks, series, frameSize) {
  const scale = THUMBNAIL_WIDTH / frameSize.width;
  const canvas = document.createElement("canvas");
  canvas.width = THUMBNAIL_WIDTH;
  canvas.height = Math.round(frameSize.height * scale);
  const context = canvas.getContext("2d");
  context.drawImage(video, 0, 0, canvas.width, canvas.height);

  context.strokeStyle = "#ffffff";
  context.setLineDash([4, 3]);
  context.beginPath();
  context.moveTo(0, series.groundY * scale);
  context.lineTo(canvas.width, series.groundY * scale);
  context.stroke();

  context.fillStyle = "#ff3b30";
  series.legs.forEach((leg) => {
    [leg.heel, leg.toe].forEach((pointIndex) => {
      const point = toPixels(landmarks[pointIndex], frameSize);
      context.beginPath();
      context.arc(point.x * scale, point.y * scale, 2.5, 0, 2 * Math.PI);
      context.fill();
    });
  });
  return canvas;
}

/** 1 つのコマを取り出して、説明つきの画像にする。 */
async function captureFrame(video, sample, series, frameSize, caption) {
  await seekTo(video, sample.mediaTime + SEEK_OFFSET_SECONDS);
  const figure = document.createElement("figure");
  figure.append(drawThumbnail(video, sample.landmarks, series, frameSize));
  const figcaption = document.createElement("figcaption");
  figcaption.textContent = caption;
  figure.append(figcaption);
  return figure;
}

/** 時刻の直前と直後のコマの番号を返す（手で直した時刻にも使えるよう、番号ではなく時刻から探す）。 */
function framesAround(times, eventTime) {
  const firstAfter = times.findIndex((time) => time >= eventTime);
  const afterIndex = firstAfter === -1 ? times.length - 1 : Math.max(1, firstAfter);
  return { beforeIndex: afterIndex - 1, afterIndex };
}

/** 1 回のジャンプについて、離陸の直前・直後と着地の直前・直後の 4 コマを返す。 */
export async function captureEventFrames(video, jump, series, frameSize) {
  const takeoff = framesAround(series.times, jump.takeoffTime);
  const landing = framesAround(series.times, jump.landingTime);
  const frames = [
    { index: takeoff.beforeIndex, caption: "離陸の直前" },
    { index: takeoff.afterIndex, caption: "離陸の直後" },
    { index: landing.beforeIndex, caption: "着地の直前" },
    { index: landing.afterIndex, caption: "着地の直後" },
  ];
  const figures = [];
  for (const frame of frames) {
    // シークは同時に走らせると混ざるので、1 コマずつ順に取り出す
    figures.push(await captureFrame(video, series.samples[frame.index], series, frameSize, frame.caption));
  }
  return figures;
}
