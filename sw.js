// ホーム画面から開いたときに、電波が弱くてもすぐ立ち上がるよう、アプリのファイルと姿勢推定のモデルを端末に保存する。
// アプリを更新したら CACHE_VERSION を上げる（古い保存分を消して、新しいファイルを使わせるため）。

const CACHE_VERSION = "jump-height-v10";

const APP_FILES = [
  "./",
  "./index.html",
  "./style.css",
  "./manifest.webmanifest",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/apple-touch-icon.png",
  "./src/main.js",
  "./src/analysis.js",
  "./src/camera.js",
  "./src/capture_mode.js",
  "./src/capture_mode_detection.js",
  "./src/capture_screen.js",
  "./src/config.js",
  "./src/chart.js",
  "./src/countermovement.js",
  "./src/cue_sound.js",
  "./src/event_frames.js",
  "./src/frame_decoder.js",
  "./src/foot_contact.js",
  "./src/foot_series.js",
  "./src/frame_reader.js",
  "./src/free_fall.js",
  "./src/frame_times.js",
  "./src/history_comparison.js",
  "./src/jump_detection.js",
  "./src/jump_metrics.js",
  "./src/pose_estimator.js",
  "./src/record_sender.js",
  "./src/sender_panel.js",
  "./src/settings.js",
];

// 外部から読むライブラリとモデル。版を固定した URL なので、一度保存すれば中身は変わらない
const SAVABLE_ORIGINS = ["https://cdn.jsdelivr.net", "https://storage.googleapis.com"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_VERSION).then((cache) => cache.addAll(APP_FILES)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(names.filter((name) => name !== CACHE_VERSION).map((name) => caches.delete(name)))),
  );
  self.clients.claim();
});

/** 保存してよい通信かを返す。記録の送信（GET 以外）や、ほかのサイトへの通信は保存しない。 */
function isSavable(request) {
  if (request.method !== "GET") return false;
  const url = new URL(request.url);
  return url.origin === self.location.origin || SAVABLE_ORIGINS.includes(url.origin);
}

/**
 * 通信して手に入れた中身を保存してから返す。
 * isFreshRequired のときは、ブラウザが覚えている古い中身を使わずにサーバーへ確かめに行く
 * （GitHub Pages は 10 分ほど覚えさせるので、更新してもすぐに反映されないため）。
 */
function fetchAndSave(request, isFreshRequired = false) {
  const outgoing = isFreshRequired ? new Request(request, { cache: "no-cache" }) : request;
  return fetch(outgoing).then((response) => {
    if (response.ok) {
      const copy = response.clone();
      caches.open(CACHE_VERSION).then((cache) => cache.put(request, copy));
    }
    return response;
  });
}

self.addEventListener("fetch", (event) => {
  if (!isSavable(event.request)) return;
  const isAppFile = new URL(event.request.url).origin === self.location.origin;
  if (isAppFile) {
    // アプリのファイルは、つながるときは新しいものを使い、つながらないときだけ保存分を使う
    event.respondWith(fetchAndSave(event.request, true).catch(() => caches.match(event.request)));
  } else {
    // ライブラリとモデルは版を固定しているので、保存分があればそれを使う（大きいモデルを毎回落とさない）
    event.respondWith(caches.match(event.request).then((saved) => saved ?? fetchAndSave(event.request)));
  }
});
