// 할일 목록 계산 — 화면(DOM)과 무관한 순수 함수
// 목록 처리 순서: 휴지통 제외 → 검색 → 필터 → 정렬

import { dueInfo, weekRange, isInRange } from './date-utils.js';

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

// 완료를 풀 때 돌아갈 상태: 완료 직전 상태(진행·보류)를 서버가 reopenStatus로 기억한다. 없으면 대기
export function reopenStatusOf(todo) {
  return ['doing', 'hold'].includes(todo && todo.reopenStatus) ? todo.reopenStatus : 'todo';
}
export const isTrashed = (t) => !!t.deletedAt;

// 필터 목록 — 새 필터(태그 등)는 여기에 추가한다
// 각 필터: (todo, ctx) => boolean, ctx = { today }
// '오늘'·'이번 주'는 마감일 기준, 이번 주 = 월~일 (사용자 시간대)
export const FILTERS = {
  all:       () => true,
  mine:      (t, { uid }) => !!uid && t.assigneeId === uid, // 팀 공간 전용: 내가 담당
  important: (t) => !!t.important,
  today:     (t, { today }) => t.dueDate === today,
  week:      (t, { today }) => isInRange(t.dueDate, weekRange(today)),
  overdue:   (t, { today }) => isOverdue(t, today),
  done:      (t) => isDone(t),
  trash:     (t) => isTrashed(t), // selectVisible에서 휴지통 항목만 대상으로 함
};

// 팀 공간에서만 보이는 필터
export const TEAM_ONLY_FILTERS = ['mine'];

// 필터 칩으로 보이지 않는 필터: 휴지통은 필터가 아니라 별도 공간 (목록 아래 버튼으로 연다)
// '완료'도 칩에서 뺀다: 목록은 아래 '완료됨' 칸, 보드는 '완료' 열이 이미 보여 준다 (목록·보드 메뉴를 똑같이)
export const NON_TAB_FILTERS = ['trash', 'done'];
// 보드 보기에서 숨기는 필터: 상태는 보드의 열이 이미 보여 주므로 '완료' 필터는 겹친다
export const BOARD_HIDDEN_FILTERS = ['done', 'trash'];
// 칩에 개수를 붙이는 필터 (나머지는 개수 없이 — 숫자가 많으면 오히려 안 읽힌다)
export const COUNTED_FILTERS = ['today', 'overdue'];

export const FILTER_LABELS = {
  all: '전체', mine: '내 담당', important: '중요', today: '오늘', week: '이번 주', overdue: '지연', done: '완료', trash: '휴지통',
};

// ── 휴지통 ──
export const TRASH_RETENTION_DAYS = 30;

// 영구 삭제까지 남은 일수 (서버는 30일이 지나면 목록에서 빼고 정리한다)
export function trashDaysLeft(todo, now = Date.now()) {
  const t = Date.parse(todo.deletedAt);
  if (!Number.isFinite(t)) return TRASH_RETENTION_DAYS;
  const elapsed = Math.floor((now - t) / 86400000);
  return Math.max(0, TRASH_RETENTION_DAYS - elapsed);
}

// 필터별 결과가 없을 때 안내 문구
export const FILTER_EMPTY = {
  all:       '할일이 없습니다',
  mine:      '나에게 배정된 할일이 없어요',
  important: '중요 표시한 할일이 없어요',
  today:     '오늘 마감인 할일이 없어요',
  week:      '이번 주 마감인 할일이 없어요',
  overdue:   '지연된 할일이 없어요',
  done:      '완료한 할일이 없어요',
  trash:     '휴지통이 비어 있어요',
};

// 탭에 표시할 개수: 완료 탭은 완료 개수, 휴지통은 휴지통 개수, 나머지는 '남은(미완료)' 개수
export function filterCounts(todos, today, scope = {}, uid = '') {
  todos = todos.filter(t => matchesScope(t, scope));
  const live = todos.filter(t => !isTrashed(t));
  const ctx = { today, uid };
  const out = {};
  for (const [key, fn] of Object.entries(FILTERS)) {
    if (key === 'trash') { out.trash = todos.filter(isTrashed).length; continue; }
    out[key] = live.filter(t => fn(t, ctx) && (key === 'done' || !isDone(t))).length;
  }
  return out;
}

