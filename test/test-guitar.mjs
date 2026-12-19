// 吉他：定弦/品数、linked 双谱表去重、分轨分组与六弦指板窗格。
// 跑法：node --import ./tools/register.mjs test/test-guitar.mjs
import { parseMscx } from '../src/mscx.js';
import { scoreFromMscx } from '../src/score.js';
import {
  guitarFamilyOf,
  stringFamilyOf,
  assignString,
  fingeringFor,
  resolvePerformancePosition,
} from '../src/instruments.js';
import { createGuitarLane } from '../src/lane-guitar.js';
import { registry } from '../tools/three-stub.js';
import {
  GUITAR_XML,
  GUITAR_MIXED_XML,
  GUITAR_FINGERING_XML,
  GUITAR_TIE_SOURCE_XML,
} from './synth-fixtures.mjs';

let fails = 0;
const check = (cond, msg) => {
  if (cond) console.log(`  ✓ ${msg}`);
  else { fails++; console.log(`  ✗ ${msg}`); }
};

console.log('\n=== 吉他家族识别 ===');
{
  const g = guitarFamilyOf('pluck.guitar.electric');
  check(g?.key === 'guitar', 'pluck.guitar.electric → guitar');
  check(g?.strings.length === 6, '默认六根弦');
  check(g?.strings.map((s) => s.name).join(',') === 'E2,A2,D3,G3,B3,E4', '标准定弦低→高 E2 A2 D3 G3 B3 E4');
  check(guitarFamilyOf('pluck.guitar.nylon-string')?.key === 'guitar', '尼龙弦吉他');
  check(guitarFamilyOf('pluck.guitar.acoustic')?.key === 'guitar', '民谣吉他');
  check(stringFamilyOf('pluck.guitar.electric') === null, '吉他不会被误判成弓弦');
  check(guitarFamilyOf('pluck.bass') === null, '贝斯暂不当作吉他窗格');
  check(guitarFamilyOf('pluck.koto') === null, '日本筝暂不当作吉他窗格');

  const dropD = guitarFamilyOf('pluck.guitar.acoustic', {
    strings: [38, 45, 50, 55, 59, 64],
    frets: 21,
  });
  check(dropD.strings[0].name === 'D2' && dropD.strings[0].open === 38, '接受谱面的 Drop D 定弦');
  check(dropD.frets === 21, '接受谱面的品数（21 品）');
}

console.log('\n=== 六弦落位 ===');
{
  const g = guitarFamilyOf('pluck.guitar.electric', {
    strings: [40, 45, 50, 55, 59, 64],
    frets: 22,
  });
  const cases = [
    [40, 0, 0, 'E2 空弦'],
    [45, 1, 0, 'A2 空弦'],
    [50, 2, 0, 'D3 空弦'],
    [55, 3, 0, 'G3 空弦'],
    [59, 4, 0, 'B3 空弦'],
    [64, 5, 0, 'E4 空弦'],
    [60, 4, 1, 'C4 在 B 弦第 1 品'],
    [76, 5, 12, 'E5 在最高弦第 12 品'],
  ];
  for (const [midi, idx, pos, why] of cases) {
    const r = assignString(g, midi);
    check(r.stringIndex === idx && r.position === pos, `${midi} → 弦${idx} 第${pos}品（${why}）`);
  }
  check(assignString(g, 64 + 23).tooHigh, '超过谱面 22 品 → tooHigh');
  check(!assignString(g, 64 + 22).tooHigh, '正好 22 品不算超品');
}

