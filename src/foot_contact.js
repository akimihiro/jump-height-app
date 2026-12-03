// 床の「つま先があった場所」に足が写っているかを画像で見て、離陸と着地の時刻を出す。
// 姿勢推定のつま先の点は、足先が下を向くと本物のつま先より 5cm ほど上に来て、滞空時間が長く出るので使わない。

import { crossingTime, median } from "./jump_detection.js";

// 見る場所の大きさ（つま先の点からの距離、脚の長さに対する割合）。かかとは先に上がるので、つま先側だけを見る
const PATCH = { behindToe: 0.03, aheadOfToe: 0.09, aboveToe: 0.04, belowToe: 0.05 };
// 「足が写っている度合い」（床だけ=0、足が着いている=1）がこれを横切った時刻を、離陸・着地とする。
// 見る場所とこの値は、離陸と着地の時刻がわかっている動画で、ずれが一番小さくなるように決めた
const CONTACT_LEVEL = 0.4;
// おおまかな離陸・着地の時刻から、前後どれだけのコマを見るか（秒）
const WATCH_SECONDS = 0.24;
// 足が確かに着いているコマ（離陸の何秒前か、着地の何秒後か）と、確かに離れているコマ（滞空の真ん中から前後何秒か）
const CONTACT_SECONDS = { takeoff: { min: 0.06, max: 0.16 }, landing: { min: 0.08, max: 0.2 } };
const MID_FLIGHT_SECONDS = 0.1;
// つま先の位置を決めるのに使う姿勢推定（離陸の何秒前か、着地の何秒後か）。
// かかとが上がるとつま先の点が前へずれるので、離陸の側はかかとが上がっているあいだのものだけを使う
const TOE_POSITION_SECONDS = { takeoff: { min: 0.02, max: 0.17 }, landing: { min: 0.06, max: 0.3 } };
// おおまかな時刻のずれで「確かに着いているコマ」を選びちがえないよう、出た時刻で選び直す回数
const REFINE_ROUNDS = 2;
// 足が着いているときと離れているときの見た目の差（明るさ 0〜255）がこれより小さければ、見分けられないとみなす
const MIN_CONTRAST = 8;

/** 片方の端（離陸か着地）について、つま先が床に着いていた場所を返す（画面の幅と高さに対する割合）。 */
function contactPatch(series, frameSize, edgeName, edgeTime) {
  const [leg] = series.legs;
  const secondsOnGround = (time) => (edgeName === "takeoff" ? edgeTime - time : time - edgeTime);
  const { min, max } = TOE_POSITION_SECONDS[edgeName];
  const standing = series.samples.filter(({ time }) => secondsOnGround(time) >= min && secondsOnGround(time) <= max);
  if (standing.length === 0) return null;
  const middleOf = (point, axis) => median(standing.map(({ landmarks }) => landmarks[point][axis]));
  const toeX = middleOf(leg.toe, "x") * frameSize.width;
  const toeY = middleOf(leg.toe, "y") * frameSize.height;
  const isFacingRight = middleOf(leg.toe, "x") >= middleOf(leg.heel, "x");
  const left = isFacingRight ? PATCH.behindToe : PATCH.aheadOfToe;
  return {
    x: (toeX - left * series.legLength) / frameSize.width,
    y: (toeY - PATCH.aboveToe * series.legLength) / frameSize.height,
    width: ((PATCH.behindToe + PATCH.aheadOfToe) * series.legLength) / frameSize.width,
    height: ((PATCH.aboveToe + PATCH.belowToe) * series.legLength) / frameSize.height,
  };
}

/** 絵の中の、決まった場所の色（赤・緑・青の並び）を読み取る関数を作る。 */
function createPatchReader() {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  return (picture, patch) => {
    const width = Math.max(1, Math.round(patch.width * picture.width));
    const height = Math.max(1, Math.round(patch.height * picture.height));
    canvas.width = width;
    canvas.height = height;
    context.drawImage(picture, -Math.round(patch.x * picture.width), -Math.round(patch.y * picture.height));
    return context.getImageData(0, 0, width, height).data.filter((_, index) => index % 4 !== 3);
  };
}

/** 何枚かの画像の、画素ごとの平均を返す。 */
function averageImage(images) {
  return Array.from(images[0], (_, pixel) => images.reduce((sum, image) => sum + image[pixel], 0) / images.length);
}

/**
 * 画像ごとの「足が写っている度合い」を返す。床だけの見た目なら 0、足が着いているときの見た目なら 1 になる。
 * contrast は、その 2 つの見た目の差の大きさ。
 */
