// 날짜 도구 — 모든 '오늘' 계산은 사용자 기기의 시간대(한국 사용자는 KST) 기준
// 날짜는 'YYYY-MM-DD' 문자열(dateKey)로 다룬다. toISOString()은 UTC라 쓰지 않는다.

const pad = (n) => String(n).padStart(2, '0');

// Date → 'YYYY-MM-DD' (로컬 시간대)
export function toDateKey(date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// 'YYYY-MM-DD' → 로컬 자정의 Date
export function fromDateKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function todayKey(now = new Date()) {
  return toDateKey(now);
}

export function addDays(key, n) {
  const d = fromDateKey(key);
  d.setDate(d.getDate() + n);
  return toDateKey(d);
}

// b - a (일 단위). 자정 기준 Date 차이를 반올림해 서머타임 영향 제거
export function diffDays(a, b) {
  return Math.round((fromDateKey(b) - fromDateKey(a)) / 86400000);
}

// 이번 주 범위 (월~일). 일요일이면 시작은 6일 전 월요일, 끝은 오늘
export function weekRange(key) {
  const dow = fromDateKey(key).getDay();      // 0=일 ... 6=토
  const fromMonday = (dow + 6) % 7;           // 월=0 ... 일=6
  const start = addDays(key, -fromMonday);
  return { start, end: addDays(start, 6) };
}

export function isInRange(key, { start, end }) {
  return !!key && key >= start && key <= end; // 'YYYY-MM-DD'는 문자열 비교로 순서가 맞다
}

// 마감일까지 남은 일수와 구분
// kind: 'none' | 'overdue' | 'today' | 'soon'(1~3일) | 'later'
export function dueInfo(dueKey, today) {
  if (!dueKey) return { kind: 'none', days: null };
  const days = diffDays(today, dueKey);
  if (days < 0)  return { kind: 'overdue', days };
  if (days === 0) return { kind: 'today', days };
  if (days <= 3) return { kind: 'soon', days };
  return { kind: 'later', days };
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

// '12월 10일 (수)'
export function formatDateShort(key) {
  const d = fromDateKey(key);
  return `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEKDAYS[d.getDay()]})`;
}

// 상대 날짜: 'D-Day' / 'D-3' / '3일 지남'
export function formatDday(dueKey, today) {
  const { kind, days } = dueInfo(dueKey, today);
  if (kind === 'none')    return '';
  if (kind === 'overdue') return `${-days}일 지남`;
  if (kind === 'today')   return 'D-Day';
  return `D-${days}`;
}

// 목록 배지 문구: 완료된 할일은 상대 날짜 대신 날짜만
export function formatDueLabel(dueKey, today, { done = false } = {}) {
  if (!dueKey) return '';
  if (done) {
    const d = fromDateKey(dueKey);
    return `${d.getMonth() + 1}월 ${d.getDate()}일`;
  }
  return formatDday(dueKey, today);
}
