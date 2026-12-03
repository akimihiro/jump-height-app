// 動画 1 本を解析して、ジャンプごとの値と注意点をまとめる。

import { detectCaptureMode, realSecondsPerMediaSecond } from "./capture_mode_detection.js";
import { buildFootSeries } from "./foot_series.js";
import { decodePoseFrames } from "./frame_decoder.js";
import { readPoseFrames } from "./frame_reader.js";
import { readFrameTimes } from "./frame_times.js";
import { measureJumps } from "./jump_metrics.js";

/** 時系列の時刻を、ファイルの時間から実際の時間に直す（値はそのまま）。 */
function withTimeScale(series, scale) {
  return {
    ...series,
    times: series.times.map((time) => time * scale),
    samples: series.samples.map((sample) => ({ ...sample, time: sample.time * scale })),
  };
}

/** 人が見つからないコマが多すぎないかを確かめ、注意書きを返す。 */
function videoWarnings(detectedRatio, wasModeDetected, requestedMode) {
  const warnings = [];
  if (detectedRatio < 0.9) warnings.push("人が見つからないコマが多い動画です。全身と足先が映るように撮ってください。");
  if (requestedMode === "auto" && !wasModeDetected) {
    warnings.push("撮影モードを自動で判定できなかったので、ふつうの動画として計算しました。");
  }
  return warnings;
}

/**
 * すべてのコマの姿勢推定の結果を集める。速い WebCodecs の方式を先に試し、
 * この端末で使えないか途中で失敗したら、1 コマずつシークする方式でやり直す。
 */
async function readAllPoseFrames(video, videoFile, poseEstimator, onProgress) {
  try {
    const decoded = await decodePoseFrames(videoFile, poseEstimator, onProgress);
    if (decoded) return { ...decoded, method: "WebCodecs" };
  } catch (error) {
    console.warn("WebCodecs でのデコードに失敗したので、シークする方式でやり直します", error);
  }
  const frameTimes = await readFrameTimes(videoFile);
  return { ...(await readPoseFrames(video, poseEstimator, frameTimes, onProgress)), method: "seek" };
}

/**
 * 動画を解析して、ジャンプの一覧・平均・時系列・注意点を返す。
 * captureMode が "auto" なら、空中の腰の動きから撮影モードを判定する。
 */
export async function analyzeJumpVideo(video, videoFile, poseEstimator, captureMode, onProgress) {
  const { samples, frameInterval, method } = await readAllPoseFrames(video, videoFile, poseEstimator, onProgress);
  const frameSize = { width: video.videoWidth, height: video.videoHeight };
  const mediaSamples = samples.map((sample) => ({ ...sample, time: sample.mediaTime }));
  const mediaSeries = buildFootSeries(mediaSamples, frameSize);

  const detected = captureMode === "auto" ? detectCaptureMode(mediaSeries, frameInterval) : null;
  const usedMode = captureMode === "auto" ? (detected?.mode ?? "normal") : captureMode;
  const scale = realSecondsPerMediaSecond(usedMode, frameInterval);
  const series = withTimeScale(mediaSeries, scale);
  const recordingFps = 1 / (frameInterval * scale);
  return {
    ...measureJumps(series, recordingFps),
    series,
    frameSize,
    captureMode: usedMode,
    wasModeDetected: Boolean(detected),
    frameReadingMethod: method,
    warnings: videoWarnings(series.samples.length / samples.length, Boolean(detected), captureMode),
  };
}
