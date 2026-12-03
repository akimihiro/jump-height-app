// 撮影中の合図の音を鳴らす。1 人で離れて跳ぶときは画面が見えないので、音でタイミングを伝える。

/** 合図の音を鳴らす道具を作る。iPhone では、ボタンを押した処理の中で作らないと音が出ない。 */
export function createCueSound() {
  const AudioContextClass = window.AudioContext ?? window.webkitAudioContext;
  if (!AudioContextClass) return { beep() {}, close() {} };
  const context = new AudioContextClass();
  context.resume();
  return {
    /** 高さ frequency（Hz）の音を、seconds 秒だけ鳴らす。 */
    beep(frequency, seconds) {
      const oscillator = new OscillatorNode(context, { type: "square", frequency });
      const volume = new GainNode(context, { gain: 0.5 });
      oscillator.connect(volume).connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + seconds);
    },
    close() {
      context.close();
    },
  };
}
