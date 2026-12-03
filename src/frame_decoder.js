// 動画のコマを WebCodecs でデコードして取り出す。1 コマずつシークする方式（frame_reader.js）より何倍も速い。
// この端末で使えないときは null を返し、シークする方式に任せる。

import MP4Box from "https://cdn.jsdelivr.net/npm/mp4box@0.5.3/+esm";

const CHUNK_BYTES = 4 * 1024 * 1024;
// 取り出す絵の長いほうの辺の上限
const MAX_LONG_SIDE = 1280;
// デコーダーに先に渡しておくコマの数の上限（多すぎると、まだ使っていないコマで端末のメモリがあふれる）
const MAX_QUEUED_CHUNKS = 4;
const POLL_MILLISECONDS = 4;
// これだけ待っても次のコマが出てこなければ、デコーダーが止まったとみなす
const STALL_MILLISECONDS = 8000;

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

/** デコードしたコマを、表示の向きに回してキャンバスに描く。 */
function drawUpright(frame, rotation, canvas) {
  const sourceWidth = frame.displayWidth;
  const sourceHeight = frame.displayHeight;
  const isSideways = rotation === 90 || rotation === 270;
  const uprightWidth = isSideways ? sourceHeight : sourceWidth;
  const uprightHeight = isSideways ? sourceWidth : sourceHeight;
  const scale = Math.min(1, MAX_LONG_SIDE / Math.max(uprightWidth, uprightHeight));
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

/** コマの時刻を、デコーダーに渡す単位（マイクロ秒の整数）で返す。 */
function timestampOf(sample) {
  return Math.round((sample.cts * 1e6) / sample.timescale);
}

/** 必要なコマをデコードするのに要るデータだけを、キーフレームで区切ったまとまりごとに選ぶ。 */
function selectSamples(encodedSamples, isWanted) {
  const groups = [];
  encodedSamples.forEach((sample) => {
    if (sample.is_sync || groups.length === 0) groups.push([]);
    groups.at(-1).push(sample);
  });
  return groups.filter((group) => group.some(isWanted)).flat();
}

/** ほかの処理（画面の描き直しなど）に順番を回す。 */
function pause(milliseconds = 0) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/**
 * 動画を開いて、指定したコマ（何コマ目か）を順に取り出す関数 readFrames を返す。
 * readFrames は 1 コマごとに onFrame(絵, 何コマ目か) を呼ぶ。この端末で使えなければ null を返す。
 */
export async function openDecoder(file, isPortrait) {
  if (!("VideoDecoder" in window)) return null;
  const { movie, track, encodedSamples } = await demux(file);
  const config = {
    codec: track.codec,
    codedWidth: track.video.width,
    codedHeight: track.video.height,
    description: decoderDescription(movie, track.id),
  };
  if (!(await canDecode(config))) return null;

  const timestamps = encodedSamples.map(timestampOf).sort((a, b) => a - b);
  const frameIndexByTimestamp = new Map(timestamps.map((timestamp, index) => [timestamp, index]));
  const rotation = displayRotationDegrees(track.matrix);
  const canvas = document.createElement("canvas");

  async function readFrames(frameIndices, onFrame) {
    const wanted = new Set(frameIndices);
    const waitingFrames = [];
    let decodeError = null;
    let lastProgressAt = performance.now();
    const decoder = new VideoDecoder({
      output: (frame) => {
        lastProgressAt = performance.now();
        if (wanted.has(frameIndexByTimestamp.get(frame.timestamp))) waitingFrames.push(frame);
        else frame.close();
      },
      error: (error) => (decodeError = error),
    });

    /** 出てきたコマを 1 枚ずつ使い、少し待つ。1 枚ごとに画面の描き直しへ順番を回すので、画面が固まらない。 */
    async function useWaitingFrames() {
      if (decodeError) throw decodeError;
      if (performance.now() - lastProgressAt > STALL_MILLISECONDS) throw new Error("デコーダーが止まりました");
      while (waitingFrames.length > 0) {
        const frame = waitingFrames.shift();
        const frameIndex = frameIndexByTimestamp.get(frame.timestamp);
        drawUpright(frame, rotation, canvas);
        frame.close();
        // 端末によっては動画の向きの情報が違う形で入っていて、横倒しで読んでしまうことがある
        if (canvas.height > canvas.width !== isPortrait) throw new Error("動画の向きを正しく読めませんでした");
        await onFrame(canvas, frameIndex);
        await pause();
        lastProgressAt = performance.now();
      }
    }

    try {
      decoder.configure(config);
      const isWanted = (sample) => wanted.has(frameIndexByTimestamp.get(timestampOf(sample)));
      for (const sample of selectSamples(encodedSamples, isWanted)) {
        const type = sample.is_sync ? "key" : "delta";
        decoder.decode(new EncodedVideoChunk({ type, timestamp: timestampOf(sample), data: sample.data }));
        await useWaitingFrames();
        while (decoder.decodeQueueSize > MAX_QUEUED_CHUNKS) {
          await pause(POLL_MILLISECONDS);
          await useWaitingFrames();
        }
      }
      let isFlushed = false;
      decoder.flush().then(
        () => (isFlushed = true),
        (error) => (decodeError ??= error),
      );
      while (!isFlushed || waitingFrames.length > 0) {
        await useWaitingFrames();
        await pause(POLL_MILLISECONDS);
      }
    } finally {
      waitingFrames.forEach((frame) => frame.close());
      if (decoder.state !== "closed") decoder.close();
    }
  }

  return { readFrames };
}
