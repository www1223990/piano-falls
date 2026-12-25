// 所有 2D 乐器瀑布统一给连续音符留缝（约 4px，短音最多削自身 21%）。
import { registry } from '../tools/three-stub.js';
import { gapForSpan } from '../src/note-gap.js';
import { createStage as createPianoRoll } from '../src/waterfall.js';
import { createStringsLane } from '../src/lane-strings.js';
import { createGuitarLane } from '../src/lane-guitar.js';
import { createGuitarTimelineLane } from '../src/lane-guitar-timeline.js';
import { stringFamilyOf, guitarFamilyOf } from '../src/instruments.js';

let fails = 0;
const check = (ok, msg) => {
  if (ok) console.log(`  ✓ ${msg}`);
  else {
    fails++;
    console.log(`  ✗ ${msg}`);
  }
};
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

console.log('\n统一间隙公式');
check(near(gapForSpan(1, { visibleH: 10 }, { h: 500 }), 0.08), '长音按屏幕 4px 换算（1 世界高度 / 100px）');
check(near(gapForSpan(0.2, { visibleH: 10 }, { h: 500 }), 0.042), '短音最多只削 21% 高度，不消失');
check(gapForSpan(0, { visibleH: 10 }, { h: 500 }) === 0, '没有高度时不制造负条');
check(near(gapForSpan(1, { visibleH: 10 }, null), 0.1), '没有 rect 时使用安全的兜底间隙');

const rect = { x: 0, y: 0, w: 700, h: 320 };
const twoNotes = (extra = {}) => [
  { time: 0, dur: 1, vel: 0.8, hand: 0, ...extra },
  { time: 1, dur: 1, vel: 0.8, hand: 0, ...extra },
];

function gapPxOf(barMesh, lane, rectH) {
  const a = barMesh?.matrixRows?.[0];
  const b = barMesh?.matrixRows?.[1];
  if (!a || !b) return NaN;
  const gapWorld = (b.p[1] - b.s[1] / 2) - (a.p[1] + a.s[1] / 2);
  const v = lane.getView();
  return gapWorld / (v.visibleH / rectH);
}

console.log('\n普通钢琴 2D 瀑布');
{
  const start = registry.length;
  const roll = createPianoRoll(null, { headless: true, mode: '2d' });
  roll.setScore({
    notes: twoNotes().map((n) => ({ ...n, midi: 60 })),
    measures: [],
    beats: [],
  });
  roll.setRect(rect);
  roll.update(0.2, 2.6);
  const bars = registry.slice(start).find((m) => m.capacity === 512);
  check(bars?.count === 2, '钢琴连续同音画出两条');
  const gapPx = gapPxOf(bars, roll, rect.h);
  check(gapPx > 3 && gapPx < 5, `钢琴同音间隔约 4px（${gapPx.toFixed(2)}px）`);
}

console.log('\n弓弦窗格');
{
  const start = registry.length;
  const family = stringFamilyOf('strings.violin');
  const lane = createStringsLane({ family, laneName: 'Violin' });
  lane.setScore({
    notes: twoNotes().map((n) => ({ ...n, midi: 69 })),
    crossings: [],
  });
  lane.setRect(rect);
  lane.update(0.2, 2.6);
  const bars = registry.slice(start).find((m) => m.capacity === 200);
  check(bars?.count === 2, '弓弦连续同音画出两条');
  const gapPx = gapPxOf(bars, lane, rect.h);
  check(gapPx > 3 && gapPx < 5, `弓弦同音间隔约 4px（${gapPx.toFixed(2)}px）`);
  lane.dispose();
}

console.log('\n默认吉他彩色键盘窗格');
{
  const start = registry.length;
  const family = guitarFamilyOf('pluck.guitar.electric', {
    strings: [40, 45, 50, 55, 59, 64],
    frets: 22,
  });
  const lane = createGuitarLane({ family, laneName: 'Guitar' });
  lane.setScore({ notes: twoNotes().map((n) => ({ ...n, midi: 67, stringIndex: 5, position: 3 })) });
  lane.setRect(rect);
  lane.update(0.2, 2.6);
  const bars = registry.slice(start).find((m) => m.capacity === 200);
  check(bars?.count === 2, '默认吉他窗格连续同音画出两条');
  const gapPx = gapPxOf(bars, lane, rect.h);
  check(gapPx > 3 && gapPx < 5, `默认吉他窗格同音间隔约 4px（${gapPx.toFixed(2)}px）`);
  lane.dispose();
}

console.log('\n六弦瀑布时间轴');
{
  const start = registry.length;
  const family = guitarFamilyOf('pluck.guitar.electric', {
    strings: [40, 45, 50, 55, 59, 64],
    frets: 22,
  });
  const lane = createGuitarTimelineLane({ family, laneName: 'Timeline' });
  lane.setScore({
    notes: twoNotes().map((n) => ({ ...n, midi: 61, stringIndex: 2, position: 11 })),
  });
  lane.setRect(rect);
  lane.update(0.2, 2.6);
  const bars = registry.slice(start).find((m) => m.capacity === 240);
  check(bars?.count === 2, '六弦时间轴连续同音画出两条');
  const gapPx = gapPxOf(bars, lane, rect.h);
  check(gapPx > 3 && gapPx < 5, `六弦时间轴同音间隔约 4px（${gapPx.toFixed(2)}px）`);
  lane.dispose();
}

console.log(fails === 0 ? '\n全部通过' : `\n${fails} 项失败`);
process.exit(fails === 0 ? 0 : 1);
