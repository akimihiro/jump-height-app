// 動画 1 本を解析して、ジャンプごとの値と注意点をまとめる。
// 姿勢推定は重いので 1 秒に 15 コマほどだけにかけ、跳んだ前後は全部のコマの足元の画像を見る。

import { detectCaptureMode, realSecondsPerMediaSecond } from "./capture_mode_detection.js";
import { refineJumpEdges } from "./foot_contact.js";
import { buildFootSeries } from "./foot_series.js";
import { openVideoFrames, typicalFrameInterval } from "./frame_reader.js";
import { findJumps } from "./jump_detection.js";
import { measureJumps, MIN_FPS_FOR_RSI_MOD } from "./jump_metrics.js";

const POSE_INTERVAL_SECONDS = 1 / 15;

/** 姿勢推定をかけるコマの番号を、だいたい POSE_INTERVAL_SECONDS おきに選ぶ。 */
function choosePoseFrames(frameTimes) {
  const step = Math.max(1, Math.round(POSE_INTERVAL_SECONDS / typicalFrameInterval(frameTimes)));
  return frameTimes.map((_, index) => index).filter((index) => index % step === 0);
}

/** 選んだコマに姿勢推定をかけて、時刻と 33 点の組を早い順に返す。 */
async function estimatePoses({ frameTimes, readFrames }, poseEstimator, onProgress) {
  const frameIndices = choosePoseFrames(frameTimes);
  const samples = [];
  await readFrames(frameIndices, (picture, frameIndex) => {
    samples.push({ mediaTime: frameTimes[frameIndex], landmarks: poseEstimator.detect(picture) });
    onProgress(samples.length / frameIndices.length);
  });
  return samples.sort((a, b) => a.mediaTime - b.mediaTime);
}

/** 動画全体についての注意書き（人が映っていない・撮影モードが不明・コマ数が少ない）を返す。 */
function videoWarnings({ jumpCount, detectedRatio, isModeUnknown, recordingFps }) {
  const warnings = [];
  // 跳んだあとスマホへ歩いてくると体が画面から外れるが、跳躍が見つかっていれば問題ない
  if (jumpCount === 0 && detectedRatio < 0.9) {
    warnings.push("人が見つからないコマが多い動画です。全身と足先が映るように撮ってください。");
  }
  if (isModeUnknown) warnings.push("撮影モードを自動で判定できなかったので、ふつうの動画として計算しました。");
  if (recordingFps < MIN_FPS_FOR_RSI_MOD) {
    warnings.push(`この動画は1秒に${Math.round(recordingFps)}コマなので、RSImodは出ません（60コマなら出ます）。`);
  }
  return warnings;
}

/**
 * 動画を解析して、ジャンプの一覧・平均・時系列・注意点を返す。
 * captureMode が "auto" なら、空中の腰の動きから撮影モードを判定する。
 */
export async function analyzeJumpVideo(video, videoFile, poseEstimator, captureMode, onProgress) {
  const frames = await openVideoFrames(video, videoFile);
  const frameSize = { width: video.videoWidth, height: video.videoHeight };
  const samples = await estimatePoses(frames, poseEstimator, onProgress);
  const seriesAtScale = (scale) =>
    buildFootSeries(
      samples.map((sample) => ({ ...sample, time: sample.mediaTime * scale })),
      frameSize,
    );

  const frameInterval = typicalFrameInterval(frames.frameTimes);
  const detectedMode = captureMode === "auto" ? detectCaptureMode(seriesAtScale, frameInterval) : null;
  const usedMode = captureMode === "auto" ? (detectedMode ?? "normal") : captureMode;
  const scale = realSecondsPerMediaSecond(usedMode, frameInterval);
  const series = seriesAtScale(scale);
  const recordingFps = 1 / (frameInterval * scale);
  const realFrameTimes = frames.frameTimes.map((time) => time * scale);
  const jumps = await refineJumpEdges(findJumps(series), series, frameSize, realFrameTimes, frames.readFrames);

  return {
    ...measureJumps(series, jumps, realFrameTimes, recordingFps),
    series,
    frameSize,
    frameTimes: frames.frameTimes,
    realFrameTimes,
    captureMode: usedMode,
    wasModeDetected: detectedMode !== null,
    warnings: videoWarnings({
      jumpCount: jumps.length,
      detectedRatio: series.samples.length / samples.length,
      isModeUnknown: captureMode === "auto" && detectedMode === null,
      recordingFps,
    }),
  };
}
