// 今回の高さを、その人がこの端末で送ったこれまでの記録（いつもの値）と比べる。

import { median } from "./jump_detection.js";
import { loadSetting, saveSetting } from "./settings.js";

// いつもの値は、前回までの記録のうち新しいものから最大この件数の中央値にする
const USUAL_WINDOW = 5;
// 前回までの記録がこれより少なければ、いつもの値を出さない（1〜2 回では偶然のぶれが大きいため）
const MIN_PREVIOUS_RECORDS = 3;
// いつもの値よりこの割合以上低ければ、目立って低いとする
export const NOTABLE_DROP_RATIO = 0.05;
// 1 人あたり端末に残しておく記録の件数
const SAVED_HEIGHTS_LIMIT = 20;

/** その人がこの端末で送った高さを、新しい順に返す。 */
export function loadPreviousHeights(name) {
  return loadSetting("heightsByName")?.[name] ?? [];
}

/** 送った高さを、その人の記録として端末に残す。 */
export function rememberHeight(name, heightCm) {
  const heights = [heightCm, ...loadPreviousHeights(name)].slice(0, SAVED_HEIGHTS_LIMIT);
  saveSetting("heightsByName", { ...loadSetting("heightsByName"), [name]: heights });
}

/** 今回の高さを、前回までの高さ（新しい順）の中央値と比べる。比べられるだけの記録がなければ null。 */
export function compareWithUsual(currentHeightCm, previousHeights) {
  const recentHeights = previousHeights.slice(0, USUAL_WINDOW);
  if (currentHeightCm === null || recentHeights.length < MIN_PREVIOUS_RECORDS) return null;
  const usualHeightCm = median(recentHeights);
  const changeRatio = currentHeightCm / usualHeightCm - 1;
  return {
    usualHeightCm,
    usedCount: recentHeights.length,
    changeRatio,
    isNotablyLower: changeRatio <= -NOTABLE_DROP_RATIO,
  };
}
