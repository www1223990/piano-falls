// 舞台：一个 WebGL 画布 + N 个自由窗格（lane）。
// 每个窗格有自己的场景和相机，渲染时用 viewport + scissor 切到自己的矩形里，
// 所以"多乐器"只是多画几次，不需要多个画布（浏览器对 WebGL 上下文数量有限制）。
//
// 窗格不再按"权重分栏"，而是各有自由矩形 {x,y,w,h}；重叠时按 z 序绘制。
// 预设（分栏/并排/网格）只是批量算一次矩形。

import * as THREE from 'three';
import { createStage as createPianoLane } from './waterfall.js';
import { createStringsLane } from './lane-strings.js';
import { createGuitarLane } from './lane-guitar.js';
import { createGuitarTimelineLane } from './lane-guitar-timeline.js';
import { createGuitarFretboardLane } from './guitar-fretboard.js';
import { usedStringLegend } from './guitar-palette.js';

const MIN_W = 260;
const MIN_H = 110;
let topInset = 96;     // 左上角 HUD
let bottomInset = 168; // 底部控制面板（控制栏收起时变小）
const HEAD_H = 26;        // 窗格标题栏高度（内容要让出来）
const PANE_BG = 0x080d16;
const LS_KEY = 'piano-falls:layout';
// 布局默认值改过一次（多窗格从上下堆叠改为优先并排）：旧缓存没有版本号，载入时忽略一次，
// 之后用户手动选的布局仍按新版本正常恢复。
const LAYOUT_VERSION = 2;

