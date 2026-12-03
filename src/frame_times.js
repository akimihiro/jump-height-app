// 動画ファイル（MP4 / MOV）の目次を読んで、すべてのコマの表示時刻を取り出す。
// ブラウザの再生に頼ると、端末や画面の状態によってコマを取りこぼすため、ファイルに書かれた時刻を正とする。

import MP4Box from "https://cdn.jsdelivr.net/npm/mp4box@0.5.3/+esm";

const CHUNK_BYTES = 4 * 1024 * 1024;

/**
 * ファイルを少しずつ読み込み、目次（moov）を読み終えたところで止める。
 * ブラウザで録った動画は、目次が何十個にも分かれてファイル全体に散らばっているので、最後まで読む。
 */
async function readMovieInfo(file) {
  const movie = MP4Box.createFile();
  let info = null;
  let parseError = null;
  movie.onReady = (readyInfo) => (info = readyInfo);
  movie.onError = (message) => (parseError = new Error(message));

  let offset = 0;
  const hasAllFrameTimes = () => info !== null && !info.isFragmented;
  while (!hasAllFrameTimes() && !parseError && offset < file.size) {
    const buffer = await file.slice(offset, offset + CHUNK_BYTES).arrayBuffer();
    buffer.fileStart = offset;
    // 目次がファイルの後ろにあると、appendBuffer は次に読むべき位置を返してくる
    const nextOffset = movie.appendBuffer(buffer);
    offset = nextOffset > offset ? nextOffset : offset + buffer.byteLength;
  }
  movie.flush();
  if (parseError) throw parseError;
  if (!info) throw new Error("動画ファイルの目次を読めませんでした（MP4 か MOV で撮った動画を選んでください）");
  return { movie, info };
}

/**
 * すべてのコマの表示時刻（秒、最初のコマを 0 とする）を、早い順に返す。
 * 動画要素の currentTime と同じ時間軸になる。
 */
export async function readFrameTimes(file) {
  const { movie, info } = await readMovieInfo(file);
  const [videoTrack] = info.videoTracks;
  if (!videoTrack) throw new Error("動画のトラックが見つかりませんでした");

  const { samples } = movie.getTrackById(videoTrack.id);
  const presentationTimes = samples.map((sample) => sample.cts / sample.timescale).sort((a, b) => a - b);
  const firstTime = presentationTimes[0];
  return presentationTimes.map((time) => time - firstTime);
}
