// 吉他三视图：左 Piano Roll 弦色/音域、六弦瀑布、真实指板，以及舞台模式切换。
import { registry } from '../tools/three-stub.js';
import { guitarFamilyOf, stringFamilyOf } from '../src/instruments.js';
import { STRING_COLORS, usedStringLegend } from '../src/guitar-palette.js';
import { createStage as createPianoRoll } from '../src/waterfall.js';
import { createGuitarTimelineLane } from '../src/lane-guitar-timeline.js';
import { createGuitarFretboardLane } from '../src/guitar-fretboard.js';
import { createStringsLane } from '../src/lane-strings.js';
import { createStage } from '../src/stage.js';

let fails = 0;
const check = (cond, msg) => {
  if (cond) console.log(`  ✓ ${msg}`);
  else {
    fails++;
    console.log(`  ✗ ${msg}`);
  }
};
const near = (a, b, eps = 0.02) => Math.abs(a - b) <= eps;

const FAMILY = guitarFamilyOf('pluck.guitar.electric', {
  strings: [40, 45, 50, 55, 59, 64],
  frets: 22,
});
const GUITAR_LANE = {
  kind: 'guitar',
  name: 'Guitar',
  familyName: 'Guitar',
  stringNames: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'],
  stringOpens: [40, 45, 50, 55, 59, 64],
  frets: 22,
};
const makeNote = (over = {}) => ({
  midi: 61,
  time: 0,
  dur: 1,
  vel: 0.8,
  hand: 0,
  stringIndex: 2,
  position: 11,
  positionSource: 'score',
  autoStringIndex: 4,
  autoPosition: 2,
  ...over,
});

console.log('\n=== 弦色图例 ===');
{
  const legend = usedStringLegend(FAMILY, [
    { stringIndex: 2 },
    { stringIndex: 5 },
    { stringIndex: 2 },
    { stringIndex: 4 },
    { stringIndex: 3 },
  ]);
  check(
    legend.map((x) => x.label).join('|') === '1弦 E4|2弦 B3|3弦 G3|4弦 D3',
    `只列用到的弦，按 1→6 顺序：${legend.map((x) => x.label).join(' | ')}`,
  );
  check(legend[0].color === STRING_COLORS[5] && legend[2].color === STRING_COLORS[3], '图例沿用共享 STRING_COLORS');
  const bright = STRING_COLORS.slice(0, 6).every((hex) => {
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    return Math.max(r, g, b) >= 0.85 && Math.max(r, g, b) - Math.min(r, g, b) >= 0.3;
  });
  check(bright, '六种弦色全部改成高明度亮色，并保留色相区分');
  const alto = guitarFamilyOf('pluck.guitar.electric', { strings: [47, 52, 57, 62, 66, 71], frets: 20 });
  const altLegend = usedStringLegend(alto, [{ stringIndex: 5 }, { stringIndex: 3 }]);
  check(altLegend.map((x) => x.label).join('|') === '1弦 B4|3弦 D4', '非标准定弦使用 StringData 的实际音名');
}