export function matchesQuery(todo, q) {
  if (!q) return true;
  // '#업무'처럼 검색하면 태그만 찾는다
  if (q.startsWith('#') && q.length > 1) {
    const tq = q.slice(1);
    return tagsOf(todo).some(t => t.toLowerCase().includes(tq));
  }
  return (todo.title || '').toLowerCase().includes(q) ||
         (todo.notes || '').toLowerCase().includes(q) ||
         (todo.project || '').toLowerCase().includes(q) ||
         tagsOf(todo).some(t => t.toLowerCase().includes(q)) ||
         subtaskList(todo).some(s => s.title.toLowerCase().includes(q));
}

// ── 담당자 (3차) ──
// 이름 첫 글자 (원형 아이콘용)
export function initialOf(name) {
  const s = String(name || '').trim();
  return s ? s[0].toUpperCase() : '?';
}

// ── 마감 알림 (2차) ──
// kind: 'eve'(내일 마감) | 'today'(오늘 마감) | 'overdue'(지남). 완료·휴지통 제외
export function dueReminders(todos, today) {
  const out = [];
  for (const t of todos) {
    if (isDone(t) || isTrashed(t) || !t.dueDate) continue;
    const { kind, days } = dueInfo(t.dueDate, today);
    if (kind === 'overdue')    out.push({ todo: t, kind: 'overdue', days });
    else if (kind === 'today') out.push({ todo: t, kind: 'today', days });
    else if (days === 1)       out.push({ todo: t, kind: 'eve', days });
  }
  const order = { overdue: 0, today: 1, eve: 2 };
  return out.sort((a, b) => order[a.kind] - order[b.kind]);
}

// ── 반복 (2차) ──
// 편집 화면 선택지 ↔ 저장 형식 { freq, interval }
export const RECURRENCE_OPTIONS = [
  { key: '',         label: '반복 안 함', value: null },
  { key: 'daily',    label: '매일',       value: { freq: 'daily',    interval: 1 } },
  { key: 'weekdays', label: '평일(월~금)', value: { freq: 'weekdays', interval: 1 } },
  { key: 'weekly',   label: '매주',       value: { freq: 'weekly',   interval: 1 } },
  { key: 'biweekly', label: '2주마다',    value: { freq: 'weekly',   interval: 2 } },
  { key: 'monthly',  label: '매월',       value: { freq: 'monthly',  interval: 1 } },
];

export function recurrenceKey(rec) {
  if (!rec || !rec.freq) return '';
  const hit = RECURRENCE_OPTIONS.find(o => o.value && o.value.freq === rec.freq && o.value.interval === (rec.interval || 1));
  return hit ? hit.key : 'custom';
}

export function recurrenceLabel(rec) {
  if (!rec || !rec.freq) return '';
  const key = recurrenceKey(rec);
  if (key !== 'custom') return RECURRENCE_OPTIONS.find(o => o.key === key).label;
  const unit = { daily: '일', weekly: '주', monthly: '개월', weekdays: '평일' }[rec.freq] || '';
  return `${rec.interval}${unit}마다`;
}

// ── 태그·프로젝트 (2차) ──
export const TAG_LIMIT = 10;
export const TAG_MAX = 20;
export const PROJECT_MAX = 30;

// Firebase는 배열을 객체({0:'a',1:'b'})로 돌려줄 수 있어 둘 다 처리
export function tagsOf(todo) {
  const t = todo && todo.tags;
  if (!t) return [];
  return (Array.isArray(t) ? t : Object.values(t)).filter(x => typeof x === 'string' && x);
}

