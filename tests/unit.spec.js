import { test, expect } from '@playwright/test';
import { readdirSync, readFileSync } from 'node:fs';

/** Fresh frameGate instance on a fake clock (module state is per import). */
async function loadGate(n) {
  const clock = { t: 0 };
  Object.defineProperty(globalThis, 'performance', { configurable: true, value: { now: () => clock.t } });
  const src = readFileSync('src/utils/frameGate.js', 'utf8').replace('import.meta.env.DEV', 'false');
  const mod = await import(`data:text/javascript,${encodeURIComponent(`${src}\n//${n}`)}`);
  const gate = mod.createFrameGate(120);
  const run = (ms, frame) => {
    const caps = [];
    for (const end = clock.t + ms; clock.t < end;) { clock.t += frame; gate.due(clock.t); caps.push(mod.thumbnailCap()); }
    return caps;
  };
  return { run };
}

test('frame governor keeps its cap under steady overload', async () => {
  const { run } = await loadGate(1);
  run(2000, 1000 / 60);
  const caps = run(20000, 1000 / 30); // a 60 Hz screen that only manages 30 fps
  expect(caps.at(-1)).toBeLessThanOrEqual(30);
  expect(caps.slice(-300).every((c) => c <= 30)).toBe(true);
});

test('frame governor recovers once frames are clean', async () => {
  const { run } = await loadGate(2);
  run(2000, 1000 / 60);
  run(8000, 1000 / 30);
  expect(run(20000, 1000 / 60).at(-1)).toBe(Infinity);
});

test('frame governor does not throttle a clean 60 Hz or 120 Hz page', async () => {
  for (const [n, hz] of [[3, 60], [4, 120]]) {
    const { run } = await loadGate(n);
    expect(run(8000, 1000 / hz).every((c) => c === Infinity)).toBe(true);
  }
});

test('frame governor adapts when the window moves to a slower screen', async () => {
  const { run } = await loadGate(5);
  run(3000, 1000 / 144);
  expect(run(40000, 1000 / 60).at(-1)).toBe(Infinity);
});

test('no regex lookbehind in src: Safari before 16.4 throws on it and nothing loads', () => {
  const files = readdirSync('src', { recursive: true }).filter((f) => f.endsWith('.js'));
  expect(files.length).toBeGreaterThan(0);
  expect(files.filter((f) => /\(\?<[!=]/.test(readFileSync(`src/${f}`, 'utf8')))).toEqual([]);
});