console.log('\n=== 左侧吉他 Piano Roll：真实音域与弦色 ===');
{
  const start = registry.length;
  const roll = createPianoRoll(null, { headless: true, colorBy: 'string', minKeys: 25 });
  roll.setScore({
    notes: [makeNote({ midi: 61, stringIndex: 2, position: 11 })],
    measures: [],
    beats: [],
  });
  roll.setRect({ x: 0, y: 0, w: 600, h: 320 });
  const kb = roll.getKeyboard();
  check(roll.getColorMode() === 'string', 'Piano Roll 处于弦色模式');
  check(kb.low === 49 && kb.high === 73 && kb.count === 25, `单音 61 自动补到 25 键：${kb.low}–${kb.high}`);

  roll.update(0.1, 2.6);
  const meshes = registry.slice(start);
  const barMesh = meshes.find((m) => m.capacity === 512);
  check(barMesh?.count === 1, '更新后画出 1 条音符');
  const color = barMesh?.instanceColor?.array ?? [];
  const expectedR = (parseInt(STRING_COLORS[2].slice(1, 3), 16) / 255) * 0.92;
  const expectedG = (parseInt(STRING_COLORS[2].slice(3, 5), 16) / 255) * 0.92;
  check(near(color[0], expectedR, 0.02) && near(color[1], expectedG, 0.02), '音符棒颜色来自共享 stringIndex（D3 弦绿色），不是左右手');
  const keyMesh = meshes.find((m) => m.capacity === 88);
  let colorfulKeys = 0;
  for (let i = 0; i < (keyMesh?.count ?? 0); i++) {
    const k = i * 3;
    const rr = keyMesh.instanceColor.array[k];
    const gg = keyMesh.instanceColor.array[k + 1];
    const bb = keyMesh.instanceColor.array[k + 2];
    if (Math.max(rr, gg, bb) - Math.min(rr, gg, bb) > 0.14) colorfulKeys++;
  }
  check(colorfulKeys >= 6, `吉他左键盘按八度着色，而不是普通黑白键（${colorfulKeys} 个彩色键）`);

  const gapStart = registry.length;
  const repeatRoll = createPianoRoll(null, { headless: true, colorBy: 'string', minKeys: 25 });
  repeatRoll.setScore({
    notes: [
      makeNote({ midi: 61, time: 0, dur: 1 }),
      makeNote({ midi: 61, time: 1, dur: 1 }),
    ],
    measures: [],
    beats: [],
  });
  repeatRoll.setRect({ x: 0, y: 0, w: 758, h: 541 });
  repeatRoll.update(0.2, 2.6);
  const repeatMesh = registry.slice(gapStart).find((m) => m.capacity === 512);
  check(repeatMesh?.count === 2, '连续弹同一个音时画出两条独立音符棒');
  const a = repeatMesh?.matrixRows?.[0];
  const b = repeatMesh?.matrixRows?.[1];
  const gapWorld = a && b ? (b.p[1] - b.s[1] / 2) - (a.p[1] + a.s[1] / 2) : 0;
  check(gapWorld > 0.03, `连续同音之间留出可见间隔（世界单位 ${gapWorld.toFixed(3)}），不再首尾相接`);
  const gapPx = gapWorld / (repeatRoll.getView().visibleH / 541);
  check(gapPx > 3 && gapPx < 5, `连续同音间隔已减半为约 4px（${gapPx.toFixed(2)}px）`);
  check(a && b && a.s[1] > 0.05 && b.s[1] > 0.05, '留缝后两条音符棒仍保有足够高度');

  const wide = createPianoRoll(null, { headless: true, colorBy: 'string', minKeys: 0 });
  wide.setScore({ notes: [makeNote({ midi: 61 })], measures: [], beats: [] });
  wide.setRect({ x: 0, y: 0, w: 600, h: 320 });
  check(wide.getKeyboard().low === 61 && wide.getKeyboard().high === 61, '多乐器三视 minKeys=0 时按实际音域，不额外补键');
}

console.log('\n=== 六弦瀑布时间轴 ===');
{
  const lane = createGuitarTimelineLane({ family: FAMILY, laneName: '六弦' });
  const notes = [
    makeNote({ midi: 61, time: 0, dur: 1, stringIndex: 2, position: 11 }),
    makeNote({ midi: 64, time: 1, dur: 0.5, stringIndex: 3, position: 9 }),
  ];
  lane.setScore({ notes });
  lane.setRect({ x: 0, y: 0, w: 520, h: 320 });
  lane.update(0.1, 2.6);
  const d = lane.debug();
  check(d.strings === 6 && d.columns === 6, '横轴固定为 6 根弦 × 1 列');
  check(d.separators === 5, '六根弦列之间有 5 条明显纵向分隔线');
  check(d.labelValues.includes(11) && d.labelValues.includes(9), `块内显示品格数字（${d.labelValues.join(',')}）`);
  const i11 = d.labelValues.indexOf(11);
  check(i11 >= 0 && d.labelColumns[i11] === 2, '品格 11 放在共享数据指定的 D3 弦列（内部 index 2）');
  check(d.active[2] === true && d.active[3] === false, '当前时刻高亮对应弦列');
  lane.update(2.5, 2.6);
  check(lane.debug().bars === 0, '时间过去后下落音块清空');
  lane.dispose();
}

