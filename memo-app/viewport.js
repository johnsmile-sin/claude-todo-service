// 휴대폰 키보드 대응 — 화면에 실제로 보이는 영역(visualViewport)을 CSS 변수로 알려 준다
//   --vvh: 보이는 높이 / --vvt: 보이는 영역의 위쪽 위치 / html.keyboard-open: 키보드가 올라온 상태
// 안드로이드 Chrome은 viewport 메타의 interactive-widget=resizes-content로 화면 자체가 줄어든다.
// iPhone(Safari)은 키보드가 올라와도 100vh·100dvh가 그대로라 화면 아래가 키보드 뒤로 숨는다 → 이 값으로 맞춘다.
// 불러오기만 하면 동작한다: import './viewport.js';

const KEYBOARD_MIN = 120; // 이만큼 이상 가려지면 키보드로 본다 (주소창이 줄어드는 정도는 무시)

export function trackVisualViewport(win = globalThis.window) {
  const vv = win && win.visualViewport;
  if (!vv) return () => {};
  const root = win.document.documentElement;
  let frame = 0;
  const update = () => {
    frame = 0;
    root.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
    root.style.setProperty('--vvt', `${Math.round(vv.offsetTop)}px`);
    root.classList.toggle('keyboard-open', win.innerHeight - vv.height > KEYBOARD_MIN);
  };
  // 한 화면 그리기에 한 번만 계산 (표시를 먼저 세워 두어야 콜백이 바로 실행돼도 다음 변화를 놓치지 않는다)
  const schedule = () => {
    if (frame) return;
    frame = 1;
    win.requestAnimationFrame(update);
  };
  vv.addEventListener('resize', schedule);
  vv.addEventListener('scroll', schedule);
  update();
  return () => {
    vv.removeEventListener('resize', schedule);
    vv.removeEventListener('scroll', schedule);
  };
}

trackVisualViewport();
