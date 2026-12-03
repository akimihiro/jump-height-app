// 撮影の画面。カメラを映し、数え終わったら録画を始め、3 回の跳ぶ合図を出して、自動で止める。

import { cameraErrorMessage, closeCamera, openCamera, startRecording } from "./camera.js";
import { createCueSound } from "./cue_sound.js";
import { loadSetting, saveSetting } from "./settings.js";

// スタートを押してから、スマホを離れて立つまでの時間
const COUNTDOWN_SECONDS = 5;
// 録画が始まってから、跳ぶ合図を出す時刻（秒）。立ち止まっている時間がないと、床の高さとしゃがみ始めを測れない
const JUMP_CUE_SECONDS = [2, 6, 10];
const RECORDING_SECONDS = 13.5;
const COUNT_BEEP = { frequency: 660, seconds: 0.1 };
const JUMP_BEEP = { frequency: 1320, seconds: 0.35 };
const FINISH_BEEP = { frequency: 440, seconds: 0.6 };

const elements = {
  screen: document.querySelector("#capture-screen"),
  preview: document.querySelector("#camera-preview"),
  cue: document.querySelector("#capture-cue"),
  closeButton: document.querySelector("#capture-close"),
  switchButton: document.querySelector("#capture-switch"),
  startButton: document.querySelector("#capture-start"),
};

/** 途中で閉じられたことを表す。 */
class CaptureCancelled extends Error {}

/** seconds 秒待つ。途中で閉じられたら CaptureCancelled を投げる。 */
function wait(seconds, cancelSignal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, seconds * 1000);
    cancelSignal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(new CaptureCancelled());
    });
  });
}

/** 画面の真ん中に大きく合図を出す。 */
function showCue(text, isJump = false) {
  elements.cue.textContent = text;
  elements.screen.classList.toggle("is-jump", isJump);
}

/** 数え終わるまで、1 秒ごとに残りの秒数を出す。 */
async function countDown(sound, cancelSignal) {
  for (let remaining = COUNTDOWN_SECONDS; remaining > 0; remaining -= 1) {
    showCue(String(remaining));
    sound.beep(COUNT_BEEP.frequency, COUNT_BEEP.seconds);
    await wait(1, cancelSignal);
  }
}

/** 録画のあいだ、決めた時刻に跳ぶ合図を出す。 */
async function giveJumpCues(sound, cancelSignal) {
  let elapsed = 0;
  for (const [index, cueSeconds] of JUMP_CUE_SECONDS.entries()) {
    showCue("止まる");
    await wait(cueSeconds - elapsed, cancelSignal);
    showCue(`跳ぶ ${index + 1}`, true);
    sound.beep(JUMP_BEEP.frequency, JUMP_BEEP.seconds);
    await wait(1, cancelSignal);
    elapsed = cueSeconds + 1;
  }
  showCue("止まる");
  await wait(RECORDING_SECONDS - elapsed, cancelSignal);
}

/** カメラを開いて画面に映す。画面側のカメラは、鏡と同じ向きに映す。 */
async function showCamera(facingMode) {
  const stream = await openCamera(facingMode);
  elements.preview.srcObject = stream;
  elements.preview.classList.toggle("is-mirrored", facingMode === "user");
  return stream;
}

/** 撮影の準備ができるまで待ち、スタートが押されたら音の道具を返す。その間、カメラの切り替えも受け付ける。 */
function waitForStart(camera, cancelSignal) {
  return new Promise((resolve, reject) => {
    const options = { signal: cancelSignal };
    cancelSignal.addEventListener("abort", () => reject(new CaptureCancelled()));
    elements.startButton.addEventListener("click", () => resolve(createCueSound()), { ...options, once: true });
    elements.switchButton.addEventListener("click", () => camera.switch().catch(reject), options);
  });
}

/** いま開いているカメラ（stream）と、前後の切り替えをまとめて扱う。 */
async function createCamera() {
  const camera = {
    facingMode: loadSetting("cameraFacing") ?? "user",
    stream: null,
    async switch() {
      closeCamera(camera.stream);
      camera.facingMode = camera.facingMode === "user" ? "environment" : "user";
      camera.stream = await showCamera(camera.facingMode);
      saveSetting("cameraFacing", camera.facingMode);
    },
  };
  camera.stream = await showCamera(camera.facingMode);
  return camera;
}

/** 数え始めてから録画が終わるまでを進め、撮れた動画を返す。 */
async function recordWithCues(stream, sound, cancelSignal) {
  await countDown(sound, cancelSignal);
  const recording = startRecording(stream);
  try {
    await giveJumpCues(sound, cancelSignal);
    sound.beep(FINISH_BEEP.frequency, FINISH_BEEP.seconds);
  } finally {
    // 途中で閉じられたときも、録画は必ず止める
    recording.stop();
  }
  return recording.stop();
}

/**
 * 撮影の画面を開き、3 回跳ぶところを撮って動画（Blob）を返す。途中で閉じられたら null。
 * カメラを開けなかったときは、次にすることを書いた Error を投げる。
 */
export async function captureJumpVideo() {
  const cancellation = new AbortController();
  elements.closeButton.addEventListener("click", () => cancellation.abort(), { once: true });
  let camera = null;
  let sound = null;
  try {
    camera = await createCamera();
    elements.screen.hidden = false;
    elements.screen.classList.remove("is-recording");
    showCue("");
    sound = await waitForStart(camera, cancellation.signal);
    elements.screen.classList.add("is-recording");
    return await recordWithCues(camera.stream, sound, cancellation.signal);
  } catch (error) {
    if (error instanceof CaptureCancelled) return null;
    throw new Error(cameraErrorMessage(error));
  } finally {
    elements.screen.hidden = true;
    sound?.close();
    if (camera) closeCamera(camera.stream);
    elements.preview.srcObject = null;
  }
}
