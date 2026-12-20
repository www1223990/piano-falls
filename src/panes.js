// 窗格外壳（像桌面窗口）：标题栏拖动移动、右下角拖动缩放、× 关闭、z 序。
// 真正的内容是 WebGL 画在画布上，这里只放 DOM 外框和交互。
//
// 布局预设（分栏 / 并排 / 网格）在 stage 里算矩形，这里只负责把 DOM 跟上去。

const MIN_W = 260;
const MIN_H = 110;

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const kindLabel = (kind) =>
  ({
    strings: '指板',
    guitar: '吉他',
    piano: '键盘',
    'guitar-roll': '音高',
    'guitar-timeline': '六弦',
    'guitar-fretboard': '指板',
  })[kind] ?? '键盘';

export function createPanes(container, { stage, onChange }) {
  const root = document.createElement('div');
  root.id = 'panes';
  container.appendChild(root);

  const list = document.createElement('div');
  list.id = 'paneList';
  list.hidden = true;
  document.body.appendChild(list);

  const els = new Map(); // index -> { el, head, resize }
  const splitX = document.createElement('div');
  splitX.className = 'guitar-split guitar-split-x';
  splitX.title = '拖动调整左右宽度';
  splitX.hidden = true;
  root.appendChild(splitX);
  const splitY = document.createElement('div');
  splitY.className = 'guitar-split guitar-split-y';
  splitY.title = '拖动调整右上/右下高度';
  splitY.hidden = true;
  root.appendChild(splitY);

  const notify = () => onChange?.();

  function build() {
    const panes = stage.getPanes();
    // 清掉已不存在的
    for (const [index, entry] of [...els]) {
      if (!panes.some((p) => p.index === index)) {
        entry.el.remove();
        els.delete(index);
      }
    }
    for (const p of panes) {
      if (els.has(p.index)) continue;
      const el = document.createElement('div');
      el.className = 'pane';

      const head = document.createElement('div');
      head.className = 'pane-head';
      const actions = p.actions ?? [];
      const actionsHtml = actions
        .map(
          (a) =>
            `<button type="button" class="pane-action" data-action="${esc(a.id)}" title="${esc(a.title || '')}">${esc(a.label)}</button>`,
        )
        .join('');
      const noticeHtml = p.notice
        ? `<span class="pane-notice" title="本谱没有完整的谱面弦位/品位，显示位置为自动推算">${esc(p.notice)}</span>`
        : '';
      head.innerHTML =
        `<span class="pane-name">${esc(p.name)}</span>` +
        `<span class="pane-kind">${kindLabel(p.kind)}</span>` +
        noticeHtml +
        `<span class="pane-tools">${actionsHtml}<span class="pane-close" title="关闭这个窗格">×</span></span>`;
      if (p.locked) head.style.cursor = 'default';

      const resize = document.createElement('div');
      resize.className = 'pane-resize';
      resize.title = '拖动改变大小';
      resize.hidden = !!p.locked;

      let legend = null;
      if (p.legend?.length) {
        legend = document.createElement('div');
        legend.className = 'pane-string-legend';
        legend.innerHTML = p.legend
          .map((x) => `<span><i style="background:${esc(x.color)}"></i>${esc(x.label)}</span>`)
          .join('');
      }
      // 左右手图例属于钢琴窗格本身：并排/拖动/缩放时跟着钢琴走，不会压在吉他窗格上。
      if (p.kind === 'piano') {
        const handLegend = document.createElement('div');
        handLegend.className = 'pane-hand-legend';
        handLegend.title = '颜色说明：左手橙色，右手蓝色';
        handLegend.innerHTML =
          '<span><i class="lh"></i>左手</span><span><i class="rh"></i>右手</span>';
        // 放在标题栏右侧的空白区域（关闭按钮左边），不占用也不遮挡下方的音符轨道。
        head.querySelector('.pane-tools')?.prepend(handLegend);
      }
      el.append(head);
      if (legend) el.appendChild(legend);
      el.append(resize);
      root.appendChild(el);

      els.set(p.index, { el, head, resize });
      bindDrag(p.index, head);
      bindResize(p.index, resize);
      head.querySelector('.pane-close').addEventListener('click', (ev) => {
        ev.stopPropagation();
        stage.showLane(p.index, false);
        refresh();
        notify();
      });
      for (const btn of head.querySelectorAll('.pane-action')) {
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const changed = stage.runPaneAction(p.index, btn.dataset.action);
          if (changed) refresh();
          notify();
        });
      }
    }
    position();
    buildList();
  }

  function position() {
    const panes = stage.getPanes();
    let minZ = Infinity;
    for (const p of panes) if (!p.hidden) minZ = Math.min(minZ, p.z);
    for (const p of panes) {
      const entry = els.get(p.index);
      if (!entry) continue;
      if (p.hidden || !p.rect) {
        entry.el.style.display = 'none';
        continue;
      }
      entry.el.style.display = 'block';
      entry.el.style.left = `${p.rect.x}px`;
      entry.el.style.top = `${p.rect.y}px`;
      entry.el.style.width = `${p.rect.w}px`;
      entry.el.style.height = `${p.rect.h}px`;
      // DOM 的 z 跟着舞台的 z，重叠时才和 WebGL 绘制顺序一致
      entry.el.style.zIndex = String(10 + (p.z - (Number.isFinite(minZ) ? minZ : 0)));
    }
    positionSplitters();
  }

  function positionSplitters() {
    const panes = stage.getPanes();
    const three = panes.some((p) => p.layout === 'guitar-3');
    if (!three) {
      splitX.hidden = true;
      splitY.hidden = true;
      return;
    }
    const left = panes.find((p) => p.role === 'left' && !p.hidden);
    const top = panes.find((p) => p.role === 'timeline' && !p.hidden);
    const bottom = panes.find((p) => p.role === 'fretboard' && !p.hidden);
    const rights = [top, bottom].filter(Boolean);
    if (left?.rect && rights.length) {
      const x = left.rect.x + left.rect.w;
      const y0 = Math.min(...rights.map((p) => p.rect.y));
      const y1 = Math.max(...rights.map((p) => p.rect.y + p.rect.h));
      splitX.hidden = false;
      splitX.style.left = `${x - 4}px`;
      splitX.style.top = `${y0}px`;
      splitX.style.height = `${Math.max(20, y1 - y0)}px`;
    } else {
      splitX.hidden = true;
    }
    if (top?.rect && bottom?.rect) {
      const y = top.rect.y + top.rect.h;
      splitY.hidden = false;
      splitY.style.left = `${top.rect.x}px`;
      splitY.style.top = `${y - 4}px`;
      splitY.style.width = `${Math.max(20, top.rect.w)}px`;
    } else {
      splitY.hidden = true;
    }
  }

  function paneOf(index) {
    return stage.getPanes().find((p) => p.index === index);
  }

  function bindDrag(index, head) {
    head.addEventListener('pointerdown', (ev) => {
      const pane = paneOf(index);
      if (!pane || !pane.rect || pane.locked) return;
      if (ev.target.closest?.('.pane-action, .pane-close, .pane-tools')) return;
      ev.preventDefault();
      stage.bringToFront(index);
      position();
      const sx = ev.clientX;
      const sy = ev.clientY;
      const start = { ...pane.rect };
      try {
        head.setPointerCapture?.(ev.pointerId);
      } catch {
        /* ignore */
      }
      const move = (e) => {
        stage.setPaneRect(index, {
          x: start.x + (e.clientX - sx),
          y: start.y + (e.clientY - sy),
          w: start.w,
          h: start.h,
        });
        position();
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }

  function bindResize(index, handle) {
    handle.addEventListener('pointerdown', (ev) => {
      const pane = paneOf(index);
      if (!pane || !pane.rect || pane.locked) return;
      ev.preventDefault();
      ev.stopPropagation();
      stage.bringToFront(index);
      const sx = ev.clientX;
      const sy = ev.clientY;
      const start = { ...pane.rect };
      try {
        handle.setPointerCapture?.(ev.pointerId);
      } catch {
        /* ignore */
      }
      const move = (e) => {
        stage.setPaneRect(index, {
          x: start.x,
          y: start.y,
          w: Math.max(MIN_W, start.w + (e.clientX - sx)),
          h: Math.max(MIN_H, start.h + (e.clientY - sy)),
        });
        position();
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }

  function bindSplitter(handle, axis) {
    handle.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const area = stage.getArea();
      if (!area) return;
      try {
        handle.setPointerCapture?.(ev.pointerId);
      } catch {
        /* ignore */
      }
      handle.classList.add('dragging');
      const move = (e) => {
        const frac = axis === 'x' ? (e.clientX - area.x) / Math.max(1, area.w) : (e.clientY - area.y) / Math.max(1, area.h);
        stage.setGuitarSplit(axis, frac);
        position();
      };
      const up = () => {
        handle.classList.remove('dragging');
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        notify();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }

  function buildList() {
    const panes = stage.getPanes();
    list.innerHTML =
      '<h3>窗格</h3>' +
      panes
        .map(
          (p) =>
            `<label class="pane-item"><input type="checkbox" data-index="${p.index}" ${p.hidden ? '' : 'checked'}/>` +
            `<span>${esc(p.name)}</span><span class="pane-item-kind">${kindLabel(p.kind)}</span></label>`,
        )
        .join('') +
      '<button id="resetLayout" class="pane-reset">重置布局</button>';

    list.querySelector('#resetLayout')?.addEventListener('click', () => {
      stage.resetLayout();
      refresh();
    });
    for (const cb of list.querySelectorAll('input[type=checkbox]')) {
      cb.addEventListener('change', (e) => {
        stage.showLane(Number(e.target.dataset.index), e.target.checked);
        refresh();
        notify();
      });
    }
  }

  function setLayout(kind) {
    stage.setLayout(kind);
    position();
    buildList();
    notify();
  }

  function refresh() {
    // 换谱子后窗格的名字/数量都可能变，DOM 不能按 index 复用，整批重建
    for (const [, entry] of els) entry.el.remove();
    els.clear();
    build();
  }

  function relayout() {
    position();
  }

  function toggleList(force) {
    const next = force ?? list.hidden;
    list.hidden = !next;
    if (next) buildList();
  }

  build();
  bindSplitter(splitX, 'x');
  bindSplitter(splitY, 'y');
  return { refresh, relayout, setLayout, toggleList, position };
}
