// 弓弦乐器模型：定弦 + 指位换算。
//
// 谱面里通常没有弦号/指法标记（你三首谱子都是 0 个），所以"这个音在哪根弦"要推。
// 规则（按你给的说法）：每根弦负责"从自己空弦到下一根弦空弦前一个音"，
// 等价于「取空弦音高不高于该音的最高那根弦」。
// 例：G4(67) 归 D 弦第 5 个半音，而不是 G 弦第 12 个。

export const STRING_FAMILIES = {
  violin: {
    key: 'violin',
    name: '小提琴',
    short: 'Vln',
    ids: ['strings.violin', 'violin'],
    // 低 → 高
    strings: [
      { name: 'G', open: 55 },
      { name: 'D', open: 62 },
      { name: 'A', open: 69 },
      { name: 'E', open: 76 },
    ],
  },
  viola: {
    key: 'viola',
    name: '中提琴',
    short: 'Vla',
    ids: ['strings.viola', 'viola'],
    strings: [
      { name: 'C', open: 48 },
      { name: 'G', open: 55 },
      { name: 'D', open: 62 },
      { name: 'A', open: 69 },
    ],
  },
  cello: {
    key: 'cello',
    name: '大提琴',
    short: 'Vc',
    ids: ['strings.cello', 'cello', 'violoncello'],
    strings: [
      { name: 'C', open: 36 },
      { name: 'G', open: 43 },
      { name: 'D', open: 50 },
      { name: 'A', open: 57 },
    ],
  },
  contrabass: {
    key: 'contrabass',
    name: '低音提琴',
    short: 'Cb',
    ids: ['strings.contrabass', 'contrabass', 'double-bass', 'doublebass'],
    strings: [
      { name: 'E', open: 28 },
      { name: 'A', open: 33 },
      { name: 'D', open: 38 },
      { name: 'G', open: 43 },
    ],
  },
};

/** 指板显示的最大跨度（半音）。超过这个就标记为"超高把位"，仍照常分配 */
export const MAX_POSITION = 24;

const ID_INDEX = new Map();
for (const family of Object.values(STRING_FAMILIES)) {
  for (const id of family.ids) ID_INDEX.set(id, family);
}

/** 乐器 id → 弓弦家族（不是弓弦返回 null） */
export function stringFamilyOf(instrumentId) {
  const id = String(instrumentId || '').toLowerCase().trim();
  if (!id) return null;
  if (ID_INDEX.has(id)) return ID_INDEX.get(id);
  // 兜底：strings.violin.solo 这类带后缀的
  for (const family of Object.values(STRING_FAMILIES)) {
    if (family.ids.some((candidate) => id.startsWith(candidate))) return family;
  }
  return null;
}

