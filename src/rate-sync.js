// 低速播放时浏览器 preservesPitch / 时间伸缩会让 <audio>.currentTime 略微落后于
// 真正送进音频管线的媒体时刻；1× 及 0.5× 以上没有测到同方向偏差，所以只补低速段。
//
// 2026-12-20 浏览器探针（<audio> → MediaElementSource → ScriptProcessor）实测：
// 0.25× 时 click(0.5s) 到达音频管线时 el.currentTime ≈ 0.4869s，落后约 13ms 媒体时间
// （墙钟约 52ms）；0.5× / 1× / 2× 的偏差在测量噪声内，暂不处理。
//
// 这是对“显示时间”的补偿，不改音频速度、音高、seek 目标语义之外的东西。
export const LOW_RATE_TRIM_MS = 13;

/**
 * @param {number} rate 播放倍率（0.25..2）
 * @returns {number} 要加到视觉时间上的媒体秒数
 */
export function rateSyncTrim(rate) {
  const r = Number(rate);
  if (!Number.isFinite(r) || r <= 0 || r >= 0.5) return 0;
  const full = LOW_RATE_TRIM_MS / 1000;
  if (r <= 0.25) return full;
  return ((0.5 - r) / 0.25) * full;
}