export function normalizeTag(raw) {
  return String(raw || '').trim().replace(/^#+/, '').trim().slice(0, TAG_MAX);
}

// 사용 빈도순 (같으면 가나다순)
function rankByUse(values) {
  const count = new Map();
  values.forEach(v => count.set(v, (count.get(v) || 0) + 1));
  return [...count.keys()].sort((a, b) => (count.get(b) - count.get(a)) || a.localeCompare(b, 'ko'));
}

export function allTags(todos) {
  return rankByUse(todos.filter(t => !isTrashed(t)).flatMap(tagsOf));
}

export function allProjects(todos) {
  return rankByUse(todos.filter(t => !isTrashed(t) && t.project).map(t => t.project));
}

// 프로젝트·태그 범위 (필터 탭과 함께 적용). project: '' = 전체, '__none__' = 프로젝트 없음
export const NO_PROJECT = '__none__';
export function matchesScope(todo, { project = '', tag = '' } = {}) {
  if (project === NO_PROJECT && todo.project) return false;
  if (project && project !== NO_PROJECT && todo.project !== project) return false;
  if (tag && !tagsOf(todo).includes(tag)) return false;
  return true;
}

// ── 하위 할일 ──
// 저장 형식: subtasks = { [id]: { title, done, order } } (Firebase는 배열보다 맵이 안전)
export const SUBTASK_LIMIT = 100;
export const SUBTASK_TITLE_MAX = 200;

export function subtaskList(todo) {
  const map = (todo && todo.subtasks) || {};
  return Object.entries(map)
    .map(([id, s]) => ({ id, title: s.title || '', done: !!s.done, order: Number(s.order) || 0 }))
    .sort((a, b) => a.order - b.order);
}

// 배열 → 저장 형식 (순서는 배열 순서로 다시 매김). 비어 있으면 null(필드 삭제)
export function subtaskMap(list) {
  if (!list.length) return null;
  const map = {};
  list.forEach((s, i) => { map[s.id] = { title: s.title, done: !!s.done, order: i }; });
  return map;
}

export function progressOf(todo) {
  const list = subtaskList(todo);
  const done = list.filter(s => s.done).length;
  return { done, total: list.length, pct: list.length ? Math.round((done / list.length) * 100) : 0 };
}

export function newSubtaskId() {
  return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
}

// 메모에서 번호·글머리·체크박스 목록 줄만 뽑는다
// 예: "1. 자료 조사", "2) 초안", "- 검토", "* 공유", "• 보고", "[ ] 회의", "□ 정리"
export function parseListItems(text) {
  const re = /^\s*(?:\d+[.)]|[-*•]|\[[ xX]?\]|[□☐])\s+(.+?)\s*$/;
  return (text || '').split('\n')
    .map(line => { const m = line.match(re); return m ? m[1].slice(0, SUBTASK_TITLE_MAX) : null; })
    .filter(Boolean);
}

// 상태 정렬 순위: 대기·진행 → 보류(막힌 일) → 완료
const STATUS_RANK = { todo: 0, doing: 0, hold: 1, done: 2 };

// 정렬: 상태 순위 → 중요 먼저 → 마감일 빠른 순(없으면 뒤) → 최근 생성 순
export function compareTodos(a, b) {
  const ar = STATUS_RANK[statusOf(a)], br = STATUS_RANK[statusOf(b)];
  if (ar !== br) return ar - br;
  if (!!a.important !== !!b.important) return a.important ? -1 : 1;
  if (a.dueDate !== b.dueDate) {
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate.localeCompare(b.dueDate);
  }
  return (b.createdAt || '').localeCompare(a.createdAt || '');
}

export function selectVisible(todos, { query = '', filter = 'all', today, scope = {}, uid = '' }) {
  const q   = query.trim().toLowerCase();
  const fn  = FILTERS[filter] || FILTERS.all;
  const ctx = { today, uid };
  const inTrash = filter === 'trash';
  const list = todos
    .filter(t => (inTrash ? isTrashed(t) : !isTrashed(t)))
    .filter(t => matchesScope(t, scope))
    .filter(t => matchesQuery(t, q))
    .filter(t => fn(t, ctx));
  // 휴지통은 최근에 지운 순, 나머지는 일반 정렬
  return inTrash
    ? list.sort((a, b) => (b.deletedAt || '').localeCompare(a.deletedAt || ''))
    : list.sort(compareTodos);
}

// 목록 상단 요약 숫자 (휴지통 제외 전체 기준)
export function summarize(todos) {
  const live = todos.filter(t => !isTrashed(t));
  return {
    undone:    live.filter(t => !isDone(t)).length,
    important: live.filter(t => t.important && !isDone(t)).length,
    doing:     live.filter(t => statusOf(t) === 'doing').length,
    hold:      live.filter(t => statusOf(t) === 'hold').length,
  };
}

export function countOverdue(todos, today) {
  return todos.filter(t => isOverdue(t, today)).length;
}

// 목록을 진행 중(완료 아님)과 완료로 나눈다 — 정렬 순서는 유지
export function splitByDone(list) {
  const active = [], done = [];
  for (const t of list) (isDone(t) ? done : active).push(t);
  return { active, done };
}

// 마감일 배지 색상 규칙 (목록·편집 화면 공통)
// 지남=빨강 / 오늘=노랑 / 1~3일=주황 / 그 이후=회색 / 완료=초록
export function dueBadgeClass(todo, today) {
  if (isDone(todo)) return 'due-done';
  const { kind } = dueInfo(todo.dueDate, today);
  if (kind === 'overdue') return 'due-overdue';
  if (kind === 'today')   return 'due-today';
  if (kind === 'soon')    return 'due-soon';
  return '';
}

// 지연 여부 (완료·휴지통 제외)
export function isOverdue(todo, today) {
  return !isDone(todo) && !isTrashed(todo) && dueInfo(todo.dueDate, today).kind === 'overdue';
}
