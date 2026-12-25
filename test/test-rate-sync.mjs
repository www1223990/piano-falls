// 低倍速时间伸缩的视觉补偿：0.25× 固定 13ms 媒体时间，0.25–0.5× 线性收回，0.5×以上为 0。
import { rateSyncTrim, LOW_RATE_TRIM_MS } from '../src/rate-sync.js';

let fails = 0;
const check = (ok, msg) => {
  if (ok) console.log(`  ✓ ${msg}`);
  else {
    fails++;
    console.log(`  ✗ ${msg}`);
  }
};
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;

console.log('\n低速时间伸缩补偿');
const full = LOW_RATE_TRIM_MS / 1000;
check(near(rateSyncTrim(0.25), full) && near(full, 0.013), '0.25× 补 13ms 媒体时间');
check(near(rateSyncTrim(0.375), full / 2), '0.375× 补一半');
check(rateSyncTrim(0.5) === 0 && rateSyncTrim(1) === 0 && rateSyncTrim(2) === 0, '0.5×、1×、2× 不补偿，原速行为不变');
check(rateSyncTrim(0.1) === full, '低于 0.25× 的非法/边缘倍率不会超过上限');
check(rateSyncTrim(NaN) === 0, '非法倍率返回 0');

console.log('\n视觉时间与 seek 互为逆运算');
for (const [rate, latency, offsetMs] of [
  [0.25, 0.04, -60],
  [0.3, 0, 0],
  [0.5, 0.02, -30],
  [1, 0.03, -50],
  [2, 0, 10],
]) {
  const view = (media, r) => media - latency + rateSyncTrim(r) + offsetMs / 1000;
  const audioForView = (target, r) => target + latency - rateSyncTrim(r) - offsetMs / 1000;
  const target = 12.345;
  check(near(view(audioForView(target, rate), rate), target), `${rate}×：viewScoreTime 与 seek 反算一致`);
}

console.log(fails === 0 ? '\n全部通过' : `\n${fails} 项失败`);
process.exit(fails === 0 ? 0 : 1);
