// 基于 <audio> 元素的播放器：变速时**由浏览器做时域伸缩、保持音高**
// （HTMLMediaElement.preservesPitch，YouTube 那种变速不变调）。
//
// 为什么不用 AudioBufferSourceNode：它只有 playbackRate（变速同时变调），
// 要做不变调就得自己写 phase vocoder / 引 soundtouch 之类，属于重复造轮子。
//
// 多轨同步（重要，踩过坑）：
//   换分轨那一刻两条 <audio> 的起播时刻可能差 60~80ms（解码/调度抖动）。
//   踩过的三个坑：
//     1. 每秒检查、跑偏就 `el.currentTime = master` —— **对正在播放的 <audio> 写 currentTime
//        会让它停顿 56~68ms**（等于偏差量），于是"修好"的下一秒偏差又回来 → 每秒卡一下；
//     2. 改用 WebAudio DelayNode 微调 —— delay 变化本身就是一次滑音（0.03~0.07s 的变化
//        能被听成"滋～"），跳转/暂停恢复后会被反复触发 → 用户听到的"激光声"；
//     3. 于是现在只保留一种手段：**一次性硬对齐**（暂停全部 → 统一 currentTime → 继续播），
//        几十毫秒断续，没有滑音。偏差小于 40ms 就不管。
//   静音仍然是 `el.volume`，不经过 WebAudio。
//
// 接口和 AudioPlayer / StemPlayer 保持一致，main.js 可以无缝替换。

const ALIGN_MIN = 0.04; // 差 40ms 以内不管（听不出先后，也犯不上打断播放）
// 偏差再大就一次性硬对齐。**不再用 DelayNode 做微调**：实测给 delay 设个 0.03~0.07s
// 的变化（哪怕时间常数放到 0.15s）都会被听成"滋～"的滑音；跳转/暂停后这种微调更频繁。
const DESYNC_MAX = 5; // 超过 5 秒的偏差不是抖动，不硬来，交给界面提示