export function createStage(container, { mode = '2d' } = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearAlpha(1);
  container.appendChild(renderer.domElement);

  let lanes = []; // { lane, spec, rect, z, hidden, index }
  let mode2d = mode !== '3d';
  let layoutMode = 'split-v';
  let zTop = 1;
  let currentScore = null;
  let currentSpecs = [];
  let guitarTimeline = new Set(); // 普通布局里主动切成六弦时间轴的吉他 sourceIndex
  let guitarThree = null; // { sourceIndex, auto, returnState, returnMode2d }
  let guitarLeftFrac = 0.6;
  let guitarTopFrac = 0.7;
  // 载入乐谱时算出来的初始布局不该覆盖用户存好的布局，只在用户操作后写盘
  let persistEnabled = false;
  let size = { w: container.clientWidth || window.innerWidth, h: container.clientHeight || window.innerHeight };

  function disposeLanes() {
    for (const item of lanes) {
      try {
        item.lane.dispose?.();
      } catch {
        /* ignore */
      }
    }
    lanes = [];
  }

  function persist() {
    if (!persistEnabled || guitarThree) return;
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({
        version: LAYOUT_VERSION,
        mode: layoutMode,
        view: 'normal',
        count: lanes.length,
        panes: lanes.map((l) => ({ hidden: l.hidden, rect: l.rect })),
      }));
    } catch {
      /* 没有 localStorage 就算了，不影响使用 */
    }
  }

  function restore() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (!data || data.version !== LAYOUT_VERSION || data.count !== lanes.length || data.mode === 'guitar-3') return false;
      lanes.forEach((l, i) => {
        const saved = data.panes?.[i];
        if (!saved) return;
        l.hidden = !!saved.hidden;
        if (saved.rect) l.rect = saved.rect;
      });
      layoutMode = data.mode || preferredLayout();
      recompute();
      return true;
    } catch {
      return false;
    }
  }

  function resetLayout() {
    try {
      localStorage.removeItem(LS_KEY);
    } catch {
      /* ignore */
    }
    if (guitarThree) {
      guitarLeftFrac = 0.6;
      guitarTopFrac = 0.7;
      lanes.forEach((l) => {
        l.hidden = false;
      });
      recompute();
      return;
    }
    lanes.forEach((l) => {
      l.hidden = false;
    });
    layoutMode = preferredLayout();
    recompute();
  }

  function area() {
    return {
      x: 0,
      y: topInset,
      w: Math.max(MIN_W, size.w),
      h: Math.max(MIN_H * 2, size.h - topInset - bottomInset),
    };
  }

  /** 多窗格优先并排；窗格多到最小宽度排不下时退到网格，避免并排溢出屏幕。 */
  function preferredLayout() {
    if (lanes.length <= 1) return 'split-v';
    const a = area();
    return lanes.length * MIN_W <= a.w ? 'split-h' : 'grid';
  }

  function clampRect(r) {
    const a = area();
    const w = Math.max(MIN_W, Math.min(r.w, a.w));
    const h = Math.max(MIN_H, Math.min(r.h, a.h));
    const x = Math.max(a.x, Math.min(r.x, a.x + a.w - w));
    const y = Math.max(a.y, Math.min(r.y, a.y + a.h - h));
    return { x, y, w, h };
  }

  function setScore(score) {
    disposeLanes();
    currentScore = score;
    currentSpecs = (score.lanes?.length
      ? score.lanes
      : [{ kind: 'piano', name: score.name || '钢琴', notes: score.notes }]
    ).slice();
    guitarTimeline = new Set();
    guitarThree = null;
    guitarLeftFrac = 0.6;
    guitarTopFrac = 0.7;
    persistEnabled = false;

    // 单吉他自动进入三视；多吉他/混合乐器默认保持普通瀑布，并优先并排。
    if (currentSpecs.length === 1 && currentSpecs[0].kind === 'guitar') {
      enterGuitarThree(0, { auto: true });
      return;
    }

    buildNormal(null);
    layoutMode = preferredLayout();
    if (!restore()) recompute();
    persistEnabled = true;
  }

  function familyFromSpec(spec) {
    const names = spec.stringNames ?? ['G', 'D', 'A', 'E'];
    const opens = spec.stringOpens ?? [55, 62, 69, 76];
    return {
      name: spec.familyName || spec.name,
      frets: spec.frets ?? undefined,
      strings: names.map((n, i) => ({ name: n, open: opens[i] })),
    };
  }

  /** 窗格内容区域：让出顶部标题栏，WebGL viewport 和 lane.setRect 必须用同一矩形。 */
  function contentRect(item) {
    return {
      x: item.rect.x,
      y: item.rect.y + HEAD_H,
      w: item.rect.w,
      h: Math.max(60, item.rect.h - HEAD_H),
    };
  }

  /** 普通布局里某个吉他窗格当前用默认彩色键盘还是六弦时间轴 */
  function normalViewKind(spec, sourceIndex) {
    if (spec.kind === 'guitar') return guitarTimeline.has(sourceIndex) ? 'guitar-timeline' : 'guitar';
    return spec.kind;
  }

  /**
   * 为一个声部创建显示 lane。三视的每一块都直接引用同一个 spec.notes 数组对象，
   * 绝不复制/重算一套音符。displayName 只是窗格标题。
   */
  function makeItem(spec, viewKind, { index, sourceIndex, role = 'normal', displayName, minKeys = 0 } = {}) {
    let lane;
    let name = displayName ?? spec.name;
    let displayKind = viewKind;
    let weight = spec.kind === 'piano' ? 1.3 : 1;

    if (viewKind === 'guitar-roll') {
      lane = createPianoLane(null, { mode: '2d', headless: true, colorBy: 'string', minKeys });
      lane.setScore({
        notes: spec.notes,
        measures: currentScore?.measures ?? [],
        beats: currentScore?.beats ?? [],
      });
      name = displayName ?? spec.name;
    } else if (viewKind === 'guitar-timeline') {
      lane = createGuitarTimelineLane({ family: familyFromSpec(spec), laneName: name });
      lane.setScore(spec);
    } else if (viewKind === 'guitar-fretboard') {
      lane = createGuitarFretboardLane({ family: familyFromSpec(spec), laneName: name });
      lane.setScore(spec);
    } else if (viewKind === 'guitar') {
      lane = createGuitarLane({ family: familyFromSpec(spec), laneName: name });
      lane.setScore(spec);
    } else if (spec.kind === 'strings') {
      lane = createStringsLane({ family: familyFromSpec(spec), laneName: name });
      lane.setScore(spec);
    } else {
      lane = createPianoLane(null, { mode: mode2d ? '2d' : '3d', headless: true });
      lane.setScore({
        notes: spec.notes,
        measures: currentScore?.measures ?? [],
        beats: currentScore?.beats ?? [],
      });
    }

    return {
      lane,
      spec,
      sourceIndex: Number.isInteger(sourceIndex) ? sourceIndex : index,
      viewKind: displayKind,
      displayName: name,
      role,
      weight,
      hidden: false,
      index,
      z: ++zTop,
      rect: null,
    };
  }

  function buildNormal(restoreState) {
    lanes = currentSpecs.map((spec, index) =>
      makeItem(spec, normalViewKind(spec, index), { index, sourceIndex: index, role: 'normal' }),
    );
    if (restoreState) {
      lanes.forEach((item, i) => {
        const saved = restoreState.lanes?.[i];
        if (!saved) return;
        item.hidden = !!saved.hidden;
        if (saved.rect) item.rect = { ...saved.rect };
        if (Number.isFinite(saved.z)) item.z = saved.z;
      });
      layoutMode = restoreState.layoutMode || preferredLayout();
      zTop = Math.max(zTop, restoreState.zTop || 0, ...lanes.map((l) => l.z));
      recompute();
    }
  }

  function enterGuitarThree(sourceIndex, { auto = false } = {}) {
    const spec = currentSpecs[sourceIndex];
    if (!spec || spec.kind !== 'guitar' || guitarThree) return false;
    const returnState = auto
      ? null
      : {
          layoutMode,
          zTop,
          lanes: lanes.map((item) => ({
            hidden: item.hidden,
            rect: item.rect ? { ...item.rect } : null,
            z: item.z,
          })),
        };
    const returnMode2d = mode2d;
    disposeLanes();
    mode2d = true; // 吉他三视固定 2D；退出时恢复之前的模式
    guitarThree = { sourceIndex, auto, returnState, returnMode2d };
    const minKeys = currentSpecs.length === 1 ? 25 : 0;
    lanes = [
      makeItem(spec, 'guitar-roll', {
        index: 0,
        sourceIndex,
        role: 'left',
        minKeys,
      }),
      makeItem(spec, 'guitar-timeline', {
        index: 1,
        sourceIndex,
        role: 'timeline',
      }),
      makeItem(spec, 'guitar-fretboard', {
        index: 2,
        sourceIndex,
        role: 'fretboard',
      }),
    ];
    layoutMode = 'guitar-3';
    persistEnabled = false;
    recompute();
    return true;
  }

  function exitGuitarThree() {
    if (!guitarThree) return false;
    const { returnState, returnMode2d } = guitarThree;
    disposeLanes();
    guitarThree = null;
    mode2d = returnState ? (returnMode2d ?? true) : true;
    buildNormal(returnState || null);
    if (!returnState) {
      layoutMode = preferredLayout();
      recompute();
    }
    persistEnabled = true;
    persist();
    return true;
  }

  function toggleGuitarTimeline(sourceIndex) {
    if (guitarThree) return false;
    const spec = currentSpecs[sourceIndex];
    if (!spec || spec.kind !== 'guitar') return false;
    const item = lanes.find((l) => l.sourceIndex === sourceIndex && l.role === 'normal');
    if (!item) return false;

    if (guitarTimeline.has(sourceIndex)) guitarTimeline.delete(sourceIndex);
    else guitarTimeline.add(sourceIndex);
    const nextKind = guitarTimeline.has(sourceIndex) ? 'guitar-timeline' : 'guitar';
    const next = makeItem(spec, nextKind, { index: item.index, sourceIndex, role: 'normal' });
    next.hidden = item.hidden;
    next.rect = item.rect ? { ...item.rect } : null;
    next.z = item.z;
    try {
      item.lane.dispose?.();
    } catch {
      /* ignore */
    }
    lanes[lanes.indexOf(item)] = next;
    recompute();
    return true;
  }

  function setGuitarSplit(axis, frac) {
    if (!guitarThree) return;
    const v = Number(frac);
    if (!Number.isFinite(v)) return;
    if (axis === 'x') guitarLeftFrac = Math.max(0.3, Math.min(0.8, v));
    else if (axis === 'y') guitarTopFrac = Math.max(0.3, Math.min(0.84, v));
    recompute();
  }

  function runPaneAction(index, actionId) {
    const item = lanes.find((l) => l.index === index);
    if (!item) return false;
    if (actionId === 'guitar-exit-three-view') return exitGuitarThree();
    if (actionId === 'guitar-three-view') return enterGuitarThree(item.sourceIndex);
    if (actionId === 'guitar-toggle-timeline') return toggleGuitarTimeline(item.sourceIndex);
    return false;
  }

  /** 按当前预设重算所有窗格矩形 */
  function recompute() {
    size = { w: container.clientWidth || window.innerWidth, h: container.clientHeight || window.innerHeight };
    renderer.setSize(size.w, size.h);
    const a = area();
    if (layoutMode === 'guitar-3' && guitarThree) {
      // 左 60% / 右 40%；右侧上 70% / 下 30%；由窗格间的拖动条实时调整。
      const minW = Math.min(MIN_W, a.w / 2);
      const minH = Math.min(MIN_H, a.h / 2);
      const leftW = Math.max(minW, Math.min(a.w - minW, a.w * guitarLeftFrac));
      const topH = Math.max(minH, Math.min(a.h - minH, a.h * guitarTopFrac));
      const rightW = a.w - leftW;
      for (const item of lanes) {
        if (item.role === 'left') {
          item.rect = { x: a.x, y: a.y, w: leftW, h: a.h };
        } else if (item.role === 'timeline') {
          item.rect = { x: a.x + leftW, y: a.y, w: rightW, h: topH };
        } else if (item.role === 'fretboard') {
          item.rect = { x: a.x + leftW, y: a.y + topH, w: rightW, h: a.h - topH };
        }
      }
      for (const item of lanes) {
        if (!item.rect || item.hidden) continue;
        item.lane.setRect(contentRect(item));
      }
      return;
    }
    const visible = lanes.filter((l) => !l.hidden);
    if (!visible.length) return;

    if (layoutMode === 'free') {
      for (const item of visible) item.rect = clampRect(item.rect ?? a);
    } else if (layoutMode === 'split-v' || layoutMode === 'split-h') {
      const total = visible.reduce((s, l) => s + l.weight, 0) || 1;
      let p = 0;
      for (const item of visible) {
        const frac = item.weight / total;
        if (layoutMode === 'split-v') {
          const h = Math.max(MIN_H, a.h * frac);
          item.rect = { x: a.x, y: a.y + p, w: a.w, h };
          p += h;
        } else {
          const w = Math.max(MIN_W, a.w * frac);
          item.rect = { x: a.x + p, y: a.y, w, h: a.h };
          p += w;
        }
      }
    } else {
      // 网格
      const n = visible.length;
      const cols = Math.ceil(Math.sqrt(n));
      const rows = Math.ceil(n / cols);
      const cw = a.w / cols;
      const ch = a.h / rows;
      visible.forEach((item, i) => {
        const c = i % cols;
        const r = Math.floor(i / cols);
        item.rect = { x: a.x + c * cw, y: a.y + r * ch, w: cw, h: ch };
      });
    }

    // 内容矩形要让出标题栏，否则瀑布被标题栏压住
    for (const item of visible) item.lane.setRect(contentRect(item));
    persist();
  }

  function setLayout(next) {
    if (guitarThree) return; // 三视布局用自身拖动条调整，不能用分栏/网格直接拆散
    layoutMode = next;
    recompute();
  }

  /** 手动改一个窗格的矩形（拖动/缩放），自动进入自由模式 */
  function setPaneRect(index, rect) {
    if (guitarThree) return; // 三视布局固定角色，只通过两条分隔条调整
    const item = lanes.find((l) => l.index === index);
    if (!item) return;
    item.rect = clampRect(rect);
    layoutMode = 'free';
    item.lane.setRect(contentRect(item));
    persist();
  }

  function setWeights(weights) {
    if (guitarThree) return;
    lanes.forEach((item, i) => {
      if (typeof weights[i] === 'number') item.weight = Math.max(0.15, weights[i]);
    });
    if (layoutMode === 'free') layoutMode = preferredLayout();
    recompute();
  }

  function bringToFront(index) {
    const item = lanes.find((l) => l.index === index);
    if (item) item.z = ++zTop;
  }

  function showLane(index, visible) {
    const item = lanes.find((l) => l.index === index);
    if (!item) return;
    item.hidden = !visible;
    if (visible) item.z = ++zTop;
    recompute();
    persist();
  }

  function getPanes() {
    const three = !!guitarThree;
    return lanes.map((item) => {
      const spec = item.spec;
      const actions = [];
      if (three) {
        actions.push({ id: 'guitar-exit-three-view', label: '退出三视', title: '退出吉他三视，恢复原来的窗格布局' });
      } else if (spec.kind === 'guitar') {
        actions.push({ id: 'guitar-three-view', label: '三视', title: '为这把吉他打开三视图（专注模式）' });
        actions.push({
          id: 'guitar-toggle-timeline',
          label: item.viewKind === 'guitar-timeline' ? '瀑布' : '六弦',
          title: item.viewKind === 'guitar-timeline' ? '切回默认的按音高彩色键盘' : '切换为六弦时间轴',
        });
      }
      const isStringLegendPane = item.viewKind === 'guitar-roll';
      const newGuitarView =
        item.viewKind === 'guitar-roll' || item.viewKind === 'guitar-timeline' || item.viewKind === 'guitar-fretboard';
      const hasAuto = newGuitarView && (spec.notes ?? []).some((n) => n.positionSource === 'auto');
      return {
        index: item.index,
        name: item.displayName ?? spec.name,
        kind: item.viewKind,
        family: spec.familyName || '',
        hidden: item.hidden,
        rect: item.rect,
        z: item.z,
        weight: item.weight,
        layout: layoutMode,
        role: item.role,
        sourceIndex: item.sourceIndex,
        locked: layoutMode === 'guitar-3',
        actions,
        legend: isStringLegendPane ? usedStringLegend(familyFromSpec(spec), spec.notes) : null,
        notice:
          hasAuto && (item.viewKind === 'guitar-roll' || (item.viewKind === 'guitar-timeline' && !three))
            ? '含自动推算'
            : '',
      };
    });
  }

  function setMode(next) {
    if (guitarThree) {
      mode2d = true;
      return;
    }
    mode2d = next !== '3d';
    for (const item of lanes) item.lane.setMode?.(mode2d ? '2d' : '3d');
    recompute();
  }

  function setMeasureVisible(on) {
    for (const item of lanes) item.lane.setMeasureVisible?.(on);
  }

  /** 只对钢琴（键盘）窗格有意义：显示/隐藏某只手 */
  function setHandVisible(hand, visible) {
    for (const item of lanes) {
      if (item.viewKind === 'piano') item.lane.setHandVisible?.(hand, visible);
    }
  }

  /** 键盘高度（占窗格高度比例），拖键盘上沿时调用 */
  function setKeyFrac(f) {
    for (const item of lanes) item.lane.setKeyFrac?.(f);
  }

  function getKeyFrac() {
    const item = lanes.find((l) => !l.hidden && l.lane.getKeyFrac) ?? lanes.find((l) => l.lane.getKeyFrac);
    return item?.lane.getKeyFrac?.() ?? 0.28;
  }

  /** 舞台上下留白：底部控制栏收起时把它变小，窗格就能往下长 */
  function setInsets(top, bottom) {
    if (Number.isFinite(top)) topInset = top;
    if (Number.isFinite(bottom)) bottomInset = bottom;
    recompute();
  }

  function getInsets() {
    return { top: topInset, bottom: bottomInset };
  }

  function update(scoreTime, fallDuration) {
    for (const item of lanes) {
      if (item.hidden || !item.rect) continue;
      item.lane.update(scoreTime, fallDuration);
    }
  }

  function draw() {
    renderer.setScissorTest(false);
    renderer.setClearColor(PANE_BG, 1);
    renderer.clear();
    renderer.setScissorTest(true);
    const H = size.h;
    // 按 z 从小到大画，后画的盖住先画的
    const ordered = lanes.filter((l) => !l.hidden && l.rect).sort((a, b) => a.z - b.z);
    for (const item of ordered) {
      const { x, y, w, h } = contentRect(item);
      const glY = H - y - h;
      renderer.setViewport(x, glY, w, h);
      renderer.setScissor(x, glY, w, h);
      renderer.clear(); // 每个窗格先铺自己的底色，重叠时才像"窗口"
      renderer.render(item.lane.getScene(), item.lane.getCamera());
    }
    renderer.setScissorTest(false);
  }

  renderer.setSize(size.w, size.h);

  return {
    setScore,
    setMode,
    getMode: () => (mode2d ? '2d' : '3d'),
    setMeasureVisible,
    setHandVisible,
    setKeyFrac,
    getKeyFrac,
    setInsets,
    getInsets,
    setLayout,
    resetLayout,
    getLayout: () => layoutMode,
    setGuitarSplit,
    runPaneAction,
    isGuitarThreeView: () => !!guitarThree,
    getGuitarThree: () => (guitarThree ? { ...guitarThree } : null),
    setPaneRect,
    setWeights,
    bringToFront,
    showLane,
    getPanes,
    resize: recompute,
    update,
    draw,
    renderer,
    getArea: area,
    minSize: { w: MIN_W, h: MIN_H },
    dispose: disposeLanes,
    debug: () =>
      lanes.map((item) => ({
        kind: item.viewKind,
        role: item.role,
        sourceIndex: item.sourceIndex,
        name: item.displayName ?? item.spec.name,
        hidden: item.hidden,
        rect: item.rect,
        z: item.z,
        ...(item.lane.debug?.() ?? {}),
      })),
  };
}
