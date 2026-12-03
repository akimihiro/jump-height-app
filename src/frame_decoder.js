// 動画のすべてのコマを、WebCodecs で頭から順に 1 回ずつデコードし、コマごとに姿勢推定をかける。
// 1 コマずつシークする方式より何倍も速い（シークのたびに前のキーフレームからデコードし直さずに済むため）。
// この端末で使えないときは null を返し、シークする方式（frame_reader.js）に任せる。

import MP4Box from "https://cdn.jsdelivr.net/npm/mp4box@0.5.3/+esm";
import { typicalFrameInterval } from "./frame_reader.js";

const CHUNK_BYTES = 4 * 1024 * 1024;
// 姿勢推定に渡す画像の長いほうの辺。推定は内部で縮めるので、元の解像度のまま渡しても精度は上がらない
const ANALYSIS_LONG_SIDE = 720;
// デコーダーに先に渡しておくコマの数の上限（多すぎると、まだ使っていないコマで端末のメモリがあふれる）
const MAX_QUEUED_CHUNKS = 8;
const QUEUE_POLL_MILLISECONDS = 4;
// デコードできたコマがこの割合より少なければ、この方式は使わない
const MIN_DECODED_RATIO = 0.98;

/** ファイル全体を mp4box に流し込み、動画のトラックの情報とすべてのコマのデータを集める。 */
async function demux(file) {
  const movie = MP4Box.createFile();
  const encodedSamples = [];
  let track = null;
  let parseError = null;
  movie.onError = (message) => (parseError = new Error(message));
  movie.onReady = (info) => {
    [track] = info.videoTracks;
    if (!track) return;
    movie.setExtractionOptions(track.id, null, { nbSamples: 1000 });
    movie.start();
  };
  movie.onSamples = (_trackId, _user, samples) => encodedSamples.push(...samples);

  for (let offset = 0; offset < file.size && !parseError; offset += CHUNK_BYTES) {
    const buffer = await file.slice(offset, offset + CHUNK_BYTES).arrayBuffer();
    buffer.fileStart = offset;
    movie.appendBuffer(buffer);
  }
  movie.flush();
  if (parseError) throw parseError;
  if (!track) throw new Error("動画のトラックが見つかりませんでした");
  return { movie, track, encodedSamples };
}

/** デコーダーの設定に必要な、コーデック固有の情報（avcC や hvcC の中身）を取り出す。 */
function decoderDescription(movie, trackId) {
  const entries = movie.getTrackById(trackId).mdia.minf.stbl.stsd.entries;
  for (const entry of entries) {
    const box = entry.avcC ?? entry.hvcC ?? entry.vpcC ?? entry.av1C;
    if (!box) continue;
    const stream = new MP4Box.DataStream(undefined, 0, MP4Box.DataStream.BIG_ENDIAN);
    box.write(stream);
    // 先頭の 8 バイトは箱の大きさと名前なので除く
    return new Uint8Array(stream.buffer, 8);
  }
  return undefined;
}

/** 動画の向きの行列から、表示のときに時計回りに何度回すか（0・90・180・270）を返す。 */
function displayRotationDegrees(matrix) {
  if (!matrix) return 0;
  const degrees = Math.round((Math.atan2(matrix[1], matrix[0]) * 180) / Math.PI);
  return ((degrees % 360) + 360) % 360;
}

/** デコードしたコマを、表示の向きに回して縮めたキャンバスに描く。 */
function drawUpright(frame, rotation, canvas) {
  const sourceWidth = frame.displayWidth;
  const sourceHeight = frame.displayHeight;
  const isSideways = rotation === 90 || rotation === 270;
  const uprightWidth = isSideways ? sourceHeight : sourceWidth;
  const uprightHeight = isSideways ? sourceWidth : sourceHeight;
  const scale = Math.min(1, ANALYSIS_LONG_SIDE / Math.max(uprightWidth, uprightHeight));
  canvas.width = Math.round(uprightWidth * scale);
  canvas.height = Math.round(uprightHeight * scale);

  const context = canvas.getContext("2d");
  context.save();
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((rotation * Math.PI) / 180);
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;
  context.drawImage(frame, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
  context.restore();
}

/** この端末で、この動画を WebCodecs でデコードできるかを返す。 */
async function canDecode(config) {
  if (!("VideoDecoder" in window)) return false;
  try {
    const support = await VideoDecoder.isConfigSupported(config);
    return support.supported === true;
  } catch {
    return false;
  }
}

/**
 * すべてのコマを順にデコードして、時刻と姿勢推定の結果（33 点）の組を集める。
 * この端末で使えなければ null を返す（呼び出し側はシークする方式に切り替える）。
 */
export async function decodePoseFrames(file, poseEstimator, onProgress) {
  if (!("VideoDecoder" in window)) return null;
  const { movie, track, encodedSamples } = await demux(file);
  const config = {
    codec: track.codec,
    codedWidth: track.video.width,
    codedHeight: track.video.height,
    description: decoderDescription(movie, track.id),
  };
  if (!(await canDecode(config))) return null;

  const firstPresentationSeconds = Math.min(...encodedSamples.map((sample) => sample.cts / sample.timescale));
  const rotation = displayRotationDegrees(track.matrix);
  const canvas = document.createElement("canvas");
  const samples = [];
  let decodeError = null;

  const decoder = new VideoDecoder({
    output: (frame) => {
      // ファイル上の表示時刻（最初のコマを 0 とする）。シークする方式と同じ時間軸にそろえる
      const mediaTime = frame.timestamp / 1e6 - firstPresentationSeconds;
      // 姿勢推定（VIDEO モード）は時刻が戻ると受け付けないので、万一順番が乱れたコマは使わない
      const isInOrder = samples.length === 0 || mediaTime > samples.at(-1).mediaTime;
      if (isInOrder) {
        drawUpright(frame, rotation, canvas);
        samples.push({ mediaTime, landmarks: poseEstimator.detect(canvas, mediaTime) });
      }
      frame.close();
      onProgress(samples.length / encodedSamples.length);
    },
    error: (error) => (decodeError = error),
  });
  decoder.configure(config);
  poseEstimator.startNewVideo();

  for (const sample of encodedSamples) {
    if (decodeError) break;
    decoder.decode(
      new EncodedVideoChunk({
        type: sample.is_sync ? "key" : "delta",
        timestamp: (sample.cts * 1e6) / sample.timescale,
        duration: (sample.duration * 1e6) / sample.timescale,
        data: sample.data,
      }),
    );
    // 先に渡しすぎないよう、デコーダーの手元が少なくなるまで待つ（dequeue イベントがない端末もあるので少しずつ待つ）
    while (decoder.decodeQueueSize > MAX_QUEUED_CHUNKS && !decodeError) {
      await new Promise((resolve) => setTimeout(resolve, QUEUE_POLL_MILLISECONDS));
    }
  }
  if (!decodeError) await decoder.flush();
  decoder.close();
  if (decodeError) throw decodeError;
  // コマが大きく欠けたときは、シークする方式でやり直してもらう
  if (samples.length < MIN_DECODED_RATIO * encodedSamples.length) return null;

  return { samples, frameInterval: typicalFrameInterval(samples.map((sample) => sample.mediaTime)) };
}
