// 画面で選ばれている撮影モード（自動・ふつう・スロー 120fps・スロー 240fps）を読む。

/** 選ばれている撮影モードの値（auto・normal・slow120・slow240）を返す。 */
export function selectedCaptureMode() {
  return document.querySelector('input[name="capture-mode"]:checked').value;
}