const PITCH_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** MIDI 音高 → 音名（C4 = 60） */
export function pitchName(midi) {
  const m = Math.round(midi);
  return `${PITCH_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}

/** 吉他默认定弦，低 → 高：E2 A2 D3 G3 B3 E4 */
const GUITAR_DEFAULT_OPENS = [40, 45, 50, 55, 59, 64];

const defaultGuitarStrings = () =>
  GUITAR_DEFAULT_OPENS.map((midi, sourceIndex) => ({
    name: pitchName(midi),
    open: midi,
    sourceIndex,
    museString: GUITAR_DEFAULT_OPENS.length - 1 - sourceIndex,
  }));

/** 吉他默认模型；实际定弦和品数优先从谱面的 StringData 读取。 */
export const GUITAR_FAMILY = {
  key: 'guitar',
  name: '吉他',
  short: 'Gtr',
  frets: MAX_POSITION,
  strings: defaultGuitarStrings(),
};

/** 按弦最大跨度：吉他可被谱面指定品数限制，弓弦默认 24。 */
function maxPositionOf(family) {
  return Number.isFinite(family?.frets) && family.frets > 0 ? family.frets : MAX_POSITION;
}

/**
 * 吉他家族（弹拨按品，不是弓弦）。
 * MuseScore 4 的吉他 id 以 `pluck.guitar` 开头：electric / acoustic / nylon-string 等。
 * 定弦和品数可以从谱面的 `<StringData>` 传进来；不传就用标准六弦、24 品。
 */
export function guitarFamilyOf(instrumentId, stringData = null) {
  const id = String(instrumentId || '').toLowerCase().trim();
  if (!id) return null;
  if (!(id === 'guitar' || /^pluck\.guitar(\.|$)/.test(id))) return null;

  const rawOpens = Array.isArray(stringData?.strings) ? stringData.strings : [];
  // 保留每个空弦在原始 StringData 里的身份（含重复音高），再按音高排序成内部低→高弦序。
  // Note 里的 <string> 是 MuseScore 的弦编号（这些六弦吉他谱里 0=最高弦），
  // 两者方向不同；用 museString 做显式弦位的映射，不用内部排序下标硬猜。
  const validOpens = rawOpens
    .map((v, sourceIndex) => ({ open: Number(v), sourceIndex }))
    .filter(({ open }) => Number.isFinite(open) && open >= 0 && open <= 127);
  const useScoreData = validOpens.length >= 2;
  const sourceCount = useScoreData ? rawOpens.length : GUITAR_DEFAULT_OPENS.length;
  const entries = useScoreData ? validOpens : GUITAR_DEFAULT_OPENS.map((open, sourceIndex) => ({ open, sourceIndex }));
  const strings = [...entries]
    .sort((a, b) => a.open - b.open || a.sourceIndex - b.sourceIndex)
    .map(({ open, sourceIndex }) => ({
      name: pitchName(open),
      open,
      sourceIndex,
      museString: sourceCount - 1 - sourceIndex,
    }));
  const rawFrets = Number(stringData?.frets);
  const frets = Number.isFinite(rawFrets) && rawFrets > 0 ? Math.min(36, Math.round(rawFrets)) : MAX_POSITION;
  return {
    key: 'guitar',
    name: '吉他',
    short: 'Gtr',
    frets,
    strings,
  };
}

/**
 * 音高 → 弦与指位。
 * @param {object} family STRING_FAMILIES.*
 * @param {number} midi
 * @returns {{stringIndex:number, stringName:string, position:number, open:boolean, below:boolean, tooHigh:boolean}}
 */
export function assignString(family, midi) {
  const strings = family.strings;
  let index = 0;
  for (let i = 0; i < strings.length; i++) {
    if (strings[i].open <= midi) index = i;
  }
  const target = strings[index];
  const position = midi - target.open;
  const maxPosition = maxPositionOf(family);
  return {
    stringIndex: index,
    stringName: target.name,
    position,
    open: position === 0,
    below: midi < strings[0].open, // 比最低空弦还低，实际拉不出来
    tooHigh: position > maxPosition,
  };
}

/**
 * 一个音符的最终演奏位置：谱面显式弦位优先，缺失/非法时自动兜底。
 * @param {object} family
 * @param {object} note 可能带 sourceString（MuseScore <string>，0=最高弦）、
 *                      sourceFret（<fret>）、sourcePitch（加八度线前的原谱 pitch）、
 *                      sourceDerived（'trill' 表示由颤音派生）。
 * @returns {{stringIndex:number, stringName:string, position:number, open:boolean, below:boolean, tooHigh:boolean, source:'score'|'trill-derived'|'auto'}}
 */
export function resolvePerformancePosition(family, note) {
  const auto = assignString(family, note.midi);
  // 目前只有吉他谱面写 <string>/<fret>；弓弦继续沿用原自动算法，避免改变现有指板。
  if (family?.key !== 'guitar') return { ...auto, source: 'auto' };

  const rawString = note.sourceString;
  const rawFret = note.sourceFret;
  let index = -1;
  if (Number.isInteger(rawString) && Number.isInteger(rawFret)) {
    const mapped = family.strings.findIndex((s) => s.museString === rawString);
    index = mapped >= 0 ? mapped : family.strings.length - 1 - rawString;
  }
  const basePitch = Number.isFinite(note.sourcePitch) ? note.sourcePitch : note.midi;
  if (
    index >= 0 &&
    index < family.strings.length &&
    Number.isInteger(rawFret) &&
    rawFret >= 0 &&
    rawFret <= maxPositionOf(family) &&
    family.strings[index].open + rawFret === basePitch
  ) {
    return {
      stringIndex: index,
      stringName: family.strings[index].name,
      position: rawFret,
      open: rawFret === 0,
      below: false,
      tooHigh: false,
      source: note.sourceDerived === 'trill' ? 'trill-derived' : 'score',
    };
  }
  return { ...auto, source: 'auto' };
}

/** 一根弦覆盖的音高范围（含），用来画刻度 */
export function stringRange(family, index) {
  const strings = family.strings;
  const from = strings[index].open;
  const maxPosition = maxPositionOf(family);
  const to = index + 1 < strings.length ? strings[index + 1].open - 1 : from + maxPosition;
  return { from, to: Math.min(to, from + maxPosition) };
}

/**
 * 把一条声部的音符加上指位信息。
 * @param {Array} notes 归一化音符（有 midi）
 * @returns {{notes: Array, stats: object}}
 */
export function fingeringFor(family, notes) {
  const out = [];
  let below = 0;
  let tooHigh = 0;
  const perString = family.strings.map(() => 0);

  for (const n of notes) {
    const auto = assignString(family, n.midi);
    const f = resolvePerformancePosition(family, n);
    if (f.below) below++;
    if (f.tooHigh) tooHigh++;
    perString[f.stringIndex]++;
    out.push({
      ...n,
      stringIndex: f.stringIndex,
      position: f.position,
      open: f.open,
      below: f.below,
      tooHigh: f.tooHigh,
      positionSource: f.source,
      // 旧单人吉他窗格仍是“一个音高一个键盘键”的显示模型。新三视图显示上线前，
      // 它继续使用自动落弦位置，避免谱面弦位与原键盘色带不重合时把音符条裁掉。
      autoStringIndex: auto.stringIndex,
      autoPosition: auto.position,
    });
  }

  return {
    notes: out,
    stats: {
      notes: out.length,
      perString,
      below,
      tooHigh,
      maxPosition: out.reduce((m, n) => Math.max(m, n.position), 0),
    },
  };
}

/**
 * 找"换弦点"：相邻两个音在很短时间内换了弦 → 值得画一条弧线。
 * @param {Array} notes 已带 stringIndex 的音符（按时间排序）
 * @param {{maxGap?: number}} opts maxGap 秒；超过就不算连奏
 */
export function stringCrossings(notes, { maxGap = 0.12 } = {}) {
  const out = [];
  for (let i = 1; i < notes.length; i++) {
    const a = notes[i - 1];
    const b = notes[i];
    if (a.stringIndex === b.stringIndex) continue;
    const gap = b.time - (a.time + a.dur);
    if (gap > maxGap) continue;
    out.push({ from: a, to: b, gap });
  }
  return out;
}