console.log('\n=== 标准谱 + 六线谱：一个窗格、一份音符 ===');
{
  const parsed = parseMscx(GUITAR_XML);
  const p = parsed.parts[0];
  check(p.staffIds.join(',') === '1,2', 'Part 保留两个谱表');
  check(p.staffInfos.map((s) => s.group).join(',') === 'pitched,tablature', '识别标准谱/六线谱');
  check(p.stringData?.frets === 22 && p.stringData.strings.join(',') === '40,45,50,55,59,64', '读取 StringData');

  const score = scoreFromMscx(parsed, { name: 'guitar' });
  check(score.mode === 'single', '单吉他模式');
  check(score.notes.length === 8, `两谱表各 8 音，去重后只剩 8 音（实际 ${score.notes.length}）`);
  check(score.lanes.length === 1 && score.lanes[0].kind === 'guitar', '只产生一个 guitar 窗格');
  check(score.parts[0].kind === 'guitar' && score.parts[0].notes === 8, '乐器信息报告 guitar 且音数正确');
  check(score.ignoredParts.length === 0, '吉他不再被忽略');

  const lane = score.lanes[0];
  check(lane.stringNames.join(',') === 'E2,A2,D3,G3,B3,E4', '窗格带六个弦名');
  check(lane.stringOpens.join(',') === '40,45,50,55,59,64', '窗格带六根弦音高');
  check(lane.frets === 22, '窗格带谱面品数');
  check(lane.staffIds.join(',') === '1,2', '音频属主保留两个谱表 id');
  check(lane.noteStaffIds.join(',') === '1', '画面只取标准谱作为代表谱表');
  check(lane.stemGroups.length === 1 && lane.stemGroups[0].staffIds.join(',') === '1,2', '两个谱表合成一个分轨组');
  check(lane.stemGroups[0].key === 1, '分轨组的 key 是代表谱表');
  check(lane.crossings.length === 0, '吉他窗格不产生弓弦换弦弧线');
  const e5 = lane.notes.find((n) => n.midi === 76);
  check(e5?.stringIndex === 5 && e5.position === 12, 'E5 落在最高弦第 12 品');
}

console.log('\n=== 双六线谱：也不能重复 ===');
{
  const twoTab = GUITAR_XML.replace('group="pitched"', 'group="tablature"');
  const score = scoreFromMscx(parseMscx(twoTab), { name: 'two-tab' });
  check(score.lanes.length === 1 && score.lanes[0].kind === 'guitar', '双六线谱仍是一个吉他窗格');
  check(score.notes.length === 8, `双六线谱也只保留一份音符（实际 ${score.notes.length}）`);
  check(score.lanes[0].noteStaffIds.join(',') === '1', '没有标准谱时取第一条六线谱');
}

console.log('\n=== 多乐器：钢琴 + 吉他 ===');
{
  const score = scoreFromMscx(parseMscx(GUITAR_MIXED_XML), { name: 'mixed' });
  check(score.mode === 'multi', '多乐器模式');
  check(score.lanes.map((l) => l.kind).join(',') === 'piano,guitar', '钢琴与吉他各有一个窗格');
  check(score.ignoredParts.length === 0, '吉他参与显示后不再被忽略');
  check(score.notes.length === 1, 'score.notes 仍只放主窗格（钢琴）的音符');
  const g = score.lanes.find((l) => l.kind === 'guitar');
  check(g.staffIds.join(',') === '2,3', '第二把吉他谱表的 id 归属正确');
  check(g.noteStaffIds.join(',') === '2', '吉他窗格只取标准谱');
  check(g.stemGroups.length === 1 && g.stemGroups[0].key === 2 && g.stemGroups[0].staffIds.join(',') === '2,3', '吉他分轨组只包含自己的两个谱表');
  check(g.notes.length === 1, '吉他音数不重复');
}

console.log('\n=== 六弦吉他窗格（Three stub） ===');
{
  const parsed = parseMscx(GUITAR_XML);
  const laneData = scoreFromMscx(parsed, { name: 'guitar' }).lanes[0];
  const family = guitarFamilyOf(parsed.parts[0].instrumentId, parsed.parts[0].stringData);
  const before = registry.length;
  const lane = createGuitarLane({ family, laneName: 'Guitar' });
  check(lane.kind === 'guitar', '窗格声明 kind=guitar');
  lane.setScore(laneData);
  lane.setRect({ x: 0, y: 0, w: 1200, h: 520 });
  const d0 = lane.debug();
  check(d0.notes === 8, '窗格收到 8 个不重复音符');
  check(d0.strings === 6, '窗格动态创建 6 根弦');
  check(d0.frets === 22, '窗格使用谱面品数');
  check(d0.stringNames.join(',') === 'E2,A2,D3,G3,B3,E4', '窗格弦名正确');
  check(d0.perStringMax.join(',') === '0,0,0,0,1,12', `各弦最大品数 ${d0.perStringMax.join(',')}`);
  check(d0.low === 40 && d0.high === 76, `键盘范围覆盖 E2–E5（${d0.low}..${d0.high}）`);
  check(Array.isArray(d0.cuts) && d0.cuts.length === 6 && d0.cuts.every(Number.isFinite), '六根弦都有有效的水平区间');
  const meshes = registry.slice(before).filter((m) => m.capacity === 200);
  check(meshes.length === 1, '创建了一个 200 条的吉他音符 InstancedMesh');

  lane.update(0, 2.0);
  const d1 = lane.debug();
  check(d1.bars === 8, `t=0 时可见 8 条音符（实际 ${d1.bars}）`);
  check(d1.hits >= 1, 't=0 的第一个音有按键命中标记');
  check(d1.keys > 0, '绘制了吉他指板键盘');
  check(meshes[0].count === 8, '实例化音符条数量与 debug 一致');
  lane.dispose();
}

