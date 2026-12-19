// 真实指板小窗格：只显示从琴枕（0 品）到本谱实际用到的最高品位。
// 品格按十二平均律的真实间距画（越靠琴身越密），不是等距格子。
// 圆点消费三视图共享的最终音符位置；同一时刻的多个音会亮多个点。

import * as THREE from 'three';
import { assignString, GUITAR_FAMILY } from './instruments.js';
import { colorForString } from './guitar-palette.js';

const MAX_FRET_LINES = 36;
const MAX_DOTS = 24;
const MAX_INLAYS = 24;
const hasDOM = typeof document !== 'undefined' && typeof document.createElement === 'function';
let dotTexture = null;

function circleTexture() {
  if (!hasDOM) return null;
  if (dotTexture) return dotTexture;
  const size = 64;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const g = c.getContext('2d');
  g.clearRect(0, 0, size, size);
  const grad = g.createRadialGradient(size * 0.42, size * 0.36, 1, size / 2, size / 2, size * 0.46);
  grad.addColorStop(0, 'rgba(255,255,255,0.98)');
  grad.addColorStop(0.72, 'rgba(255,255,255,1)');
  grad.addColorStop(0.86, 'rgba(255,255,255,0.95)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.beginPath();
  g.arc(size / 2, size / 2, size * 0.46, 0, Math.PI * 2);
  g.fill();
  dotTexture = new THREE.CanvasTexture(c);
  dotTexture.needsUpdate = true;
  return dotTexture;
}

export function createGuitarFretboardLane({ family, laneName } = {}) {
  const model = family && Array.isArray(family.strings) && family.strings.length ? family : GUITAR_FAMILY;
  const strings = model.strings;
  const nStrings = Math.max(1, strings.length);
  const dotColors = strings.map((_, i) => new THREE.Color(colorForString(i)));
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-6, 6, 2, -2, 0.1, 100);
  let rect = { x: 0, y: 0, w: 560, h: 150 };
  const box = new THREE.BoxGeometry(1, 1, 1);

  const state = {
    notes: [],
    maxFret: 1,
    fretXs: [],
    neckW: 1,
    nutX: 0,
    boardH: 1,
    nutY: 0,
    openX: 0,
    dotCount: 0,
    hits: [],
    openActive: Array(nStrings).fill(false),
    openHighlightCount: 0,
  };

  const board = new THREE.Mesh(
    box,
    new THREE.MeshBasicMaterial({ color: 0x36271b, transparent: true, opacity: 0.98 }),
  );
  scene.add(board);

  // 真实琴弦：低音弦更粗，从上到下低→高（低音 E 在下，高音 E 在上）。
  const stringMeshes = strings.map((_, i) => {
    const m = new THREE.Mesh(
      box,
      new THREE.MeshBasicMaterial({
        color: 0xd9e3ef,
        transparent: true,
        opacity: nStrings > 1 ? 0.7 + 0.22 * ((nStrings - 1 - i) / (nStrings - 1)) : 0.84,
      }),
    );
    scene.add(m);
    return m;
  });

  const nut = new THREE.Mesh(
    box,
    new THREE.MeshBasicMaterial({ color: 0xe8eef6, transparent: true, opacity: 0.95 }),
  );
  scene.add(nut);

  // 空弦演奏时整根弦高亮（空弦圆点仍保留在琴枕处，但不再只靠一个小点）。
  const stringHighlights = strings.map(() => {
    const m = new THREE.Mesh(
      box,
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, depthWrite: false }),
    );
    m.visible = false;
    scene.add(m);
    return m;
  });

  const frets = Array.from({ length: MAX_FRET_LINES }, () => {
    const m = new THREE.Mesh(
      box,
      new THREE.MeshBasicMaterial({ color: 0x9daebe, transparent: true, opacity: 0.7 }),
    );
    m.visible = false;
    scene.add(m);
    return m;
  });

  const inlays = Array.from({ length: MAX_INLAYS }, () => {
    const s = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: circleTexture(), transparent: true, opacity: 0.6, color: 0x8d98a6 }),
    );
    s.visible = false;
    scene.add(s);
    return s;
  });

  // 演奏中的按弦圆点池
  const dots = Array.from({ length: MAX_DOTS }, () => {
    const s = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: circleTexture(), transparent: true, depthWrite: false, color: 0xffffff }),
    );
    s.visible = false;
    scene.add(s);
    return s;
  });

  function stringY(i) {
    if (nStrings <= 1) return 0;
    const span = state.boardH * 0.74;
    return -span / 2 + (i / (nStrings - 1)) * span;
  }

  /** 第 fret 品品丝的位置（真实十二平均律间距，归一化到最高显示品） */
  function fretX(fret) {
    if (state.maxFret <= 0) return state.openX;
    const denom = 1 - Math.pow(2, -state.maxFret / 12);
    if (denom <= 0) return state.openX;
    return state.openX + state.neckW * ((1 - Math.pow(2, -fret / 12)) / denom);
  }

  function notePosition(n) {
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

  function computeMaxFret() {
    let maxUsed = 0;
    for (const n of state.notes) {
      const pos = Number.isInteger(n.position) ? n.position : notePosition(n).pos;
      if (pos > maxUsed) maxUsed = pos;
    }
    const cap = Math.max(1, Math.min(MAX_FRET_LINES, Math.round(Number(model.frets) || 24)));
    // 只显示 0..本谱最高使用品；至少留 1 品，让只有空弦的谱也有可辨认的指板。
    state.maxFret = Math.max(1, Math.min(cap, maxUsed));
  }

  function applyLayout() {
    const aspect = rect.w / Math.max(1, rect.h);
    const halfW = Math.max(6.4, 1.35 * aspect);
    const halfH = halfW / Math.max(0.2, aspect);
    camera.left = -halfW;
    camera.right = halfW;
    camera.top = halfH;
    camera.bottom = -halfH;
    camera.position.set(0, 0, 30);
    camera.updateProjectionMatrix();

    state.neckW = Math.min(12.0, halfW * 1.86);
    state.nutX = -state.neckW / 2;
    state.openX = state.nutX;
    state.boardH = Math.min(2.15, halfH * 1.42);

    board.position.set(0, 0, 0);
    board.scale.set(state.neckW, state.boardH, 0.02);

    nut.position.set(state.nutX, 0, 0.045);
    nut.scale.set(0.085, state.boardH + 0.13, 0.01);

    for (let i = 0; i < stringMeshes.length; i++) {
      const m = stringMeshes[i];
      const t = nStrings > 1 ? i / (nStrings - 1) : 0;
      const thickness = 0.032 - 0.018 * t;
      m.position.set(0, stringY(i), 0.035);
      m.scale.set(state.neckW, thickness, 0.01);
    }
    for (let i = 0; i < stringHighlights.length; i++) {
      const m = stringHighlights[i];
      m.position.set(0, stringY(i), 0.055);
      m.scale.set(state.neckW, 0.1, 0.01);
    }

    state.fretXs = [state.openX];
    for (let f = 1; f <= state.maxFret; f++) {
      const x = fretX(f);
      state.fretXs.push(x);
      frets[f - 1].visible = true;
      frets[f - 1].position.set(x, 0, 0.028);
      frets[f - 1].scale.set(0.019, state.boardH, 0.01);
    }
    for (let i = state.maxFret; i < frets.length; i++) frets[i].visible = false;

    // 品位记号：3/5/7/9/12(双)/15/17/19/21/24(双)...
    const markerFrets = new Set([3, 5, 7, 9, 12, 15, 17, 19, 21, 24, 27, 30, 33, 36]);
    let inlayCount = 0;
    for (let f = 3; f <= state.maxFret; f++) {
      if (!markerFrets.has(f)) continue;
      const x = (fretX(f - 1) + fretX(f)) / 2;
      const double = f % 12 === 0;
      const ys = double ? [-state.boardH * 0.18, state.boardH * 0.18] : [0];
      for (const y of ys) {
        if (inlayCount >= MAX_INLAYS) break;
        const s = inlays[inlayCount++];
        s.position.set(x, y, 0.021);
        s.scale.set(0.12, 0.12, 1);
        s.visible = true;
      }
    }
    for (let i = inlayCount; i < inlays.length; i++) inlays[i].visible = false;
  }

  function setScore(laneData) {
    state.notes = laneData?.notes ?? [];
    computeMaxFret();
    state.hits.length = 0;
    state.openActive.fill(false);
    state.openHighlightCount = 0;
    for (const m of stringHighlights) m.visible = false;
    dotCountHide();
    applyLayout();
  }

  function dotCountHide() {
    for (const s of dots) s.visible = false;
    state.dotCount = 0;
  }

  function setRect(next) {
    rect = next;
    applyLayout();
  }

  function update(scoreTime) {
    let count = 0;
    state.hits.length = 0;
    state.openActive.fill(false);
    for (let i = 0; i < state.notes.length; i++) {
      const n = state.notes[i];
      if (n.time > scoreTime) break;
      if (n.time + n.dur <= scoreTime) continue;
      const { si, pos } = notePosition(n);
      if (si < 0 || si >= nStrings || pos < 0 || pos > state.maxFret) continue;
      const isOpen = pos === 0;
      if (isOpen) state.openActive[si] = true;
      state.hits.push({ stringIndex: si, position: pos });
      if (count < MAX_DOTS) {
        const x = isOpen ? state.openX : (fretX(pos - 1) + fretX(pos)) / 2;
        const s = dots[count++];
        s.position.set(x, stringY(si), 0.085);
        s.scale.set(isOpen ? 0.29 : 0.24, isOpen ? 0.29 : 0.24, 1);
        s.material.color = dotColors[si] ?? dotColors[0];
        s.material.map = circleTexture();
        s.material.needsUpdate = true;
        s.visible = true;
      }
    }
    for (let i = count; i < dots.length; i++) dots[i].visible = false;
    state.dotCount = count;
    let openHighlights = 0;
    for (let i = 0; i < stringHighlights.length; i++) {
      const m = stringHighlights[i];
      m.visible = state.openActive[i];
      if (m.visible) {
        m.material.color = dotColors[i] ?? dotColors[0];
        openHighlights++;
      }
    }
    state.openHighlightCount = openHighlights;
  }

  applyLayout();

  return {
    kind: 'guitar-fretboard',
    family: model,
    name: laneName,
    setScore,
    setRect,
    update,
    getScene: () => scene,
    getCamera: () => camera,
    getView: () => ({ ...rect, maxFret: state.maxFret }),
    debug: () => ({
      frets: state.maxFret,
      strings: nStrings,
      dots: state.dotCount,
      hits: state.hits.map((h) => ({ ...h })),
      openActive: state.openActive.slice(),
      openHighlights: state.openHighlightCount,
      notes: state.notes.length,
      fretXs: state.fretXs.slice(),
      neckWidth: +state.neckW.toFixed(3),
      boardHeight: +state.boardH.toFixed(3),
      nutX: +state.nutX.toFixed(3),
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
