// 吉他指板窗格（弹拨按品，不是弓弦）。
//
// 吉他的标准谱和六线谱经常是同一个 Part 下的 linked 双谱表。谱面层只取有音高的那份
// 演奏事件，这里一个 Part 只画一个窗格；音高按实际定弦从低到高落到六根弦上。
// 和 lane-strings 的键盘分段思路一致，但弦数、定弦、品数都跟随谱面 StringData，
// 不写死四根弦，也不画弓弦才有的换弦弧线。

import * as THREE from 'three';
import { pitchName, assignString, GUITAR_FAMILY } from './instruments.js';
import { buildKeyboardRange } from './keyboard-layout.js';
import { STRING_COLORS } from './guitar-palette.js';
import { gapForSpan } from './note-gap.js';

const MAX_BARS = 200;
const MAX_KEYS = 96;
const MAX_LABELS = 40;
const MAX_HITS = 32;

const SEP_W = 0.11;
const KEY_GAP = 0.03;
// 很窄的音域（例如只有一两个音）不能把按键放大到占满整条窗格；
// 至少保留 4 个白键宽的视野，键本身仍只画谱面音域内的那些。
const MIN_FRAME_WIDTH = 4;

const hasDOM = typeof document !== 'undefined' && typeof document.createElement === 'function';
const texCache = new Map();