console.log('\n=== 吉他窗格只显示谱面实际音域 ===');
{
  const family = guitarFamilyOf('pluck.guitar.electric', {
    strings: [40, 45, 50, 55, 59, 64],
    frets: 24,
  });
  const lane = createGuitarLane({ family, laneName: 'High range' });
  lane.setScore({
    notes: [
      { midi: 72, time: 0, dur: 0.25, stringIndex: 5, position: 8 },
      { midi: 76, time: 0.25, dur: 0.25, stringIndex: 5, position: 12 },
      { midi: 80, time: 0.5, dur: 0.25, stringIndex: 5, position: 16 },
    ],
  });
  lane.setRect({ x: 0, y: 0, w: 1200, h: 520 });
  const d = lane.debug();
  check(d.low === 72 && d.high === 80, `高音区谱只显示 72–80（实际 ${d.low}–${d.high}）`);
  check(d.cuts.slice(0, 5).every((x) => x === null), '未用到的五根低音弦不画空白键盘区间');
  lane.update(0, 2.0);
  const du = lane.debug();
  check(du.keys === 9, `72–80 只画 9 个半音键（实际 ${du.keys}）`);
  lane.dispose();
}

console.log('\n=== 吉他窗格窄音域 / 单音 / 空谱适配 ===');
{
  const family = guitarFamilyOf('pluck.guitar.electric', {
    strings: [40, 45, 50, 55, 59, 64],
    frets: 24,
  });
  const single = createGuitarLane({ family, laneName: 'Single note' });
  single.setScore({ notes: [{ midi: 61, time: 0, dur: 0.25, stringIndex: 4, position: 2 }] });
  single.setRect({ x: 0, y: 0, w: 1200, h: 520 });
  const d = single.debug();
  check(d.low === 61 && d.high === 61, '单音只取该音为音域');
  check(Math.abs(d.frameWidth - 4) < 0.05, `窄音域至少保留 4 个白键宽视野（实际 ${d.frameWidth}）`);
  check(d.fallHeight > 0.2, `单音时仍保留正的下落区（${d.fallHeight}）`);
  single.update(0, 2.0);
  const du = single.debug();
  check(du.keys === 1, `单音只画 1 个键（实际 ${du.keys}）`);
  single.dispose();

  const empty = createGuitarLane({ family, laneName: 'Empty' });
  empty.setScore({ notes: [] });
  empty.setRect({ x: 0, y: 0, w: 1200, h: 520 });
  const de = empty.debug();
  check(de.low === null && de.high === null, '空谱没有音域，也不强行补空弦');
  empty.update(0, 2.0);
  check(empty.debug().keys === 0, '空谱不画任何键且不报错');
  empty.dispose();
}

