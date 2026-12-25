// 吉他“六弦时间轴”：本质仍是自上而下的瀑布，只是横轴固定为六根弦。
// 每个音符块只读同一个 lane.notes 里的最终 stringIndex/position；缺字段时才做兜底，
// 不在显示层重新分配一套指法。块内数字是品位，纵向长度是时值。

import * as THREE from 'three';
import { assignString, GUITAR_FAMILY } from './instruments.js';
import { colorForString } from './guitar-palette.js';
import { gapForSpan } from './note-gap.js';

const MAX_BARS = 240;
const MAX_LABELS = 80;
const hasDOM = typeof document !== 'undefined' && typeof document.createElement === 'function';
const texCache = new Map();

function labelTexture(text, { size = 50, color = '#ffffff', weight = '800', outline = '#07111d' } = {}) {
  const key = `${text}|${size}|${color}|${weight}|${outline}`;
  if (texCache.has(key)) return texCache.get(key);
  if (!hasDOM) return null;
  const w = 128;
  const h = 64;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  g.clearRect(0, 0, w, h);
  g.font = `${weight} ${size}px ui-sans-serif, system-ui, sans-serif`;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.lineWidth = Math.max(3, size * 0.1);
  if (outline) {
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

export function createGuitarTimelineLane({ family, laneName } = {}) {
  const model = family && Array.isArray(family.strings) && family.strings.length ? family : GUITAR_FAMILY;
  const strings = model.strings;
  const nStrings = Math.max(1, strings.length);
  const colors = strings.map((_, i) => new THREE.Color(colorForString(i)));

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-4, 4, 3, -3, 0.1, 100);
  let rect = { x: 0, y: 0, w: 800, h: 300 };
  const view = {
    worldW: nStrings + 0.5,
    halfW: (nStrings + 0.5) / 2,
    halfH: 2,
    visibleH: 4,
    headerH: 0.4,
    triggerY: -1.5,
    topY: 1.6,
    fallHeight: 3,
    labelY: 1.8,
  };
  const state = {
    notes: [],
    cursor: 0,
    lastTime: -Infinity,
    active: Array(nStrings).fill(false),
    visibleLabelValues: [],
    visibleColumns: [],
  };

  const box = new THREE.BoxGeometry(1, 1, 1);
  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();

  function centerX(si) {
    return (si - (nStrings - 1) / 2);
  }

  function positionOf(n) {
    if (
      Number.isInteger(n.stringIndex) &&
      n.stringIndex >= 0 &&
      n.stringIndex < nStrings &&
      Number.isInteger(n.position)
    ) {
      return { si: n.stringIndex, pos: n.position };
    }
    const a = assignString(model, n.midi);
    return { si: Math.max(0, Math.min(nStrings - 1, a.stringIndex)), pos: a.position };
  }

  // 六根弦的固定底色列
  const columns = colors.map((color, i) => {
    const m = new THREE.Mesh(
      box,
      new THREE.MeshBasicMaterial({
        color: color.clone ? color.clone().multiplyScalar(0.22) : new THREE.Color(colorForString(i)).multiplyScalar(0.22),
        transparent: true,
        opacity: 0.1,
        depthWrite: false,
      }),
    );
    scene.add(m);
    return m;
  });

  const headerBackdrop = new THREE.Mesh(
    box,
    new THREE.MeshBasicMaterial({ color: 0x0a101a, transparent: true, opacity: 0.94, depthWrite: false }),
  );
  scene.add(headerBackdrop);

  const triggerLine = new THREE.Mesh(
    box,
    new THREE.MeshBasicMaterial({ color: 0x6fe6ff, transparent: true, opacity: 0.9 }),
  );
  scene.add(triggerLine);

  // 六根弦列之间的纵向分隔线：像钢琴网格一样把不同弦明确切开。
  const separators = Array.from({ length: Math.max(0, nStrings - 1) }, () => {
    const m = new THREE.Mesh(box, new THREE.MeshBasicMaterial({ color: 0x6fa8dc }));
    scene.add(m);
    return m;
  });

  const columnLabels = strings.map(() => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false }));
    s.visible = false;
    scene.add(s);
    return s;
  });

  const barMesh = new THREE.InstancedMesh(box, new THREE.MeshBasicMaterial({}), MAX_BARS);
  barMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  barMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_BARS * 3).fill(1), 3);
  barMesh.count = 0;
  barMesh.frustumCulled = false;
  scene.add(barMesh);

  const noteLabels = Array.from({ length: MAX_LABELS }, () => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false }));
    s.visible = false;
    scene.add(s);
    return s;
  });

  for (const m of [barMesh, triggerLine, headerBackdrop, ...columns, ...separators]) m.frustumCulled = false;

  function fitCamera() {
    const aspect = rect.w / Math.max(1, rect.h);
    const halfW = view.worldW / 2;
    const halfH = halfW / Math.max(0.2, aspect);
    const visibleH = halfH * 2;
    const headerH = Math.max(0.28, Math.min(0.62, visibleH * 0.115));
    const bottomPad = Math.max(0.22, Math.min(0.48, visibleH * 0.085));
    const triggerY = -halfH + bottomPad;
    const topY = halfH - headerH;
    const fallHeight = Math.max(0.8, topY - triggerY);
    Object.assign(view, {
      halfW,
      halfH,
      visibleH,
      headerH,
      triggerY,
      topY,
      fallHeight,
      labelY: halfH - headerH / 2,
    });
    camera.left = -halfW;
    camera.right = halfW;
    camera.top = halfH;
    camera.bottom = -halfH;
    camera.position.set(0, 0, 30);
    camera.updateProjectionMatrix();

    const colH = Math.max(0.3, topY - triggerY);
    const cy = (triggerY + topY) / 2;
    columns.forEach((m, i) => {
      m.position.set(centerX(i), cy, 0.01);
      m.scale.set(0.92, colH, 0.01);
    });
    headerBackdrop.position.set(0, halfH - headerH / 2, 0.07);
    headerBackdrop.scale.set(view.worldW, headerH, 0.01);
    triggerLine.position.set(0, triggerY, 0.065);
    triggerLine.scale.set(view.worldW * 0.97, 0.045, 0.01);
    separators.forEach((m, i) => {
      m.position.set((centerX(i) + centerX(i + 1)) / 2, cy, 0.028);
      m.scale.set(0.04, colH, 0.01);
    });

    for (let i = 0; i < columnLabels.length; i++) {
      const s = columnLabels[i];
      const name = strings[i]?.name ?? '';
      const label = `${nStrings - i}弦${name ? ` ${name}` : ''}`;
      s.material.map = labelTexture(label, { size: 32, weight: '700', color: '#cfe2ff', outline: '#07111d' });
      s.material.needsUpdate = true;
      s.position.set(centerX(i), view.labelY, 0.095);
      s.scale.set(0.9, 0.22, 1);
      s.visible = true;
    }
  }

  function setScore(laneData) {
    state.notes = laneData?.notes ?? [];
    state.cursor = 0;
    state.lastTime = -Infinity;
    state.active.fill(false);
    state.visibleLabelValues.length = 0;
    state.visibleColumns.length = 0;
    fitCamera();
  }

  function setRect(next) {
    rect = next;
    fitCamera();
  }

  function update(scoreTime, fallDuration) {
    const v = view;
    const H = v.fallHeight;
    const speed = H / Math.max(0.35, fallDuration);
    const notes = state.notes;

    if (scoreTime < state.lastTime - 0.05) state.cursor = 0;
    while (state.cursor < notes.length && notes[state.cursor].time + notes[state.cursor].dur <= scoreTime) {
      state.cursor++;
    }
    const lo = Math.max(0, state.cursor - 8);
    state.lastTime = scoreTime;

    state.active.fill(false);
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      if (n.time > scoreTime) break;
      if (n.time + n.dur > scoreTime) {
        const { si } = positionOf(n);
        if (si >= 0 && si < nStrings) state.active[si] = true;
      }
    }

    state.visibleLabelValues.length = 0;
    state.visibleColumns.length = 0;
    let count = 0;
    let labelCount = 0;
    for (let i = lo; i < notes.length; i++) {
      const n = notes[i];
      const bottom = (n.time - scoreTime) * speed;
      if (bottom > H) break;
      const top = (n.time + n.dur - scoreTime) * speed;
      if (top <= 0) continue;

      const { si, pos } = positionOf(n);
      if (si < 0 || si >= nStrings) continue;
      const b = Math.max(bottom, 0);
      let h = Math.min(top - b, H * 0.95);
      if (h <= 0) continue;
      h -= gapForSpan(h, v, rect);
      if (h < 0.02 || count >= MAX_BARS) continue;

      const x = centerX(si);
      dummy.position.set(x, v.triggerY + b + h / 2, 0.04);
      dummy.scale.set(0.72, h, 0.01);
      dummy.updateMatrix();
      barMesh.setMatrixAt(count, dummy.matrix);
      tmpColor.copy(colors[si] ?? colors[0]);
      tmpColor.multiplyScalar(0.82 + 0.18 * Math.min(1, n.vel ?? 0.8));
      barMesh.setColorAt(count, tmpColor);
      count++;

      if (labelCount < MAX_LABELS) {
        const sprite = noteLabels[labelCount++];
        const text = String(pos);
        sprite.material.map = labelTexture(text, { size: 50, weight: '800', color: '#ffffff', outline: '#07111d' });
        sprite.material.needsUpdate = true;
        sprite.position.set(x, v.triggerY + b + Math.min(h * 0.5, 0.2), 0.09);
        sprite.scale.set(0.56, 0.2, 1);
        sprite.visible = true;
        state.visibleLabelValues.push(pos);
        state.visibleColumns.push(si);
      }
    }
    barMesh.count = count;
    barMesh.instanceMatrix.needsUpdate = true;
    barMesh.instanceColor.needsUpdate = true;
    for (let i = labelCount; i < noteLabels.length; i++) noteLabels[i].visible = false;

    for (let s = 0; s < nStrings; s++) {
      columns[s].material.opacity = state.active[s] ? 0.24 : 0.1;
    }
  }

  fitCamera();

  return {
    kind: 'guitar-timeline',
    family: model,
    name: laneName,
    setScore,
    setRect,
    update,
    getScene: () => scene,
    getCamera: () => camera,
    getView: () => ({ ...view, ...rect }),
    debug: () => ({
      bars: barMesh.count,
      labels: noteLabels.filter((x) => x.visible).length,
      labelValues: state.visibleLabelValues.slice(),
      labelColumns: state.visibleColumns.slice(),
      notes: state.notes.length,
      strings: nStrings,
      columns: columns.length,
      separators: separators.length,
      active: state.active.slice(),
      fallHeight: +view.fallHeight.toFixed(3),
      headerH: +view.headerH.toFixed(3),
      triggerY: +view.triggerY.toFixed(3),
    }),
    dispose() {
      scene.traverse((obj) => {
        obj.geometry?.dispose?.();
        if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose?.());
        else obj.material?.dispose?.();
      });
    },
  };
}
