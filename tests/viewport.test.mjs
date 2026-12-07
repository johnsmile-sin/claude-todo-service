// viewport.js 테스트 — 키보드가 올라오면 보이는 높이·위치를 CSS 변수로 알리는지 (가짜 window)
import test from 'node:test';
import assert from 'node:assert/strict';
import { trackVisualViewport } from '../memo-app/viewport.js'; // window가 없으면 불러와도 아무것도 하지 않는다

function fakeWindow({ innerHeight = 844, height = 844, offsetTop = 0 } = {}) {
  const listeners = {};
  const props = {};
  const classes = new Set();
  const vv = {
    height, offsetTop,
    addEventListener: (t, fn) => { (listeners[t] ||= []).push(fn); },
    removeEventListener: (t, fn) => { listeners[t] = (listeners[t] || []).filter((f) => f !== fn); },
  };
  const win = {
    innerHeight,
    visualViewport: vv,
    requestAnimationFrame: (fn) => { fn(); return 1; },
    document: { documentElement: {
      style: { setProperty: (k, v) => { props[k] = v; } },
      classList: { toggle: (c, on) => { if (on) classes.add(c); else classes.delete(c); } },
    } },
  };
  return { win, vv, props, classes, fire: (t) => (listeners[t] || []).forEach((fn) => fn()), listeners };
}

test('처음 불렀을 때 지금 보이는 높이를 알린다 (키보드 없음)', () => {
  const w = fakeWindow();
  trackVisualViewport(w.win);
  assert.deepEqual(w.props, { '--vvh': '844px', '--vvt': '0px' });
  assert.equal(w.classes.has('keyboard-open'), false);
});

test('키보드가 올라오면 보이는 높이가 줄고 keyboard-open, 내려가면 원래대로', () => {
  const w = fakeWindow();
  trackVisualViewport(w.win);
  w.vv.height = 480.4; w.vv.offsetTop = 120;   // iPhone: 키보드 + 화면이 위로 밀림
  w.fire('resize');
  assert.deepEqual(w.props, { '--vvh': '480px', '--vvt': '120px' });
  assert.equal(w.classes.has('keyboard-open'), true);
  w.vv.height = 844; w.vv.offsetTop = 0;
  w.fire('scroll');
  assert.equal(w.props['--vvh'], '844px');
  assert.equal(w.classes.has('keyboard-open'), false);
});

test('주소창이 줄어드는 정도(120px 이하)는 키보드로 보지 않는다', () => {
  const w = fakeWindow({ innerHeight: 844, height: 760 });
  trackVisualViewport(w.win);
  assert.equal(w.classes.has('keyboard-open'), false);
});

test('visualViewport가 없는 브라우저에서는 아무것도 하지 않고, 해제 함수로 듣기를 멈춘다', () => {
  assert.doesNotThrow(() => trackVisualViewport({ document: {} })());
  const w = fakeWindow();
  const stop = trackVisualViewport(w.win);
  stop();
  assert.equal((w.listeners.resize || []).length, 0);
});
