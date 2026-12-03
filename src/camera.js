// カメラを開いて動画を撮る。画面の部品には触らない（画面は capture_screen.js）。

// 姿勢推定は縮めた画像でかけるので、解像度より 1 秒あたりのコマ数を優先する
const VIDEO_REQUEST = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 } };
const BITS_PER_SECOND = 8_000_000;
// 解析は MP4 のコマの時刻を読むので、MP4 で録れる端末だけを対象にする。H.264 ならどの端末でも読み返せる
const RECORDING_TYPES = ["video/mp4;codecs=avc1", "video/mp4"];

/** この端末が録れる MP4 の形式を返す。なければ undefined。 */
function supportedRecordingType() {
  if (!("MediaRecorder" in window)) return undefined;
  return RECORDING_TYPES.find((type) => MediaRecorder.isTypeSupported(type));
}

/** このブラウザで、その場で撮って解析できるかを返す。 */
export function canRecordHere() {
  return Boolean(navigator.mediaDevices?.getUserMedia) && supportedRecordingType() !== undefined;
}

/** カメラを開く。facingMode は "user"（画面側）か "environment"（背面）。 */
export function openCamera(facingMode) {
  return navigator.mediaDevices.getUserMedia({ audio: false, video: { ...VIDEO_REQUEST, facingMode } });
}

/** カメラを閉じる。 */
export function closeCamera(stream) {
  stream.getTracks().forEach((track) => track.stop());
}

/** カメラを開けなかった理由を、次にすることがわかる言葉にする。 */
export function cameraErrorMessage(error) {
  const reasons = {
    NotAllowedError: "カメラの使用が許可されていません。ブラウザの設定でこのページのカメラを許可してください。",
    NotFoundError: "カメラが見つかりません。",
    NotReadableError: "ほかのアプリがカメラを使っています。閉じてからもう一度押してください。",
  };
  const reason = reasons[error.name] ?? `撮影できませんでした（${error.message}）。`;
  return `${reason}「撮ってある動画を選ぶ」でも測れます。`;
}

/** 録画を始める。返り値の stop() を呼ぶと、撮れた動画（Blob）が手に入る。 */
export function startRecording(stream) {
  const mimeType = supportedRecordingType();
  const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: BITS_PER_SECOND });
  const chunks = [];
  recorder.addEventListener("dataavailable", (event) => chunks.push(event.data));
  const finished = new Promise((resolve, reject) => {
    recorder.addEventListener("stop", () => resolve(new Blob(chunks, { type: "video/mp4" })));
    recorder.addEventListener("error", (event) => reject(event.error ?? new Error("録画が途中で止まりました")));
  });
  recorder.start();
  return {
    stop() {
      if (recorder.state !== "inactive") recorder.stop();
      return finished;
    },
  };
}
