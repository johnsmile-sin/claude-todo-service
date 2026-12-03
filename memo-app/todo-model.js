// 할일 목록 계산 — 화면(DOM)과 무관한 순수 함수
// 목록 처리 순서: 휴지통 제외 → 검색 → 필터 → 정렬

import { dueInfo } from './date-utils.js';

export const STATUSES = ['todo', 'doing', 'hold', 'done'];
export const STATUS_LABELS = { todo: '대기', doing: '진행', hold: '보류', done: '완료' };

// 서버에서 이전이 끝났더라도, 예전 형식이 섞여 올 수 있으므로 화면에서도 한 번 더 맞춘다
export function statusOf(todo) {
  if (STATUSES.includes(todo.status)) return todo.status;
  return todo.done ? 'done' : 'todo';
}

// 메모의 첫 줄 (빈 줄 건너뜀, 50자 제한)
export function firstLine(text) {
  const line = (text || '').split('\n').map(l => l.trim()).find(Boolean) || '';
  return line.length > 50 ? line.slice(0, 50) + '…' : line;
}

// 목록에 보일 제목: 제목 → 메모 첫 줄 → '제목 없음'
export function displayTitle(todo) {
  return todo.title || firstLine(todo.notes) || '제목 없음';
}

export const isDone    = (t) => statusOf(t) === 'done';
export const isTrashed = (t) => !!t.deletedAt;

// 필터 목록 — 새 필터(오늘·이번 주·지연·태그 등)는 여기에 추가한다
// 각 필터: (todo, ctx) => boolean, ctx = { today }
export const FILTERS = {
  all:       () => true,
  important: (t) => !!t.important,
};

export function matchesQuery(todo, q) {
  if (!q) return true;
  return (todo.title || '').toLowerCase().includes(q) ||
         (todo.notes || '').toLowerCase().includes(q);
}

// 정렬: 미완료 먼저 → 중요 먼저 → 마감일 빠른 순(없으면 뒤) → 최근 생성 순
export function compareTodos(a, b) {
  const ad = isDone(a), bd = isDone(b);
  if (ad !== bd) return ad ? 1 : -1;
  if (!!a.important !== !!b.important) return a.important ? -1 : 1;
  if (a.dueDate !== b.dueDate) {
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate.localeCompare(b.dueDate);
  }
  return (b.createdAt || '').localeCompare(a.createdAt || '');
}

export function selectVisible(todos, { query = '', filter = 'all', today }) {
  const q   = query.trim().toLowerCase();
  const fn  = FILTERS[filter] || FILTERS.all;
  const ctx = { today };
  return todos
    .filter(t => !isTrashed(t))
    .filter(t => matchesQuery(t, q))
    .filter(t => fn(t, ctx))
    .sort(compareTodos);
}

// 목록 상단 요약 숫자 (휴지통 제외 전체 기준)
export function summarize(todos) {
  const live = todos.filter(t => !isTrashed(t));
  return {
    undone:    live.filter(t => !isDone(t)).length,
    important: live.filter(t => t.important && !isDone(t)).length,
  };
}

// 마감일 배지 색상 구분
export function dueBadgeClass(todo, today) {
  if (isDone(todo)) return 'due-done';
  const { kind } = dueInfo(todo.dueDate, today);
  if (kind === 'overdue') return 'due-overdue';
  if (kind === 'today')   return 'due-today';
  return '';
}