export class MediaPlayer {
  constructor() {
    this.tracks = new Map(); // key -> { el, url, muted }
    this.rate = 1;
    this.volumeDb = -6;
    this.duration = 0;
    this.startOffset = 0;
    this.playing = false;
    this.pendingUntil = 0; // 预备段（延迟起播）结束的 wall clock 时间
    this.pendingFrom = 0;
    this.alignTimers = [];
    this.watchTimer = null;
    this._lastHardAlign = 0; // 最近一次"硬对齐"的时间（防抖，1 秒最多一次）

    // main.js 里有 `player.ctx.state === 'suspended'` 之类的判断，给个等价物。
    // <audio> 被浏览器拦下自动播放时，把 state 置为 suspended，界面就会提示"点一下播放"。
    this.ctx = {
      state: 'running',
      resume: async () => {
        this.ctx.state = 'running';
        for (const t of this.tracks.values()) {
          const p = t.el.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      },
      currentTime: 0,
    };
  }

  static supported() {
    return typeof Audio !== 'undefined';
  }

  get ready() {
    return this.tracks.size > 0;
  }

  get keys() {
    return [...this.tracks.keys()];
  }

  /** @param {Uint8Array|Array<{key:string|number, bytes:Uint8Array}>} input */
  async load(input) {
    this.dispose();
    const stems = Array.isArray(input) ? input : [{ key: 'mix', bytes: input }];
    for (const stem of stems) {
      const url = URL.createObjectURL(new Blob([stem.bytes], { type: 'audio/mpeg' }));
      const el = new Audio();
      el.preload = 'auto';
      el.preservesPitch = true; // 变速不变调：交给浏览器
      el.src = url;
      el.load();
      // 元数据可能比兜底超时来得晚：一到就更新总时长，别把 duration 锁死在 0
      el.addEventListener('loadedmetadata', () => {
        const d = Number.isFinite(el.duration) ? el.duration : 0;
        if (d > this.duration) this.duration = d;
      });
      await new Promise((resolve) => {
        const done = () => resolve();
        el.addEventListener('loadedmetadata', done, { once: true });
        el.addEventListener('error', done, { once: true });
        setTimeout(done, 4000); // 兜底：元数据迟迟不来也别卡死
      });
      this.tracks.set(String(stem.key), { el, url, muted: false });
      // mp3 的 duration 是浏览器按码率估的，可能比真实长度短几秒；
      // 真结尾以 ended 事件为准，别用 duration 判断"播完了"。
      el.addEventListener('ended', () => {
        this.finished = true;
      });
      const d = Number.isFinite(el.duration) ? el.duration : 0;
      if (d > this.duration) this.duration = d;
    }
    this.setVolumeDb(this.volumeDb);
    this.setRate(this.rate);
    this.startOffset = 0;
    return this.duration;
  }

  /**
   * 等所有轨"能立刻出声"（canplaythrough）。
   * load() 只等元数据；带着"还没缓冲好"的状态起播，几条轨的起播时刻就会差几十毫秒。
   */
  /** 等所有轨进入可立即出声的状态。注意：`ready` 已经是只读布尔 getter。 */
  async waitReady(timeout = 2500) {
    const els = this._els();
    if (!els.length) return false;
    await Promise.all(
      els.map(
        (el) =>
          new Promise((resolve) => {
            if (el.readyState >= 3) return resolve();
            const done = () => resolve();
            el.addEventListener('canplaythrough', done, { once: true });
            setTimeout(done, timeout);
          }),
      ),
    );
    return els.every((el) => el.readyState >= 3);
  }

  /** 某个声部静音（0 = 静音，1 = 正常） */
  setMute(key, muted) {
    const t = this.tracks.get(String(key));
    if (!t) return;
    t.muted = !!muted;
    t.el.volume = t.muted ? 0 : this._linear();
  }

  setVolumeDb(db) {
    this.volumeDb = db;
    const v = this._linear();
    for (const t of this.tracks.values()) t.el.volume = t.muted ? 0 : v;
  }

  _linear() {
    return Math.max(0, Math.min(1, Math.pow(10, this.volumeDb / 20)));
  }

  /** 变速（1 = 原速）。preservesPitch 保证音高不变 */
  setRate(rate) {
    const r = Math.max(0.25, Math.min(2, Number(rate) || 1));
    this.rate = r;
    // 原速时把时间伸缩彻底关掉：走原生直通，避免浏览器内部重采样带来的
    // 微小速度偏差（实测开启时 0.9985×，播久了画面和声音会慢慢分开）
    const stretch = Math.abs(r - 1) > 1e-3;
    for (const t of this.tracks.values()) {
      // 只在真的变了才写：拖速度条时每帧都重设 preservesPitch 会让浏览器重启动时间伸缩
      if (t.el.preservesPitch !== stretch) t.el.preservesPitch = stretch;
      if (Math.abs(t.el.playbackRate - r) > 1e-4) t.el.playbackRate = r;
    }
    return r;
  }

  time() {
    if (!this.duration) return 0;
    if (this.pendingUntil > performance.now()) {
      // 预备段：从 from 往回倒数的负时间，画面才能看到音符从顶端落下
      const left = (this.pendingUntil - performance.now()) / 1000;
      return this.pendingFrom - left * this.rate;
    }
    if (!this.playing) return this.startOffset;
    const master = this.tracks.values().next().value;
    return master?.el.currentTime ?? this.startOffset;
  }

  play({ delay = 0, from = null } = {}) {
    if (!this.duration) {
      // 兜底：元数据晚到时也从元素里再取一次时长
      for (const t of this.tracks.values()) {
        const d = Number.isFinite(t.el.duration) ? t.el.duration : 0;
        if (d > this.duration) this.duration = d;
      }
    }
    if (!this.duration) return;
    if (from !== null) this.startOffset = Math.max(0, Math.min(this.duration - 0.02, from));
    if (this.playing) return;

    this.finished = false;
    const startAll = () => {
      for (const t of this.tracks.values()) {
        try {
          t.el.currentTime = this.startOffset;
        } catch {
          /* ignore */
        }
        const p = t.el.play();
        if (p && typeof p.catch === 'function') {
          p.catch(() => {
            // 没有用户手势时浏览器会拒绝播放：标记出来，界面提示"点一下播放"
            this.ctx.state = 'suspended';
          });
        }
      }
      this.playing = true;
      // 起播时几条轨可能差几十毫秒（尤其是跳转/暂停恢复后）——两轨错开重叠会发出
      // "呼——"的梳状滤波声；先只让主轨出声，200ms 后放开（对齐由下面的检查负责）。
      this._bridgeMute();
      const bridgeTimer = setTimeout(() => {
        this.alignTimers = this.alignTimers.filter((t) => t !== bridgeTimer);
        this._releaseBridge();
      }, 200);
      this.alignTimers.push(bridgeTimer);
      // 起播后再量几遍偏差（只用硬对齐，绝不碰 delay / 每帧写 currentTime）
      this._scheduleAlign(400);
      this._scheduleAlign(2500);
      this._startWatch();
    };

    if (delay > 0.02) {
      this.pendingFrom = this.startOffset;
      this.pendingUntil = performance.now() + delay * 1000;
      this.playing = true; // 逻辑上已经在"播放"，只是还在预备段
      setTimeout(() => {
        if (!this.playing) return;
        this.pendingUntil = 0;
        startAll();
      }, delay * 1000);
    } else {
      this.pendingUntil = 0;
      startAll();
    }
  }

  pause() {
    this.pendingUntil = 0;
    if (!this.playing) return;
    this.startOffset = Math.max(0, Math.min(this.duration, this.time()));
    for (const t of this.tracks.values()) t.el.pause();
    this.playing = false;
    this._clearAlign();
    this._stopWatch();
    this._releaseBridge(); // 暂停时把被"按住"的轨恢复音量，下次播放重新桥接
  }

  seek(t) {
    const was = this.playing;
    this.pendingUntil = 0;
    this._clearAlign();
    this._stopWatch();
    for (const el of this._els()) el.pause();
    this.playing = false;
    this.startOffset = Math.max(0, Math.min(this.duration, t));
    for (const el of this._els()) {
      try {
        el.currentTime = this.startOffset;
      } catch {
        /* ignore */
      }
    }
    if (was) this.play({ delay: 0 });
  }

  stop() {
    this.pendingUntil = 0;
    this._clearAlign();
    this._stopWatch();
    this._releaseBridge();
    for (const t of this.tracks.values()) {
      t.el.pause();
      try {
        t.el.currentTime = 0;
      } catch {
        /* ignore */
      }
    }
    this.playing = false;
    this.startOffset = 0;
  }

  _els() {
    return [...this.tracks.values()].map((t) => t.el);
  }

  /**
   * 起播/跳转后先只让第一条轨出声，避免两条轨错开几十毫秒重叠（梳状滤波=呼啦声）。
   * 对齐完成（400ms 后）再按各自的静音状态恢复音量。
   */
  _bridgeMute() {
    const audible = [...this.tracks.values()].filter((t) => !t.muted);
    if (audible.length < 2) return; // 只剩一只手在响就不必"按住"
    for (const t of audible.slice(1)) {
      t.el.volume = 0;
      t._bridged = true;
    }
  }

  _releaseBridge() {
    for (const t of this.tracks.values()) {
      if (!t._bridged) continue;
      delete t._bridged;
      t.el.volume = t.muted ? 0 : this._linear();
    }
  }

  /** 各轨当前的媒体时间差（秒）；单轨返回 0 */
  syncSpread() {
    const els = this._els();
    if (els.length < 2) return 0;
    const ts = els.map((el) => (Number.isFinite(el.currentTime) ? el.currentTime : 0));
    return Math.max(...ts) - Math.min(...ts);
  }

  /**
   * 对齐一次：只做"一次性硬对齐"，不再用 WebAudio delay 微调。
   * 曾经的 delay 方案在跳转/暂停恢复后会被反复触发，每次 0.03~0.07s 的 delay 变化
   * 都是一次可闻的滑音（用户听到的"激光声"）。
   */
  _alignTracks() {
    if (this.playing && this.tracks.size > 1) {
      const spread = this.syncSpread();
      if (spread > ALIGN_MIN) this._hardAlign(spread);
    }
    this._releaseBridge(); // 对齐窗口结束，把刚才按住的那几条轨放出来
  }

  /**
   * 偏差太大时的一次性对齐：暂停全部 → 统一 currentTime → 继续播。
   * 会有很短的断续（几十毫秒），但不会出现"滑音/激光"。
   * 每秒最多一次，避免来回抖。
   */
  _hardAlign(spread) {
    const now = performance.now();
    if (this._lastHardAlign && now - this._lastHardAlign < 1000) return;
    // 差到几秒以上就不是"抖动"了，对齐会把播放位置往前跳几十秒——宁可报出来，不硬来
    if (spread > DESYNC_MAX) {
      this.desync = true;
      this.lastHardAlignSpread = +spread.toFixed(3);
      return;
    }
    // 反复硬对齐会变成"每次卡一下"：30 秒内超过 4 次就先放弃（下次重播再试）
    this._hardAlignTries = (this._hardAlignTries || []).filter((t) => now - t < 30000);
    if (this._hardAlignTries.length >= 4) {
      this.lastHardAlignSpread = +spread.toFixed(3);
      return;
    }
    this._hardAlignTries.push(now);
    this._lastHardAlign = now;
    this.desync = false;
    const els = this._els();
    if (!els.length) return;
    // 以"最大声位置"为准（它对应已经播到的地方，退回去会重复一小段）
    const target = Math.max(...els.map((e) => (Number.isFinite(e.currentTime) ? e.currentTime : 0)));
    for (const el of els) el.pause();
    for (const el of els) {
      try {
        el.currentTime = target;
      } catch {
        /* ignore */
      }
    }
    for (const el of els) {
      const p = el.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    }
    this.startOffset = target;
    this.lastHardAlignSpread = +spread.toFixed(3);
  }

  _scheduleAlign(ms) {
    const timer = setTimeout(() => {
      this.alignTimers = this.alignTimers.filter((t) => t !== timer);
      this._alignTracks();
    }, ms);
    this.alignTimers.push(timer);
  }

  _clearAlign() {
    for (const timer of this.alignTimers ?? []) clearTimeout(timer);
    this.alignTimers = [];
  }

  /**
   * 低频复查（8 秒一次）：只在明显跑偏时才动手，而且动的是 delay，不是 seek。
   * 正常播放时 spread 恒为 0，这里什么都不会做。
   */
  _startWatch() {
    this._stopWatch();
    this.watchTimer = setInterval(() => {
      if (!this.playing) return;
      if (this.syncSpread() > 0.04) this._alignTracks();
    }, 8000);
  }

  _stopWatch() {
    if (this.watchTimer) {
      clearInterval(this.watchTimer);
      this.watchTimer = null;
    }
  }

  latency() {
    return 0;
  }

  dispose() {
    this._clearAlign();
    this._stopWatch();
    for (const t of this.tracks.values()) {
      try {
        t.el.pause();
      } catch {
        /* ignore */
      }
      t.el.removeAttribute('src');
      try {
        t.el.load();
      } catch {
        /* ignore */
      }
      URL.revokeObjectURL(t.url);
    }
    this.tracks.clear();
    this.playing = false;
    this.finished = false;
    this.duration = 0;
  }
}
