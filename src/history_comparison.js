// 今回の高さを、その人のこれまでの記録（いつもの値）と比べる。

import { median } from "./jump_detection.js";

// いつもの値は、前回までの記録のうち新しいものから最大この件数の中央値にする
const USUAL_WINDOW = 5;
// 前回までの記録がこれより少なければ、いつもの値を出さない（1〜2 回では偶然のぶれが大きいため）
const MIN_PREVIOUS_RECORDS = 3;
// いつもの値よりこの割合以上低ければ、目立って低いとする
export const NOTABLE_DROP_RATIO = 0.05;

/**
 * 今回の高さといつもの値を比べる。history は新しい順で、今回送った記録が入っていても除いて数える。
 * 比べられるだけの記録がなければ null。
 */
export function compareWithUsual(currentHeightCm, history, currentSubmissionId) {
  if (currentHeightCm === null) return null;
  const previous = history.filter((record) => record.submissionId !== currentSubmissionId).slice(0, USUAL_WINDOW);
  if (previous.length < MIN_PREVIOUS_RECORDS) return null;
  const usualHeightCm = median(previous.map((record) => record.averageHeightCm));
  const changeRatio = currentHeightCm / usualHeightCm - 1;
  return {
    usualHeightCm,
    usedCount: previous.length,
    changeRatio,
    isNotablyLower: changeRatio <= -NOTABLE_DROP_RATIO,
  };
}
