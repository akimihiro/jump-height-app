// 足の高さの時系列を描き、見つけた離陸と着地を縦の点線で示す。判定が正しいかを目で確かめるため。

const PADDING = { left: 44, right: 12, top: 12, bottom: 36 };

/** 画面の色（ライト・ダーク）に合わせた線の色を、CSS の変数から読む。 */
function chartColors(canvas) {
  const style = getComputedStyle(canvas);
  return {
    line: style.getPropertyValue("--chart-line").trim() || "#1f5fbf",
    event: style.getPropertyValue("--chart-event").trim() || "#c0392b",
    axis: style.getPropertyValue("--chart-axis").trim() || "#666",
  };
}

/** 値の範囲を、描く範囲のピクセルに直す関数を返す。 */
function linearScale(domainMin, domainMax, rangeMin, rangeMax) {
  return (value) => rangeMin + ((value - domainMin) / (domainMax - domainMin)) * (rangeMax - rangeMin);
}

/** 高精細な画面でもにじまないように、キャンバスの解像度を合わせて描画の準備をする。 */
function prepareCanvas(canvas) {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  const context = canvas.getContext("2d");
  context.scale(ratio, ratio);
  return { context, width, height };
}

/** 縦の点線を 1 本引く。 */
function drawVerticalDottedLine(context, x, top, bottom, color) {
  context.save();
  context.strokeStyle = color;
  context.setLineDash([3, 3]);
  context.beginPath();
  context.moveTo(x, top);
  context.lineTo(x, bottom);
  context.stroke();
  context.restore();
}

/** 足の高さ（脚の長さに対する割合）の時系列と、ジャンプの離陸・着地を描く。 */
export function drawFootChart(canvas, series, jumps) {
  const { context, width, height } = prepareCanvas(canvas);
  const colors = chartColors(canvas);
  const plotBottom = height - PADDING.bottom;
  const plotRight = width - PADDING.right;

  const firstTime = series.times[0];
  const lastTime = series.times.at(-1);
  const highestClearance = Math.max(0.1, ...series.clearances);
  const toX = linearScale(firstTime, lastTime, PADDING.left, plotRight);
  const toY = linearScale(-0.05, highestClearance * 1.1, plotBottom, PADDING.top);

  context.strokeStyle = colors.axis;
  context.fillStyle = colors.axis;
  context.font = "12px sans-serif";
  context.beginPath();
  context.moveTo(PADDING.left, PADDING.top);
  context.lineTo(PADDING.left, plotBottom);
  context.lineTo(plotRight, plotBottom);
  context.stroke();
  context.textAlign = "center";
  context.fillText("時間（秒）", (PADDING.left + plotRight) / 2, height - 6);
  context.fillText(firstTime.toFixed(1), PADDING.left, plotBottom + 14);
  context.fillText(lastTime.toFixed(1), plotRight, plotBottom + 14);
  context.save();
  context.translate(12, (PADDING.top + plotBottom) / 2);
  context.rotate(-Math.PI / 2);
  context.fillText("足の高さ", 0, 0);
  context.restore();

  context.strokeStyle = colors.line;
  context.lineWidth = 1.5;
  context.beginPath();
  series.times.forEach((time, index) => {
    const x = toX(time);
    const y = toY(series.clearances[index]);
    if (index === 0) context.moveTo(x, y);
    else context.lineTo(x, y);
  });
  context.stroke();

  context.lineWidth = 1;
  jumps.forEach((jump) => {
    drawVerticalDottedLine(context, toX(jump.takeoffTime), PADDING.top, plotBottom, colors.event);
    drawVerticalDottedLine(context, toX(jump.landingTime), PADDING.top, plotBottom, colors.event);
  });
}
