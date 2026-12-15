// 多轨对齐的回归测试（Node 里用假的 <audio> 跑）。
//
// 锁死三条规矩：
//   1) **绝不用写 currentTime 的方式"每帧修"同步**（实测会让 <audio> 停顿 56~68ms，
//      每秒一次的"修正"就会变成每秒卡一下、永远修不好）
//   2) **也不用 WebAudio DelayNode 微调**：delay 变化本身就是滑音（用户听到的"激光声"）
//   3) 只剩一种手段：偏差 > 40ms 时一次性硬对齐（暂停→统一 currentTime→继续播），
//      > 5 秒视为异常状态（不硬来，交给界面提示）
let currentTimeWrites = 0;
let pauseCount = 0;
let playCount = 0;

class FakeAudio {
  constructor() {
    this._t = 0;
    this.duration = 100;
    this.readyState = 4;
    this.volume = 1;
    this.paused = true;
    this.playbackRate = 1;
    this.preservesPitch = true;
    this.src = '';
    this._listeners = new Map();
  }
  get currentTime() { return this._t; }
  set currentTime(v) { currentTimeWrites++; this._t = v; }
  addEventListener(name, fn) {
    if (!this._listeners.has(name)) this._listeners.set(name, []);
    this._listeners.get(name).push(fn);
  }
  _fire(name) { for (const fn of this._listeners.get(name) ?? []) fn(); }
  load() { setTimeout(() => { this._fire('loadedmetadata'); this._fire('canplaythrough'); }, 0); }
  play() { playCount++; this.paused = false; return Promise.resolve(); }
  pause() { pauseCount++; this.paused = true; }
  removeAttribute() {}
}

globalThis.Audio = FakeAudio;
globalThis.window = {};
globalThis.performance ??= { now: () => Date.now() };
globalThis.URL.createObjectURL = () => 'blob:fake';
globalThis.URL.revokeObjectURL = () => {};

const { MediaPlayer } = await import('../src/media-player.js');

let fails = 0;
const check = (cond, msg) => {
  if (cond) console.log(`  ✓ ${msg}`);
  else { fails++; console.log(`  ✗ ${msg}`); }
};

const bytes = new Uint8Array([1, 2, 3]);
const stems = [{ key: '1', bytes }, { key: '2', bytes }];

async function freshPlayer() {
  const p = new MediaPlayer();
  await p.load(stems);
  await p.play({ delay: 0 });
  p._clearAlign();
  return p;
}

function resetCounts() {
  currentTimeWrites = 0;
  pauseCount = 0;
  playCount = 0;
}

console.log('\nready 接口');
{
  const p = new MediaPlayer();
  check(p.ready === false, '未加载时 ready = false');
  await p.load(stems);
  check(p.ready === true, '加载后 ready = true（布尔 getter）');
  check((await p.waitReady()) === true, 'waitReady() 可等待可播放状态');
  p.dispose();
}

// ---- 1) 已经在 40ms 以内：什么都不做 ----
{
  const p = await freshPlayer();
  const els = p._els();
  els[0].currentTime = 10.0;
  els[1].currentTime = 9.99;
  resetCounts();
  p._alignTracks();
  check(currentTimeWrites === 0, '偏差 10ms → 不动 currentTime');
  check(pauseCount === 0 && playCount === 0, '偏差 10ms → 不打断播放');
  check(p.syncSpread() < 0.04, '偏差 10ms → spread 仍在阈值内');
  p.dispose();
}

// ---- 2) 偏差 70ms：一次性硬对齐，不碰任何 delay/滑音 ----
{
  const p = await freshPlayer();
  const els = p._els();
  els[0].currentTime = 10.0;
  els[1].currentTime = 9.93;
  resetCounts();
  p._alignTracks();
  check(currentTimeWrites === 2, `硬对齐只写 2 次 currentTime（实测 ${currentTimeWrites}）`);
  check(els[0].currentTime === els[1].currentTime, '两条轨回到同一位置');
  check(pauseCount === 2 && playCount === 2, '每条轨各暂停/恢复一次');
  check(p.syncSpread() === 0, '对齐后 spread = 0');
  check(Math.abs(p.lastHardAlignSpread - 0.07) < 0.005, `记录了偏差 ${p.lastHardAlignSpread}`);
  check(!p.desync, '70ms 不算异常状态');
  p.dispose();
}

// ---- 3) 偏差 350ms：同样硬对齐 ----
{
  const p = await freshPlayer();
  const els = p._els();
  els[0].currentTime = 10.0;
  els[1].currentTime = 9.65;
  resetCounts();
  p._alignTracks();
  check(currentTimeWrites === 2, '350ms → 也只写 2 次 currentTime');
  check(els[0].currentTime === els[1].currentTime, '硬对齐后位置一致');
  check(p.syncSpread() === 0, 'spread = 0');
  p.dispose();
}

// ---- 4) 偏差 6 秒：异常，不硬来 ----
{
  const p = await freshPlayer();
  const els = p._els();
  els[0].currentTime = 40.0;
  els[1].currentTime = 34.0;
  resetCounts();
  p._alignTracks();
  check(currentTimeWrites === 0, '6 秒偏差 → 不动播放位置（否则会跳几十秒）');
  check(p.desync === true, '标记为"分轨不同步"');
  check(Math.abs(p.lastHardAlignSpread - 6) < 0.01, `记录偏差 ${p.lastHardAlignSpread}`);
  p.dispose();
}

// ---- 5) 单轨：不做任何对齐动作 ----
{
  const p = new MediaPlayer();
  await p.load([{ key: 'mix', bytes }]);
  await p.play({ delay: 0 });
  p._clearAlign();
  resetCounts();
  p._alignTracks();
  check(currentTimeWrites === 0 && pauseCount === 0, '单轨 → 什么都不做');
  check(p.syncSpread() === 0, '单轨 → spread 为 0');
  p.dispose();
}

// ---- 6) 桥接静音：起播时只让一条轨出声，对齐后恢复 ----
{
  const p = await freshPlayer(); // play() 里已经桥接
  const els = p._els();
  check(els[1].volume === 0, '起播时非主轨被按住（避免两轨错开重叠的"呼啦"声）');
  check(els[0].volume > 0.4, `主轨正常出声（${els[0].volume.toFixed(3)}）`);
  p._alignTracks();
  check(Math.abs(els[1].volume - 0.501) < 0.01, `对齐完成后恢复音量（${els[1].volume.toFixed(3)}）`);

  // 用户把第二条轨静音后：桥接不应把它"放出来"
  p.setMute('2', true);
  check(els[1].volume === 0, '静音的那条轨音量为 0');
  p.seek(3);
  p._alignTracks();
  check(els[1].volume === 0, '对齐后仍然保持静音（不覆盖用户设置）');
  p.setMute('2', false);
  p._alignTracks();
  p.dispose();
}

console.log(fails ? `\n${fails} 条失败` : '\n全部通过');
process.exit(fails ? 1 : 0);
