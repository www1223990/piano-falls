// 吉他显示共用配色与图例。三个显示区域都从这里拿颜色，避免各自维护一套。

// 低 → 高（6弦 → 1弦）。全部用高明度亮色：深色指板/瀑布上都醒目。
// 仍保留蓝→珊瑚→绿→黄→青→紫的色相区分；第 7、8 根弦用浅灰备用。
export const STRING_COLORS = [
  '#5AB8FF',
  '#FF7588',
  '#4CE08A',
  '#FFDC5A',
  '#45E0E8',
  '#E784FF',
  '#B8C4D4',
  '#F5F5F5',
];

// 吉他三视左键盘的“按八度分区”配色；与弦色是两套独立信息，但同样使用亮色。
export const OCTAVE_COLORS = [
  '#58B8FF',
  '#4FE0C0',
  '#7BE07A',
  '#F5E05A',
  '#FFB85A',
  '#FF8A7A',
  '#F58BD8',
  '#D18BFF',
  '#8FA8FF',
  '#B8C7D9',
];

export function colorForString(index) {
  if (!Number.isInteger(index) || index < 0) return STRING_COLORS[0];
  return STRING_COLORS[index % STRING_COLORS.length];
}

export function colorForOctave(midi) {
  const octave = Math.floor(Number(midi) / 12);
  if (!Number.isFinite(octave)) return OCTAVE_COLORS[0];
  return OCTAVE_COLORS[((octave % OCTAVE_COLORS.length) + OCTAVE_COLORS.length) % OCTAVE_COLORS.length];
}

/**
 * 只返回本谱实际用到的弦，按乐手习惯从 1 弦（最高音弦）往下排。
 * 弦数/音名来自 StringData 生成的 family，不写死标准定弦。
 */
export function usedStringLegend(family, notes) {
  const strings = family?.strings ?? [];
  const used = new Set();
  for (const n of notes ?? []) {
    if (Number.isInteger(n.stringIndex) && n.stringIndex >= 0 && n.stringIndex < strings.length) {
      used.add(n.stringIndex);
    }
  }
  return [...used]
    .sort((a, b) => b - a)
    .map((index) => {
      const number = strings.length - index;
      const name = strings[index]?.name ?? '';
      return {
        index,
        number,
        name,
        label: name ? `${number}弦 ${name}` : `${number}弦`,
        color: colorForString(index),
      };
    });
}