console.log('\n=== 谱面弦位/品位：解析优先级与保底 ===');
{
  const family = guitarFamilyOf('pluck.guitar.electric', {
    strings: [40, 45, 50, 55, 59, 64],
    frets: 22,
  });
  const auto61 = assignString(family, 61);
  const valid = resolvePerformancePosition(family, {
    midi: 61,
    sourcePitch: 61,
    sourceString: 3,
    sourceFret: 11,
  });
  check(
    valid.stringIndex === 2 && valid.position === 11 && valid.source === 'score',
    'D 弦 11 品（MuseScore string=3）→ 内部 stringIndex=2、position=11',
  );
  const ottava = resolvePerformancePosition(family, {
    midi: 73,
    sourcePitch: 61,
    sourceString: 3,
    sourceFret: 11,
  });
  check(
    ottava.stringIndex === 2 && ottava.position === 11 && ottava.source === 'score',
    '8va 后 midi=73 仍用原始 sourcePitch=61 校验，弦位保持有效',
  );
  const missing = resolvePerformancePosition(family, { midi: 61 });
  check(
    missing.source === 'auto' && missing.stringIndex === auto61.stringIndex && missing.position === auto61.position,
    '没有 <string>/<fret> → 自动落弦',
  );
  const badString = resolvePerformancePosition(family, {
    midi: 61,
    sourcePitch: 61,
    sourceString: 9,
    sourceFret: 11,
  });
  check(badString.source === 'auto' && badString.position === auto61.position, '弦号越界 → 自动兜底');
  const badFret = resolvePerformancePosition(family, {
    midi: 73,
    sourcePitch: 73,
    sourceString: 3,
    sourceFret: 23,
  });
  check(badFret.source === 'auto', '品位超过谱面 22 品 → 自动兜底');
  const badPitch = resolvePerformancePosition(family, {
    midi: 62,
    sourcePitch: 62,
    sourceString: 3,
    sourceFret: 11,
  });
  check(badPitch.source === 'auto', '弦位+品位与音高不一致 → 自动兜底');
  const derived = resolvePerformancePosition(family, {
    midi: 65,
    sourcePitch: 65,
    sourceString: 2,
    sourceFret: 10,
    sourceDerived: 'trill',
  });
  check(
    derived.stringIndex === 3 && derived.position === 10 && derived.source === 'trill-derived',
    'trill 辅助音：同弦 G3、10 品，来源记为 trill-derived',
  );
  const derivedTooHigh = resolvePerformancePosition(family, {
    midi: 78,
    sourcePitch: 78,
    sourceString: 2,
    sourceFret: 23,
    sourceDerived: 'trill',
  });
  check(derivedTooHigh.source === 'auto', 'trill 派生品位超上限 → 自动兜底');

  const fg = fingeringFor(family, [
    { midi: 61, sourcePitch: 61, sourceString: 3, sourceFret: 11 },
    { midi: 67 },
  ]);
  check(
    fg.notes[0].stringIndex === 2 &&
      fg.notes[0].position === 11 &&
      fg.notes[0].positionSource === 'score' &&
      fg.notes[0].autoStringIndex === 4 &&
      fg.notes[0].autoPosition === 2,
    'fingeringFor() 原谱位置优先，同时保留旧显示用的自动位置',
  );
  check(
    fg.notes[1].positionSource === 'auto' && fg.notes[1].stringIndex === fg.notes[1].autoStringIndex,
    '缺数据的音符在 fingeringFor() 中走自动兜底',
  );

  const dup = guitarFamilyOf('pluck.guitar.electric', {
    strings: [64, 40, 45, 50, 55, 59, 64],
    frets: 24,
  });
  check(
    dup.strings.length === 7 && dup.strings.filter((s) => s.open === 64).length === 2,
    '重复空弦不被 Set 去重：7 根弦都保留',
  );
  const s0 = resolvePerformancePosition(dup, { midi: 64, sourcePitch: 64, sourceString: 0, sourceFret: 0 });
  const s6 = resolvePerformancePosition(dup, { midi: 64, sourcePitch: 64, sourceString: 6, sourceFret: 0 });
  check(
    s0.source === 'score' &&
      s6.source === 'score' &&
      s0.stringIndex === 6 &&
      s6.stringIndex === 5,
    '重复音高时 MuseScore 原始弦号仍映射到各自不同的内部弦（0→内部6，6→内部5）',
  );
}

