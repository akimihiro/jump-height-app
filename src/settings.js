// 端末に保存しておく値（名前・これまでの記録・まだ送れていない記録・使うカメラ）を読み書きする。

const STORAGE_PREFIX = "jump-height.";

/** 端末に保存した値を読む。まだないか、読めない端末（非公開モードなど）では null を返す。 */
export function loadSetting(key) {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_PREFIX + key));
  } catch {
    return null;
  }
}

/** 端末に値を保存する。保存できない端末では何もしない。 */
export function saveSetting(key, value) {
  try {
    localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
  } catch {
    // 保存できなくても、その場の操作は続けられる
  }
}
