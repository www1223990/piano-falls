// 所有 2D 乐器瀑布共用的连续音符间隙。
// 目标是在屏幕上留出约 4px 的缝隙，同时短音最多只削掉自身高度的 21%，避免短音消失。
// 底边仍对齐起音时刻，只在块的顶端留缝；多个乐器窗格用同一套规则。
export const NOTE_GAP_PX = 4;
export const NOTE_GAP_RATIO = 0.21;

/**
 * @param {number} span 音符条原始高度（世界单位）
 * @param {object} view { visibleH } 当前视图高度（世界单位）
 * @param {object|null} rect 窗格内容矩形（CSS px）
 * @returns {number} 应从 span 顶端减去的世界高度
 */
export function gapForSpan(span, view, rect) {
  if (!(span > 0)) return 0;
  const pxToWorld = rect && rect.h > 0 && view?.visibleH > 0 ? view.visibleH / rect.h : null;
  // 有真实视图时严格按屏幕 4px 换算（不能用固定的世界单位下限，否则小比例窗格会变成 6px）；
  // 仅在没有 rect（例如旧单元测试）时用 0.1 世界单位的兜底。
  const want = pxToWorld === null ? 0.1 : NOTE_GAP_PX * pxToWorld;
  return Math.min(want, span * NOTE_GAP_RATIO);
}