function labelTexture(text, { size = 44, color = '#ffffff', weight = '700', outline = '' } = {}) {
  const key = `${text}|${size}|${color}|${weight}|${outline}`;
  if (texCache.has(key)) return texCache.get(key);
  if (!hasDOM) return null;
  const w = 256;
  const h = 96;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  g.clearRect(0, 0, w, h);
  g.font = `${weight} ${size}px ui-sans-serif, system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  // 深色描边让浅色/高饱和弦色上的白字也能读清。
  if (outline) {
    g.lineJoin = 'round';
    g.lineWidth = Math.max(3, size * 0.1);
    g.strokeStyle = outline;
    g.strokeText(text, w / 2, h / 2);
  }
  g.fillStyle = color;
  g.fillText(text, w / 2, h / 2);
  const t = new THREE.CanvasTexture(c);
  t.needsUpdate = true;
  texCache.set(key, t);
  return t;
}

export function createGuitarLane({ family, laneName } = {}) {
  const model =
    family && Array.isArray(family.strings) && family.strings.length ? family : GUITAR_FAMILY;
  const strings = model.strings;
  const nStrings = strings.length;
  const colors = strings.map((_, i) => STRING_COLORS[i % STRING_COLORS.length]);

  const scene = new THREE.Scene();
  let camera = new THREE.OrthographicCamera(-8, 8, 5, -5, 0.1, 100);
  let rect = { x: 0, y: 0, w: 800, h: 400 };

  const view = { worldW: 16, keyH: 1.6, legendH: 0.7, baseY: 2.3, fallHeight: 4, visibleH: 6, halfW: 8 };
  const state = {
    notes: [],
    cursor: 0,
    lastTime: -Infinity,
    perStringMax: Array(nStrings).fill(0),
    keyByMidi: new Map(),
    segs: null,
  };

  const box = new THREE.BoxGeometry(1, 1, 1);
  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  const WHITE = new THREE.Color('#ffffff');
  const DIM = new THREE.Color('#88909c');
  let keyboard = null;

  function baseColor(s, out) {
    return out.set(colors[s] ?? colors[0]);
  }

  // 旧的单窗格显示模型是“一个 MIDI 一个键盘键”。在三视图上线前，这里继续用
  // 自动落弦位置（auto*）画旧窗格；谱面弦位/品位保存在 stringIndex/position 里，
  // 不要在这个旧显示层里把两者混合，否则旧键盘色带会把一部分音符裁掉。
  function legacyFingering(n) {
    if (Number.isInteger(n.autoStringIndex)) {
      return { stringIndex: n.autoStringIndex, position: Number.isInteger(n.autoPosition) ? n.autoPosition : 0 };
    }
    return Number.isInteger(n.stringIndex)
      ? { stringIndex: n.stringIndex, position: n.position ?? 0 }
      : assignString(model, n.midi);
  }

  function legacyStringIndex(n) {
    return legacyFingering(n).stringIndex;
  }

  function annotateKeys() {
    state.keyByMidi.clear();
    if (!keyboard) return;
    for (const k of keyboard.keys) {
      const a = assignString(model, k.midi);
      k.stringIndex = a.stringIndex;
      k.position = a.position;
      state.keyByMidi.set(k.midi, k);
    }
  }

  /** 键盘在视图里的实际横向占位（含首尾黑键的外沿），用于居中与窄音域适配。 */
  function keyFrame() {
    if (!keyboard || !keyboard.keys.length) return { cx: 0, width: MIN_FRAME_WIDTH, extent: 0 };
    let left = Infinity;
    let right = -Infinity;
    for (const k of keyboard.keys) {
      left = Math.min(left, k.x - k.w / 2);
      right = Math.max(right, k.x + k.w / 2);
    }
    const extent = Math.max(0.1, right - left);
    return { cx: (left + right) / 2, width: Math.max(extent, MIN_FRAME_WIDTH), extent };
  }

  // ---- 每根弦的发光底色（演奏时整段亮）----
  const glowBands = colors.map((color) => {
    const m = new THREE.Mesh(
      box,
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: 0, depthWrite: false }),
    );
    m.frustumCulled = false;
    scene.add(m);
    return m;
  });

  // ---- 弦的键盘 / 触发键 ----
  const keyMesh = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial({}), MAX_KEYS);
  keyMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  keyMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_KEYS * 3).fill(1), 3);
  keyMesh.count = 0;
  keyMesh.frustumCulled = false;
  scene.add(keyMesh);

  // ---- 弦的大色块 + 弦名 ----
  const legendBlocks = colors.map((color) => {
    const m = new THREE.Mesh(
      box,
      new THREE.MeshBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: 0.95 }),
    );
    scene.add(m);
    return m;
  });
  const legendLabels = colors.map(() => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false }));
    s.visible = false;
    scene.add(s);
    return s;
  });

  // ---- 相邻弦之间的粗分隔线 ----
  const separators = Array.from({ length: Math.max(0, nStrings - 1) }, () => {
    const m = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.95 }));
    m.visible = false;
    scene.add(m);
    return m;
  });

  // ---- 按下的标记（亮红条 + 白色垫底）----
  const hitBack = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial({ color: 0xffffff }), MAX_HITS);
  hitBack.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  hitBack.count = 0;
  hitBack.frustumCulled = false;
  scene.add(hitBack);
  const hitMesh = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial({ color: 0xff3b30 }), MAX_HITS);
  hitMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  hitMesh.count = 0;
  hitMesh.frustumCulled = false;
  scene.add(hitMesh);

  // ---- 触发线 ----
  const triggerLine = new THREE.Mesh(
    box,
    new THREE.MeshBasicMaterial({ color: 0x6fe6ff, transparent: true, opacity: 0.9 }),
  );
  triggerLine.frustumCulled = false;
  scene.add(triggerLine);

  // ---- 键上的音名 ----
  const keyLabels = Array.from({ length: MAX_KEYS }, () => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, opacity: 0.85 }));
    s.visible = false;
    scene.add(s);
    return s;
  });

  // ---- 音符块 ----
  const barMesh = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial({}), MAX_BARS);
  barMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  barMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BARS * 3).fill(1), 3);
  barMesh.count = 0;
  barMesh.frustumCulled = false;
  scene.add(barMesh);

  // ---- 音符上的音名 ----
  const noteLabels = Array.from({ length: MAX_LABELS }, () => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false }));
    s.visible = false;
    scene.add(s);
    return s;
  });

  function setScore(laneData) {
    const notes = (laneData.notes ?? []).slice().sort((a, b) => a.time - b.time);
    state.notes = notes;
    state.cursor = 0;
    state.lastTime = -Infinity;

    const perMax = Array(nStrings).fill(0);
    let lo = 127;
    let hi = 0;
    for (const n of notes) {
      const f = legacyFingering(n);
      if (f.stringIndex >= 0 && f.stringIndex < nStrings && f.position > perMax[f.stringIndex]) {
        perMax[f.stringIndex] = f.position;
      }
      if (n.midi < lo) lo = n.midi;
      if (n.midi > hi) hi = n.midi;
    }
    state.perStringMax = perMax;

    // 只显示谱面实际用到的音域（最低音..最高音）；不再强制带出全部空弦或高弦前五品。
    if (notes.length) {
      const from = Math.max(0, Math.min(lo, 108));
      const to = Math.max(from, Math.min(hi, 108));
      keyboard = buildKeyboardRange(from, to);
    } else {
      keyboard = null; // 没有音就没有可显示的键
    }
    annotateKeys();
    fitCamera();
  }

  function setRect(next) {
    rect = next;
    fitCamera();
  }

  function layout() {
    const aspect = rect.w / Math.max(1, rect.h);
    const worldW = keyFrame().width;
    const halfW = (worldW * 1.02) / 2;
    const halfH = halfW / aspect;
    const visibleH = halfH * 2;
    const keyH = Math.min(visibleH * 0.3, worldW * 0.16);
    const legendH = Math.min(visibleH * 0.12, keyH * 0.42);
    // 底边留白跟随可见高度（旧版是固定 0.15，只在宽键盘下合适；单键时会把下落区挤没）。
    const bottomMargin = visibleH * 0.012;
    const baseY = legendH + keyH;
    // 窄音域时按实际剩余空间落下，不能用固定最小下落区把音符顶出视口。
    const fallHeight = Math.max(0.05, visibleH - bottomMargin - baseY);
    Object.assign(view, { worldW, halfW, halfH, visibleH, keyH, legendH, baseY, bottomMargin, fallHeight });
    return view;
  }

  /** 每根弦在 x 上的区间；相邻两段在中点切一刀 */
  function segments() {
    if (!keyboard) return [];
    const raw = [];
    for (let s = 0; s < nStrings; s++) {
      const seg = keyboard.keys.filter((k) => k.stringIndex === s);
      if (!seg.length) {
        raw.push(null);
        continue;
      }
      raw.push({
        x1: Math.min(...seg.map((k) => k.x - k.w / 2)),
        x2: Math.max(...seg.map((k) => k.x + k.w / 2)),
        keys: seg,
      });
    }

    const cuts = [];
    const cutKeys = [];
    for (let s = 0; s < nStrings - 1; s++) {
      const a = raw[s];
      const b = raw[s + 1];
      let mid;
      if (a && b) mid = (a.x2 + b.x1) / 2;
      else if (a) mid = a.x2;
      else if (b) mid = b.x1;
      else mid = 0;
      let best = null;
      let bestD = Infinity;
      for (const k of keyboard.keys) {
        if (!k.black) continue;
        const d = Math.abs(k.x - mid);
        if (d < bestD) {
          bestD = d;
          best = k;
        }
      }
      cuts[s] = best && bestD < 0.5 ? best.x : mid;
      cutKeys[s] = best && bestD < 0.5 ? { midi: best.midi, x: +best.x.toFixed(2), d: +bestD.toFixed(2) } : null;
    }
    state.cutKeys = cutKeys;
    state.cutMids = new Set(cutKeys.filter(Boolean).map((c) => c.midi));

    const pick = (arr, fn) => arr.reduce((best, k) => (!best || fn(k) > fn(best) ? k : best), null);
    return raw.map((seg, s) => {
      if (!seg) return null;
      let left = s === 0 ? seg.x1 : cuts[s - 1];
      let right = s === nStrings - 1 ? seg.x2 : cuts[s];
      if (right < left) [left, right] = [right, left];
      const whites = seg.keys.filter((k) => !k.black);
      const blacks = seg.keys.filter((k) => k.black);
      return {
        x1: left,
        x2: right,
        keys: seg.keys,
        lw: pick(whites, (k) => -(k.x - k.w / 2)),
        rw: pick(whites, (k) => k.x + k.w / 2),
        lb: pick(blacks, (k) => -(k.x - k.w / 2)),
        rb: pick(blacks, (k) => k.x + k.w / 2),
      };
    });
  }

  function fitCamera() {
    const v = layout();
    const frame = keyFrame();
    camera.left = -v.halfW;
    camera.right = v.halfW;
    camera.bottom = -v.halfH;
    camera.top = v.halfH;
    const bottom = -v.bottomMargin;
    const top = bottom + v.visibleH;
    const centerY = (bottom + top) / 2;
    const cx = frame.cx;
    camera.position.set(cx, centerY, 30);
    camera.lookAt(cx, centerY, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();

    triggerLine.position.set(cx, v.baseY, 0.05);
    triggerLine.scale.set(v.worldW + 0.4, 0.03, 0.01);

    const segs = segments();
    state.segs = segs;

    for (let s = 0; s < nStrings; s++) {
      const seg = segs[s];
      const block = legendBlocks[s];
      const label = legendLabels[s];
      if (!seg) {
        block.visible = false;
        label.visible = false;
        glowBands[s].visible = false;
        continue;
      }
      block.visible = true;
      block.position.set((seg.x1 + seg.x2) / 2, v.legendH / 2, 0.02);
      block.scale.set(Math.max(0.02, seg.x2 - seg.x1 - SEP_W), v.legendH - 0.06, 0.01);

      // 弦名用高对比白字 + 深色描边，六根弦（包括两根 E 弦）一眼能区分。
      label.material.map = labelTexture(strings[s].name, {
        size: 48,
        color: '#ffffff',
        weight: '800',
        outline: '#06101c',
      });
      label.material.needsUpdate = true;
      label.position.set((seg.x1 + seg.x2) / 2, v.legendH / 2, 0.08);
      const w = Math.min(seg.x2 - seg.x1 - 0.15, v.legendH * 0.62);
      label.scale.set(w * 1.6, v.legendH * 0.62, 1);
      label.visible = true;

      glowBands[s].visible = true;
      glowBands[s].position.set((seg.x1 + seg.x2) / 2, v.baseY / 2, 0.015);
      glowBands[s].scale.set(Math.max(0.02, seg.x2 - seg.x1 - SEP_W), v.baseY, 0.01);
    }

    // 分隔线只画在黑键下面的区域，避免在黑键那一排留缝。
    const kbBotY = v.legendH + v.keyH * 0.42;
    const lowerH = Math.max(0.02, kbBotY);
    for (let i = 0; i < separators.length; i++) {
      const sep = separators[i];
      const a = segs[i];
      const b = segs[i + 1];
      if (!a || !b) {
        sep.visible = false;
        continue;
      }
      sep.visible = true;
      sep.position.set((a.x2 + b.x1) / 2, lowerH / 2, 0.06);
      sep.scale.set(SEP_W, lowerH, 0.01);
    }

    // 键上的音名（白键）。
    let li = 0;
    if (keyboard) {
      for (const k of keyboard.keys) {
        if (k.black) continue;
        if (li >= keyLabels.length) break;
        const sprite = keyLabels[li++];
        sprite.material.map = labelTexture(pitchName(k.midi), {
          size: 36,
          color: '#07111d',
          outline: '#ffffff',
        });
        sprite.material.needsUpdate = true;
        sprite.position.set(k.x, v.legendH + v.keyH * 0.28, 0.07);
        sprite.scale.set(Math.min(k.w * 0.9, 0.95), 0.16, 1);
        sprite.visible = true;
      }
    }
    for (; li < keyLabels.length; li++) keyLabels[li].visible = false;
  }

  function update(scoreTime, fallDuration) {
    const v = view;
    const H = v.fallHeight;
    const speed = H / Math.max(0.35, fallDuration);
    const notes = state.notes;

    if (scoreTime < state.lastTime - 0.05) state.cursor = 0;
    while (
      state.cursor < notes.length &&
      notes[state.cursor].time + notes[state.cursor].dur <= scoreTime
    ) {
      state.cursor++;
    }
    const lo = Math.max(0, state.cursor - 10);
    state.lastTime = scoreTime;

    const active = Array(nStrings).fill(false);
    const hit = new Set();
    for (const n of notes) {
      if (n.time <= scoreTime && n.time + n.dur > scoreTime) {
        const si = legacyStringIndex(n);
        if (si >= 0 && si < nStrings) active[si] = true;
        hit.add(n.midi);
      } else if (n.time > scoreTime) break;
    }

    // ---- 键盘 ----
    let kc = 0;
    let hc = 0;
    if (keyboard) {
      for (const k of keyboard.keys) {
        if (kc >= MAX_KEYS) break;
        const isHit = hit.has(k.midi);
        const seg = state.segs?.[k.stringIndex];
        let kx = k.x;
        let kw = k.w;
        if (seg && !state.cutMids?.has(k.midi)) {
          const gap = KEY_GAP / 2;
          const left = !k.black && k === seg.lw ? seg.x1 + gap : Math.max(k.x - k.w / 2, seg.x1 + gap);
          const right = !k.black && k === seg.rw ? seg.x2 - gap : Math.min(k.x + k.w / 2, seg.x2 - gap);
          if (right - left < 0.004) continue;
          kw = right - left;
          kx = (left + right) / 2;
        }
        const depth = k.black ? v.keyH * 0.58 : v.keyH;
        dummy.position.set(kx, v.legendH + v.keyH - depth / 2, k.black ? 0.03 : 0.01);
        dummy.scale.set(kw, depth, 0.02);
        dummy.updateMatrix();
        keyMesh.setMatrixAt(kc, dummy.matrix);

        const span = Math.max(1, state.perStringMax[k.stringIndex] ?? 1);
        const t = Math.min(1, Math.max(0, k.position / span));
        baseColor(k.stringIndex, tmpColor);
        if (k.black) tmpColor.multiplyScalar(0.42);
        else tmpColor.lerp(WHITE, 0.45 * (1 - t));
        if (isHit) {
          if (k.black) tmpColor.lerp(WHITE, 0.16);
          else tmpColor.lerp(WHITE, 0.5);
        }
        keyMesh.setColorAt(kc, tmpColor);
        kc++;

        if (isHit && hc < MAX_HITS) {
          dummy.position.set(kx, v.baseY - 0.055, 0.085);
          dummy.scale.set(kw * 1.04, 0.13, 0.01);
          dummy.updateMatrix();
          hitBack.setMatrixAt(hc, dummy.matrix);

          dummy.position.set(kx, v.baseY - 0.055, 0.095);
          dummy.scale.set(kw * 0.88, 0.075, 0.01);
          dummy.updateMatrix();
          hitMesh.setMatrixAt(hc, dummy.matrix);
          hc++;
        }
      }
    }
    keyMesh.count = kc;
    hitMesh.count = hc;
    hitBack.count = hc;
    hitMesh.instanceMatrix.needsUpdate = true;
    hitBack.instanceMatrix.needsUpdate = true;
    keyMesh.instanceMatrix.needsUpdate = true;
    keyMesh.instanceColor.needsUpdate = true;

    // ---- 音符 ----
    let count = 0;
    let labelCount = 0;
    for (let i = lo; i < notes.length; i++) {
      const n = notes[i];
      const bottom = (n.time - scoreTime) * speed;
      if (bottom > H) break;
      const top = (n.time + n.dur - scoreTime) * speed;
      if (top <= 0) continue;

      const si = legacyStringIndex(n);
      const key = state.keyByMidi.get(n.midi);
      let x = key ? key.x : (keyboard ? keyboard.x0 : 0);
      let w = (key ? key.w : 1) * 0.9;
      const barSeg = state.segs?.[si];
      if (barSeg) {
        const halfBar = KEY_GAP / 2;
        const bLeft = Math.max(x - w / 2, barSeg.x1 + halfBar);
        const bRight = Math.min(x + w / 2, barSeg.x2 - halfBar);
        if (bRight - bLeft < 0.004) continue;
        w = bRight - bLeft;
        x = (bLeft + bRight) / 2;
      }
      const b = Math.max(bottom, 0);
      let h = Math.min(top - b, H * 0.95);
      h -= gapForSpan(h, v, rect);
      if (h < 0.02 || count >= MAX_BARS) continue;

      dummy.position.set(x, v.baseY + b + h / 2, 0.05);
      dummy.scale.set(w, h, 0.01);
      dummy.updateMatrix();
      barMesh.setMatrixAt(count, dummy.matrix);
      baseColor(si, tmpColor);
      if (n.below || n.tooHigh) tmpColor.lerp(DIM, 0.5);
      barMesh.setColorAt(count, tmpColor);
      count++;

      if (labelCount < MAX_LABELS) {
        const sprite = noteLabels[labelCount++];
        sprite.material.map = labelTexture(pitchName(n.midi), {
          size: 52,
          color: '#ffffff',
          weight: '800',
          outline: '#07111d',
        });
        sprite.material.needsUpdate = true;
        sprite.position.set(x, v.baseY + b + Math.min(h / 2, 0.14), 0.09);
        sprite.scale.set(Math.min(w * 1.15, 1.05), 0.19, 1);
        sprite.visible = true;
      }
    }
    barMesh.count = count;
    barMesh.instanceMatrix.needsUpdate = true;
    barMesh.instanceColor.needsUpdate = true;
    for (let i = labelCount; i < noteLabels.length; i++) noteLabels[i].visible = false;

    // ---- 演奏中整段发光 ----
    for (let s = 0; s < nStrings; s++) {
      if (!glowBands[s].visible) continue;
      glowBands[s].material.opacity = active[s] ? 0.22 : 0;
    }
  }

  fitCamera();

  return {
    kind: 'guitar',
    family: model,
    name: laneName,
    setScore,
    setRect,
    update,
    getScene: () => scene,
    getCamera: () => camera,
    getView: () => ({ ...view, ...rect }),
    debug: () => {
      const frame = keyFrame();
      return {
        bars: barMesh.count,
        keys: keyMesh.count,
        labels: noteLabels.filter((x) => x.visible).length,
        hits: hitMesh.count,
        notes: state.notes.length,
        strings: nStrings,
        low: keyboard?.low ?? null,
        high: keyboard?.high ?? null,
        width: keyboard ? +keyboard.width.toFixed(2) : null,
        frameWidth: +view.worldW.toFixed(2),
        frameExtent: +frame.extent.toFixed(2),
        fallHeight: +view.fallHeight.toFixed(3),
        perStringMax: state.perStringMax,
        stringNames: strings.map((s) => s.name),
        frets: model.frets ?? null,
        keyH: +view.keyH.toFixed(2),
        baseY: +view.baseY.toFixed(2),
        cuts: (state.segs ?? []).map((s) => (s ? +s.x2.toFixed(2) : null)),
        cutKeys: state.cutKeys ?? null,
      };
    },
    dispose() {
      scene.traverse((obj) => {
        obj.geometry?.dispose?.();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose?.());
        else obj.material?.dispose?.();
      });
    },
  };
}