console.log('\n=== 谱面弦位：Tie / Trill 传递与旧窗格兼容 ===');
{
  const parsed = parseMscx(GUITAR_FINGERING_XML);
  check(parsed.stats.tieRefingered === 0, '合成谱没有连音线中途换弦');
  const tied = parsed.notes.filter((n) => n.midi === 61);
  check(tied.length === 1, `两段 Tie 合并为 1 个音（实际 ${tied.length}）`);
  check(
    tied[0]?.tick === 0 &&
      tied[0]?.dur === 480 &&
      tied[0]?.sourceString === 3 &&
      tied[0]?.sourceFret === 11 &&
      tied[0]?.sourcePitch === 61,
    'Tie 合并保留首段弦位（D 弦11品）并累加时值',
  );
  const main = parsed.notes.filter((n) => n.midi === 64);
  const upper = parsed.notes.filter((n) => n.midi === 65);
  check(main.length === 8 && upper.length === 8, `半音符 trill 展开为 8+8 个交替音（${main.length}+${upper.length}）`);
  check(
    main.every((n) => n.sourceString === 2 && n.sourceFret === 9 && n.sourcePitch === 64 && n.sourceDerived === null),
    'trill 主音（k 偶数）保留原谱弦位/音高，不标记派生',
  );
  check(
    upper.every(
      (n) => n.sourceString === 2 && n.sourceFret === 10 && n.sourcePitch === 65 && n.sourceDerived === 'trill',
    ),
    'trill 上方邻音（k 奇数）同弦推一品并标记 trill 派生',
  );
  const missing = parsed.notes.find((n) => n.midi === 67);
  check(
    missing?.sourceString === null && missing?.sourceFret === null && missing?.sourcePitch === 67,
    '没有弦位字段的音符：sourceString/sourceFret 为 null，保留原音高',
  );

  const score = scoreFromMscx(parsed, { name: 'guitar-fingering' });
  const g = score.lanes[0];
  check(g.kind === 'guitar' && g.notes.length === 18, 'score.js 保留全部 18 个输出音符');
  const tn = g.notes.find((n) => n.midi === 61);
  check(
    tn?.stringIndex === 2 &&
      tn?.position === 11 &&
      tn?.positionSource === 'score' &&
      tn?.autoStringIndex === 4 &&
      tn?.autoPosition === 2,
    'score 音符：权威弦位 D 弦11品，旧显示自动位置 B 弦2品',
  );
  const s64 = g.notes.filter((n) => n.midi === 64);
  const s65 = g.notes.filter((n) => n.midi === 65);
  check(
    s64.length === 8 && s64.every((n) => n.stringIndex === 3 && n.position === 9 && n.positionSource === 'score'),
    'score 音符：trill 主音统一落在 G3 弦 9 品，来源 score',
  );
  check(
    s65.length === 8 &&
      s65.every((n) => n.stringIndex === 3 && n.position === 10 && n.positionSource === 'trill-derived'),
    'score 音符：trill 辅助音统一落在 G3 弦 10 品，来源 trill-derived',
  );
  const miss = g.notes.find((n) => n.midi === 67);
  check(miss?.positionSource === 'auto' && miss?.sourceString === null, 'score 音符：缺弦位走自动兜底');

  const family = guitarFamilyOf(parsed.parts[0].instrumentId, parsed.parts[0].stringData);
  const legacy = createGuitarLane({ family, laneName: 'Legacy display' });
  legacy.setScore(g);
  legacy.setRect({ x: 0, y: 0, w: 1200, h: 520 });
  const ld = legacy.debug();
  check(
    ld.perStringMax.join(',') === '0,0,0,0,2,3',
    `旧吉他窗格暂时仍按自动位置绘制（perStringMax ${ld.perStringMax.join(',')}）`,
  );
  legacy.update(0, 2.0);
  check(legacy.debug().bars > 0, '旧吉他窗格没有因显式弦位与旧键盘色带不重合而丢音符');
  legacy.dispose();
}

console.log('\n=== 同音同声部、不同弦位的两条 Tie 链 ===');
{
  const parsed = parseMscx(GUITAR_TIE_SOURCE_XML);
  const n61 = parsed.notes.filter((n) => n.midi === 61);
  check(n61.length === 2, `两条链保留为 2 个音（实际 ${n61.length}）`);
  check(n61.every((n) => n.dur === 480), '两条链各合并为 480 tick');
  const src = n61.map((n) => `${n.sourceString}/${n.sourceFret}`).sort().join(',');
  check(src === '1/2,3/11', `弦位各自保留：D 弦11品与 B 弦2品（${src}）`);
  check(parsed.stats.tieRefingered === 0, '两条链都没有中途换弦');
  const score = scoreFromMscx(parsed, { name: 'guitar-tie-source' });
  const g = score.lanes[0];
  check(g.notes.length === 2 && g.notes.every((n) => n.positionSource === 'score'), '两音都保留原谱弦位');
  const pos = g.notes.map((n) => `${n.stringIndex}/${n.position}`).sort().join(',');
  check(pos === '2/11,4/2', `规范化后分别为 D3 弦11品、B3 弦2品（${pos}）`);
}

console.log(fails === 0 ? '\n全部通过' : `\n${fails} 项失败`);
process.exit(fails === 0 ? 0 : 1);