console.log('\n=== 真实品格指板 ===');
{
  const lane = createGuitarFretboardLane({ family: FAMILY, laneName: '指板' });
  const notes = [
    makeNote({ midi: 61, time: 0, dur: 1, stringIndex: 2, position: 11 }),
    makeNote({ midi: 64, time: 0, dur: 1, stringIndex: 5, position: 0 }),
    makeNote({ midi: 67, time: 2, dur: 1, stringIndex: 3, position: 22 }),
  ];
  lane.setScore({ notes });
  lane.setRect({ x: 0, y: 0, w: 520, h: 160 });
  const d = lane.debug();
  check(d.frets === 22, `只画 0..本谱实际最高品（${d.frets}）`);
  const xs = d.fretXs;
  check(Array.isArray(xs) && xs.length === 23, '品格位置数组包含 0..22 品');
  check(xs[1] - xs[0] > xs[11] - xs[10] && xs[11] - xs[10] > xs[22] - xs[21], '品位按真实十二平均律递减间距，不是等距格子');
  check(xs[12] - xs[0] > 0 && xs[22] > xs[12], '高品位于琴身方向更靠右');
  lane.update(0.1);
  const u = lane.debug();
  check(u.dots === 2, `同时按两个音亮两个圆点（实际 ${u.dots}）`);
  check(u.hits.some((h) => h.stringIndex === 2 && h.position === 11), 'D3 弦 11 品圆点');
  check(u.hits.some((h) => h.stringIndex === 5 && h.position === 0), '空弦圆点在琴枕处（位置 0）');
  check(u.openActive[5] === true && u.openHighlights === 1, '空弦时整根弦高亮（而不仅是琴枕处的小圆点）');
  lane.update(2.5);
  const u2 = lane.debug();
  check(u2.dots === 1 && u2.hits[0].position === 22, '到后面的 22 品音时只亮那个点');
  check(u2.openActive.every((x) => x === false) && u2.openHighlights === 0, '空弦结束后整弦高亮消失');
  lane.update(5);
  check(lane.debug().dots === 0, '声音结束后圆点消失');
  lane.dispose();
}

console.log('\n=== 弓弦键盘条：高度也可拖动 ===');
{
  const violin = stringFamilyOf('strings.violin');
  const lane = createStringsLane({ family: violin, laneName: '小提琴' });
  lane.setScore({ notes: [{ midi: 69, time: 0, dur: 1, vel: 0.8, hand: 0 }], crossings: [] });
  lane.setRect({ x: 0, y: 0, w: 800, h: 300 });
  lane.update(0.1, 2.6);
  const d0 = lane.debug();
  lane.setKeyFrac(0.5);
  const d1 = lane.debug();
  check(d1.keyH > d0.keyH && d1.baseY > d0.baseY, `调大键盘高度后键高/键盘上沿都增大（${d0.keyH}→${d1.keyH}）`);
  check(lane.getKeyFrac() === 0.5, '弓弦 lane 暴露 getKeyFrac');
  lane.setKeyFrac(0.01);
  check(Math.abs(lane.getKeyFrac() - 0.12) < 1e-6, '键盘高度有下限，不会把演奏区挤没');
  lane.dispose();
}

