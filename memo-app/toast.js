// 토스트 알림 — 화면 하단에 잠깐 떴다 사라지는 안내 (예: "삭제됨 · 되돌리기", 저장 실패)

let container = null;

function ensureContainer() {
  if (container) return container;
  container = document.createElement('div');
  container.className = 'toast-container';
  container.setAttribute('role', 'status');
  container.setAttribute('aria-live', 'polite');
  document.body.appendChild(container);
  return container;
}

// type: 'info' | 'error'
// actionLabel/onAction: 버튼 하나 (예: '되돌리기')
export function showToast(message, { type = 'info', actionLabel, onAction, duration = 4000 } = {}) {
  const root = ensureContainer();
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;

  const text = document.createElement('span');
  text.className = 'toast-text';
  text.textContent = message;
  el.appendChild(text);

  let timer = null;
  const close = () => {
    clearTimeout(timer);
    el.classList.add('toast-leave');
    setTimeout(() => el.remove(), 200);
  };

  if (actionLabel && onAction) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = actionLabel;
    btn.addEventListener('click', () => { close(); onAction(); });
    el.appendChild(btn);
  }

  root.appendChild(el);
  // 오류는 조금 더 오래 보여준다
  timer = setTimeout(close, type === 'error' ? Math.max(duration, 6000) : duration);
  return close;
}