export function footPresence(images, contactImages, airImages) {
  const floor = averageImage(airImages);
  const difference = averageImage(contactImages).map((value, pixel) => value - floor[pixel]);
  const power = difference.reduce((sum, value) => sum + value ** 2, 0);
  const presences = images.map(
    (image) => difference.reduce((sum, value, pixel) => sum + value * (image[pixel] - floor[pixel]), 0) / power,
  );
  return { presences, contrast: Math.sqrt(power / difference.length) };
}

/** 足が写っている度合いの並びから、離陸なら最後に離れた時刻、着地なら最初に着いた時刻を返す。なければ null。 */
export function contactEdgeTime(times, presences, edgeName) {
  const crossings = [];
  for (let index = 0; index < times.length - 1; index += 1) {
    const isTouching = presences[index] > CONTACT_LEVEL;
    const isNextTouching = presences[index + 1] > CONTACT_LEVEL;
    const isSameEdge = edgeName === "takeoff" ? isTouching && !isNextTouching : !isTouching && isNextTouching;
    if (isSameEdge) crossings.push(crossingTime(times, presences, index, CONTACT_LEVEL));
  }
  return (edgeName === "takeoff" ? crossings.at(-1) : crossings[0]) ?? null;
}

/** 集めた画像から、離陸か着地の時刻を出す。見分けられなければ null。 */
function refineEdge({ edgeName, roughTime, middleTime, shots }) {
  const airImages = shots.filter(({ time }) => Math.abs(time - middleTime) <= MID_FLIGHT_SECONDS);
  const nearEdge = shots.filter(({ time }) => Math.abs(time - roughTime) <= WATCH_SECONDS);
  const { min, max } = CONTACT_SECONDS[edgeName];
  let edgeTime = roughTime;
  for (let round = 0; round < REFINE_ROUNDS; round += 1) {
    const contactImages = nearEdge.filter(({ time }) => {
      const secondsOnGround = edgeName === "takeoff" ? edgeTime - time : time - edgeTime;
      return secondsOnGround >= min && secondsOnGround <= max;
    });
    if (contactImages.length === 0 || airImages.length === 0) return null;
    const pixelsOf = (chosen) => chosen.map(({ pixels }) => pixels);
    const [images, contact, air] = [nearEdge, contactImages, airImages].map(pixelsOf);
    const { presences, contrast } = footPresence(images, contact, air);
    if (contrast < MIN_CONTRAST) return null;
    edgeTime = contactEdgeTime(
      nearEdge.map(({ time }) => time),
      presences,
      edgeName,
    );
    if (edgeTime === null) return null;
  }
  return edgeTime;
}

/**
 * おおまかに見つけたジャンプの、離陸と着地の時刻を画像で出し直す。
 * 見分けられなかった端は、おおまかな時刻のまま isContactClear を false にする。
 * realFrameTimes は、動画のすべてのコマの実際の時刻（秒）。
 */
export async function refineJumpEdges(roughJumps, series, frameSize, realFrameTimes, readFrames) {
  const watches = roughJumps.flatMap((jump) =>
    ["takeoff", "landing"].map((edgeName) => {
      const roughTime = jump[`${edgeName}Time`];
      const middleTime = (jump.takeoffTime + jump.landingTime) / 2;
      return { edgeName, roughTime, middleTime, patch: contactPatch(series, frameSize, edgeName, roughTime), shots: [] };
    }),
  );
  const isWatching = ({ patch, roughTime, middleTime }, time) =>
    patch !== null &&
    (Math.abs(time - roughTime) <= WATCH_SECONDS || Math.abs(time - middleTime) <= MID_FLIGHT_SECONDS);

  const readPatch = createPatchReader();
  const frameIndices = realFrameTimes
    .map((_, index) => index)
    .filter((index) => watches.some((watch) => isWatching(watch, realFrameTimes[index])));
  await readFrames(frameIndices, (picture, frameIndex) => {
    const time = realFrameTimes[frameIndex];
    watches
      .filter((watch) => isWatching(watch, time))
      .forEach((watch) => watch.shots.push({ time, pixels: readPatch(picture, watch.patch) }));
  });
  watches.forEach((watch) => watch.shots.sort((a, b) => a.time - b.time));

  return roughJumps.map((jump, index) => {
    const [takeoffWatch, landingWatch] = watches.slice(2 * index, 2 * index + 2);
    const takeoffTime = refineEdge(takeoffWatch);
    const landingTime = refineEdge(landingWatch);
    return {
      takeoffTime: takeoffTime ?? jump.takeoffTime,
      landingTime: landingTime ?? jump.landingTime,
      isContactClear: takeoffTime !== null && landingTime !== null,
      contactPatches: { takeoff: takeoffWatch.patch, landing: landingWatch.patch },
    };
  });
}