console.log('\n=== 舞台：单吉他自动三视、多吉他默认普通 ===');
{
  const container = { clientWidth: 1264, clientHeight: 806, appendChild() {} };
  const stage = createStage(container);
  const note = makeNote();
  const solo = {
    name: 'Solo',
    notes: [note],
    measures: [],
    beats: [],
    lanes: [{ ...GUITAR_LANE, notes: [note] }],
  };
  stage.setScore(solo);
  const p = stage.getPanes();
  check(stage.isGuitarThreeView() === true, '单吉他谱自动进入三视');
  check(p.length === 3 && p.map((x) => x.kind).join(',') === 'guitar-roll,guitar-timeline,guitar-fretboard', '三块：左音高、右上六弦、右下指板');
  check(p.every((x) => x.sourceIndex === 0 && x.locked && x.actions[0].id === 'guitar-exit-three-view'), '三块都指向同一吉他，带退出按钮');
  const totalW = p[0].rect.w + p[1].rect.w;
  const areaH = p[0].rect.h;
  check(near(p[0].rect.w / totalW, 0.6, 0.01), `初始左右 6:4（${(p[0].rect.w / totalW).toFixed(3)}）`);
  check(near(p[1].rect.h / areaH, 0.7, 0.01), `右上 7:3（${(p[1].rect.h / areaH).toFixed(3)}）`);
  check(p[0].legend?.length === 1 && p[0].legend[0].label === '4弦 D3', '左侧图例只列实际用到的弦');
  note.positionSource = 'auto';
  check(
    stage.getPanes()[0].notice === '含自动推算' && stage.getPanes()[1].notice === '' && stage.getPanes()[2].notice === '',
    '自动推算提示只在左侧图例所在窗格的标题出现一次，不在三块重复',
  );
  note.positionSource = 'score';
  check(stage.getMode() === '2d', '三视强制 2D');
  stage.setMode('3d');
  check(stage.getMode() === '2d', '三视期间忽略 3D 切换');
  stage.setGuitarSplit('x', 0.5);
  stage.setGuitarSplit('y', 0.5);
  const p2 = stage.getPanes();
  check(near(p2[0].rect.w / totalW, 0.5, 0.01) && near(p2[1].rect.h / areaH, 0.5, 0.01), '分隔比例可由拖动条修改');
  stage.setLayout('grid');
  check(stage.getLayout() === 'guitar-3', '三视期间分栏/网格按钮不会拆散布局');

  // 三块显示必须消费同一个音符数组对象：直接改原数组，再 update 应同时影响三块。
  note.position = 5;
  stage.update(0.1, 2.6);
  let d = stage.debug();
  check(d[1].labelValues.includes(5), '六弦时间轴读到直接改动的共享 position');
  check(d[2].hits.some((h) => h.position === 5), '指板读到同一个改动的 position');
  solo.lanes[0].notes[0] = makeNote({ midi: 100, position: 5 });
  stage.update(0.1, 2.6);
  d = stage.debug();
  check(d[0].counts?.bars === 0, '左侧 Piano Roll 也没有复制数组：换成超出键盘音域的 midi 后不再画旧音');
  check(d[1].notes === 1 && d[2].notes === 1, '时间轴/指板仍然读同一数组中的新对象');

  check(stage.runPaneAction(p[0].index, 'guitar-exit-three-view') === true, '退出三视');
  check(!stage.isGuitarThreeView() && stage.getPanes().length === 1, '退出后恢复单吉他普通窗格');
  const normal = stage.getPanes()[0];
  check(normal.kind === 'guitar' && normal.actions.map((a) => a.id).join(',') === 'guitar-three-view,guitar-toggle-timeline', '普通吉他窗格提供 三视/六弦 按钮');
  stage.runPaneAction(normal.index, 'guitar-toggle-timeline');
  check(stage.getPanes()[0].kind === 'guitar-timeline', '普通布局可主动切到六弦时间轴');
  stage.runPaneAction(stage.getPanes()[0].index, 'guitar-three-view');
  check(stage.isGuitarThreeView(), '单吉他普通时间轴也能打开三视');
  stage.runPaneAction(0, 'guitar-exit-three-view');
  check(stage.getPanes()[0].kind === 'guitar-timeline', '退出后恢复此前的六弦时间轴普通窗格');
  stage.dispose();

  // 多吉他：默认不自动三视；给第 2 把打开后进入专注三视，退出恢复两把吉他。
  const stage2 = createStage(container);
  const n1 = makeNote({ midi: 55, stringIndex: 2, position: 5 });
  const n2 = makeNote({ midi: 64, stringIndex: 5, position: 0 });
  const multi = {
    name: 'Two guitars',
    notes: [n1, n2],
    measures: [],
    beats: [],
    lanes: [
      { ...GUITAR_LANE, name: 'Guitar 1', notes: [n1] },
      { ...GUITAR_LANE, name: 'Guitar 2', notes: [n2] },
    ],
  };
  stage2.setScore(multi);
  check(!stage2.isGuitarThreeView() && stage2.getPanes().length === 2, '多吉他默认保持普通布局');
  check(stage2.getLayout() === 'split-h', '多窗格谱默认优先并排（split-h）');
  const side = stage2.getPanes();
  check(
    Math.abs(side[0].rect.y - side[1].rect.y) < 0.01 &&
      side[0].rect.x < side[1].rect.x &&
      side[0].rect.x + side[0].rect.w <= side[1].rect.x + 0.01,
    '两把吉他的窗格实际左右并排',
  );
  check(stage2.getPanes().every((x) => x.kind === 'guitar' && x.actions.length === 2), '每把吉他的窗格都有 三视/六弦 按钮');
  stage2.runPaneAction(1, 'guitar-three-view');
  check(stage2.isGuitarThreeView() && stage2.getPanes().length === 3, '给其中一把吉他打开专注三视');
  check(stage2.getPanes().every((x) => x.sourceIndex === 1), '三视只读取第 2 把吉他的音符');
  stage2.runPaneAction(0, 'guitar-exit-three-view');
  check(!stage2.isGuitarThreeView() && stage2.getPanes().length === 2, '退出三视恢复两把吉他的普通窗格');
  check(stage2.getPanes().map((x) => x.sourceIndex).join(',') === '0,1', '恢复后声部顺序不变');
  check(stage2.getLayout() === 'split-h', '退出三视后恢复并排布局');
  stage2.dispose();

  // 窗格多到并排最小宽度放不下时，自动退到网格，避免所有窗格横向挤出屏幕。
  const stage3 = createStage(container);
  const many = {
    name: 'Five guitars',
    notes: [n1],
    measures: [],
    beats: [],
    lanes: Array.from({ length: 5 }, (_, i) => ({ ...GUITAR_LANE, name: `Guitar ${i + 1}`, notes: [n1] })),
  };
  stage3.setScore(many);
  check(stage3.getPanes().length === 5 && stage3.getLayout() === 'grid', '并排放不下 5 个窗格时回退网格，不横向溢出');
  stage3.dispose();
}

console.log(fails === 0 ? '\n全部通过' : `\n${fails} 项失败`);
process.exit(fails === 0 ? 0 : 1);
