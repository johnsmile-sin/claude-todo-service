// 마감 알림 (앱이 열려 있는 동안)
// - 마감 전날·당일·지연된 할일을 할일마다 하루 한 번 알린다
// - 알림 켜기 + 브라우저 허용 → 시스템 알림 (누르면 그 할일 열기)
// - 꺼져 있거나 거부 → 앱을 열 때 화면 안 요약을 하루 한 번
// ※ 앱을 닫아도 오는 푸시·메일은 서버 예약 작업이 필요해 별도 단계

import { icon } from './icons.js';
import * as store from './store.js';
import { todayKey } from './date-utils.js';
import { dueReminders, displayTitle } from './todo-model.js';
import { showToast } from './toast.js';

const btn = document.getElementById('btnReminders');
const SENT_KEY = 'remindersSent';   // { 'id:kind': 'YYYY-MM-DD' }
const ON_KEY   = 'remindersOn';
const SUMMARY_KEY = 'remindersSummaryDay';
const CHECK_MS = 60 * 1000;

const LABEL = { overdue: '지연', today: '오늘 마감', eve: '내일 마감' };
let openTodo = () => {};
let include  = () => true;  // 알릴 할일 고르기 (팀 공간: 내 담당만)
let timer = null;

const supported = () => 'Notification' in window;
const isOn = () => localStorage.getItem(ON_KEY) === '1';

export function init({ onOpenTodo, include: includeFn }) {
  openTodo = onOpenTodo;
  if (includeFn) include = includeFn;
  btn.addEventListener('click', toggle);
  renderButton();
}

// 목록을 처음 불러온 뒤 호출
export function start() {
  check({ first: true });
  clearInterval(timer);
  timer = setInterval(() => check(), CHECK_MS);
}

async function toggle() {
  if (isOn()) {
    localStorage.setItem(ON_KEY, '0');
    renderButton();
    showToast('마감 알림을 껐어요');
    return;
  }
  if (!supported()) {
    showToast('이 브라우저는 알림을 지원하지 않아요. 앱 안에서만 알려드릴게요', { type: 'error' });
    return;
  }
  const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
  if (perm !== 'granted') {
    showToast('브라우저에서 알림이 차단돼 있어요. 주소창 왼쪽 자물쇠 아이콘에서 알림을 허용해 주세요', { type: 'error' });
    renderButton();
    return;
  }
  localStorage.setItem(ON_KEY, '1');
  renderButton();
  showToast('마감 전날·당일·지연 시 알려드릴게요 (앱이 열려 있을 때)');
  check();
}

function renderButton() {
  const on = isOn() && supported() && Notification.permission === 'granted';
  // 모바일에서는 아이콘만 보이므로 aria-label로 상태를 알린다
  btn.innerHTML = on ? icon('bell') : icon('bell-off');
  btn.title = on ? '마감 알림 켜짐 — 누르면 꺼요' : '마감 전날·당일·지연 알림 켜기';
  btn.setAttribute('aria-label', on ? '마감 알림 켜짐 (끄기)' : '마감 알림 켜기');
  btn.setAttribute('aria-pressed', String(on));
  btn.classList.toggle('active', on);
}

function loadSent(today) {
  let sent = {};
  try { sent = JSON.parse(localStorage.getItem(SENT_KEY) || '{}'); } catch { /* 손상되면 초기화 */ }
  // 오늘 기록만 남긴다 (하루 한 번 기준)
  for (const k of Object.keys(sent)) if (sent[k] !== today) delete sent[k];
  return sent;
}

function check({ first = false } = {}) {
  const today = todayKey();
  const due = dueReminders(store.getTodos().filter(include), today);
  if (!due.length) return;

  const canNotify = isOn() && supported() && Notification.permission === 'granted';
  if (!canNotify) {
    // 화면 안 요약: 앱을 처음 열 때, 하루 한 번
    if (first && localStorage.getItem(SUMMARY_KEY) !== today) {
      localStorage.setItem(SUMMARY_KEY, today);
      showToast(summaryText(due), { duration: 7000 });
    }
    return;
  }

  const sent = loadSent(today);
  const fresh = due.filter(r => !sent[`${r.todo.id}:${r.kind}`]);
  if (!fresh.length) return;
  fresh.forEach(r => { sent[`${r.todo.id}:${r.kind}`] = today; });
  localStorage.setItem(SENT_KEY, JSON.stringify(sent));

  // 3개 이하는 하나씩, 그 이상은 묶어서 한 번
  if (fresh.length <= 3) {
    fresh.forEach(r => notify(`${LABEL[r.kind]} · ${displayTitle(r.todo)}`, bodyText(r), r.todo.id));
  } else {
    notify('마감 알림', summaryText(fresh), null);
  }
}

function bodyText(r) {
  if (r.kind === 'overdue') return `마감이 ${-r.days}일 지났어요`;
  if (r.kind === 'today')   return '오늘이 마감이에요';
  return '내일이 마감이에요';
}

function summaryText(list) {
  const c = { overdue: 0, today: 0, eve: 0 };
  list.forEach(r => { c[r.kind]++; });
  const parts = [];
  if (c.overdue) parts.push(`지연 ${c.overdue}개`);
  if (c.today)   parts.push(`오늘 마감 ${c.today}개`);
  if (c.eve)     parts.push(`내일 마감 ${c.eve}개`);
  return `마감 알림 · ${parts.join(' · ')}`;
}

function notify(title, body, todoId) {
  try {
    const n = new Notification(title, { body, tag: todoId || 'summary', icon: undefined });
    n.onclick = () => {
      window.focus();
      if (todoId) openTodo(todoId);
      n.close();
    };
  } catch (err) {
    // 일부 모바일 브라우저는 페이지에서 직접 알림을 만들 수 없다 (서비스 워커 필요) → 화면 안 알림으로
    showToast(`${title} — ${body}`);
  }
}
