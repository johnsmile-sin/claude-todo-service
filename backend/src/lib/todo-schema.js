// 할일 데이터 구조(스키마) 정의 · 이전(마이그레이션) · 입력 검증
// DB 호출 없이 순수 함수로만 구성 — backend/test/todo-schema.test.js 에서 검증

const SCHEMA_VERSION = 2;

// 상태 단계: 대기 / 진행 / 보류 / 완료
const STATUSES = ['todo', 'doing', 'hold', 'done'];
// 완료를 풀 때 돌아갈 수 있는 상태 (대기는 기본값이라 따로 기억하지 않는다)
const REOPEN_STATUSES = ['doing', 'hold'];

const TRASH_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const LIMITS = {
  title:        200,
  notes:        20000,
  subtasks:     100,
  subtaskTitle: 200,
  tags:         10,
  tag:          20,
  project:      30,
};

// ── 이전 ──
// schemaVersion 2 미만인 할일에 새 필드를 채울 패치를 만든다. 이전이 필요 없으면 null.
// - done=true  → status 'done', completedAt = 기존 completedAt || updatedAt || createdAt
// - done=false → status 'todo'
// - '진행'·'보류'는 이전으로 생기지 않는다 (사용자가 직접 바꿀 때만)
// - done 필드는 지우지 않는다 (전환 기간 동안 예전 화면 호환 + 되돌리기용)
function buildMigrationPatch(todo) {
  if (!todo || (todo.schemaVersion || 0) >= SCHEMA_VERSION) return null;

  const patch = { schemaVersion: SCHEMA_VERSION };
  if (!STATUSES.includes(todo.status)) {
    patch.status = todo.done ? 'done' : 'todo';
  }
  const status = patch.status || todo.status;
  // status와 done이 어긋나 있으면 status 기준으로 맞춘다
  // (새 화면이 예전 서버에 status만 저장한 경우 등)
  if (todo.done !== (status === 'done') && 'done' in todo) {
    patch.done = status === 'done';
  }
  if (status === 'done' && !todo.completedAt) {
    patch.completedAt = todo.updatedAt || todo.createdAt || null;
  }
  return patch;
}

// ── 휴지통 ──
function isTrashExpired(todo, now = Date.now()) {
  if (!todo || !todo.deletedAt) return false;
  const t = Date.parse(todo.deletedAt);
  return Number.isFinite(t) && now - t > TRASH_RETENTION_DAYS * DAY_MS;
}

// ── 입력 검증 ──
class ValidationError extends Error {}

const isDateKey = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const isIsoTime = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));

function checkString(name, v, max) {
  if (typeof v !== 'string') throw new ValidationError(`${name}은(는) 문자열이어야 합니다`);
  if (v.length > max) throw new ValidationError(`${name}은(는) ${max}자 이하여야 합니다`);
  return v;
}

function checkSubtasks(v) {
  if (v === null) return null; // 하위 할일 전체 삭제
  if (typeof v !== 'object' || Array.isArray(v)) throw new ValidationError('subtasks 형식이 올바르지 않습니다');
  const entries = Object.entries(v);
  if (entries.length > LIMITS.subtasks) throw new ValidationError(`하위 할일은 ${LIMITS.subtasks}개까지 가능합니다`);

  const out = {};
  for (const [key, st] of entries) {
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(key)) throw new ValidationError('하위 할일 ID가 올바르지 않습니다');
    if (!st || typeof st !== 'object') throw new ValidationError('하위 할일 형식이 올바르지 않습니다');
    out[key] = {
      title: checkString('하위 할일 제목', st.title ?? '', LIMITS.subtaskTitle),
      done:  st.done === true,
      order: Number.isFinite(st.order) ? st.order : 0,
    };
  }
  return out;
}

// ── 태그·프로젝트 (2차) ──
// 태그: 문자열 배열 (최대 10개, 각 20자, 앞의 '#' 제거, 중복 제거). 빈 배열이면 null(필드 삭제)
function checkTags(v) {
  if (v === null) return null;
  if (!Array.isArray(v)) throw new ValidationError('tags는 배열이어야 합니다');
  const out = [];
  for (const raw of v) {
    if (typeof raw !== 'string') throw new ValidationError('태그는 문자열이어야 합니다');
    const tag = raw.trim().replace(/^#+/, '').trim();
    if (!tag) continue;
    if (tag.length > LIMITS.tag) throw new ValidationError(`태그는 ${LIMITS.tag}자 이하여야 합니다`);
    if (!out.includes(tag)) out.push(tag);
  }
  if (out.length > LIMITS.tags) throw new ValidationError(`태그는 ${LIMITS.tags}개까지 가능합니다`);
  return out.length ? out : null;
}

// ── 반복 (2차) ──
// recurrence = { freq: 'daily'|'weekdays'|'weekly'|'monthly', interval: 1~30 } 또는 null(반복 해제)
const FREQS = ['daily', 'weekdays', 'weekly', 'monthly'];

function checkRecurrence(v) {
  if (v === null) return null;
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ValidationError('recurrence 형식이 올바르지 않습니다');
  if (!FREQS.includes(v.freq)) throw new ValidationError(`반복 주기는 ${FREQS.join('/')} 중 하나여야 합니다`);
  const interval = v.interval === undefined ? 1 : v.interval;
  if (!Number.isInteger(interval) || interval < 1 || interval > 30) throw new ValidationError('반복 간격은 1~30 사이여야 합니다');
  return { freq: v.freq, interval: v.freq === 'weekdays' ? 1 : interval };
}

// 날짜 키 계산 (UTC 기준 연산 — 날짜만 다루므로 시간대 영향 없음)
const keyToUTC = (k) => { const [y, m, d] = k.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const utcToKey = (dt) => dt.toISOString().slice(0, 10);

// 사용자 시간대(한국, UTC+9) 기준 오늘
function todayKeyKST(now = new Date()) {
  return utcToKey(new Date(now.getTime() + 9 * 3600 * 1000));
}

function addRecurrence(key, { freq, interval }) {
  const d = keyToUTC(key);
  if (freq === 'daily') {
    d.setUTCDate(d.getUTCDate() + interval);
  } else if (freq === 'weekdays') {
    do { d.setUTCDate(d.getUTCDate() + 1); } while ([0, 6].includes(d.getUTCDay()));
  } else if (freq === 'weekly') {
    d.setUTCDate(d.getUTCDate() + 7 * interval);
  } else if (freq === 'monthly') {
    // 31일 → 다음 달 말일처럼, 없는 날짜는 그 달 마지막 날로
    const day = d.getUTCDate();
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() + interval);
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    d.setUTCDate(Math.min(day, last));
  }
  return utcToKey(d);
}

// 다음 회차 마감일: 기준일(마감일, 없으면 오늘)에서 한 주기 뒤.
// 오래 밀린 반복 할일이면 오늘 이후가 될 때까지 건너뛴다.
function nextDueDate(dueKey, recurrence, now = new Date()) {
  const today = todayKeyKST(now);
  let next = addRecurrence(dueKey || today, recurrence);
  for (let i = 0; next < today && i < 1000; i++) next = addRecurrence(next, recurrence);
  return next;
}

// 완료된 반복 할일에서 다음 회차 할일을 만든다 (하위 할일은 체크 해제해서 복사)
function buildNextInstance(todo, { authorId }, now = new Date()) {
  const next = newTodo({ authorName: todo.authorName, authorId }, now);
  next.title      = todo.title || '';
  next.notes      = todo.notes || '';
  next.important  = !!todo.important;
  next.dueDate    = nextDueDate(todo.dueDate, todo.recurrence, now);
  next.recurrence = todo.recurrence;
  if (todo.tags)    next.tags = todo.tags;
  if (todo.project) next.project = todo.project;
  if (todo.subtasks) {
    next.subtasks = {};
    for (const [id, s] of Object.entries(todo.subtasks)) next.subtasks[id] = { ...s, done: false };
  }
  return next;
}

// 클라이언트가 보낸 수정 내용을 검증하고, 서버가 관리하는 값(done/completedAt/updatedAt)을 맞춰 넣는다.
// current: DB의 현재 할일 (completedAt 유지 판단용), now: 테스트용 시각 주입
function validateUpdate(body, current = {}, now = new Date()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ValidationError('요청 형식이 올바르지 않습니다');
  }

  const allowed = ['title', 'notes', 'dueDate', 'important', 'done', 'status', 'subtasks', 'deletedAt',
                   'tags', 'project', 'recurrence'];
  const unknown = Object.keys(body).filter(k => !allowed.includes(k));
  if (unknown.length) throw new ValidationError(`수정할 수 없는 항목입니다: ${unknown.join(', ')}`);

  const out = {};
  if ('title' in body)   out.title = checkString('제목', body.title, LIMITS.title);
  if ('notes' in body)   out.notes = checkString('메모', body.notes, LIMITS.notes);
  if ('dueDate' in body) {
    if (body.dueDate !== '' && !isDateKey(body.dueDate)) throw new ValidationError('마감일 형식은 YYYY-MM-DD 입니다');
    out.dueDate = body.dueDate;
  }
  if ('important' in body) {
    if (typeof body.important !== 'boolean') throw new ValidationError('important는 true/false 여야 합니다');
    out.important = body.important;
  }
  if ('subtasks' in body)  out.subtasks = checkSubtasks(body.subtasks);
  if ('tags' in body)      out.tags = checkTags(body.tags);
  if ('project' in body) {
    if (body.project !== null && typeof body.project !== 'string') throw new ValidationError('프로젝트는 문자열이어야 합니다');
    const p = (body.project || '').trim();
    if (p.length > LIMITS.project) throw new ValidationError(`프로젝트 이름은 ${LIMITS.project}자 이하여야 합니다`);
    out.project = p || null;
  }
  if ('recurrence' in body) out.recurrence = checkRecurrence(body.recurrence);
  if ('deletedAt' in body) {
    if (body.deletedAt !== null && !isIsoTime(body.deletedAt)) throw new ValidationError('deletedAt 형식이 올바르지 않습니다');
    out.deletedAt = body.deletedAt; // null이면 휴지통에서 복원
  }

  // 상태 ↔ done 동기화 (전환 기간 동안 두 값을 항상 맞춘다)
  let status;
  if ('status' in body) {
    if (!STATUSES.includes(body.status)) throw new ValidationError(`status는 ${STATUSES.join('/')} 중 하나여야 합니다`);
    status = body.status;
  } else if ('done' in body) {
    // 예전 화면은 done만 보낸다
    if (typeof body.done !== 'boolean') throw new ValidationError('done은 true/false 여야 합니다');
    status = body.done ? 'done' : 'todo';
  }
  if (status) {
    out.status = status;
    out.done   = status === 'done';
    if (status === 'done') {
      out.completedAt = current.status === 'done' && current.completedAt ? current.completedAt : now.toISOString();
      // 완료 직전 상태(진행·보류)를 기억 → 체크를 풀면 그 상태로 돌아간다 (대기였으면 기억할 필요 없음)
      if (current.status !== 'done') out.reopenStatus = REOPEN_STATUSES.includes(current.status) ? current.status : null;
    } else {
      out.completedAt  = null; // RTDB에서 null은 필드 삭제
      out.reopenStatus = null;
    }
  }

  out.updatedAt = now.toISOString();
  return out;
}

function newTodo({ authorName, authorId }, now = new Date()) {
  const iso = now.toISOString();
  return {
    title:      '',
    dueDate:    '',
    notes:      '',
    done:       false,
    status:     'todo',
    important:  false,
    authorName: typeof authorName === 'string' ? authorName.slice(0, 100) : '',
    authorId,
    schemaVersion: SCHEMA_VERSION,
    createdAt:  iso,
    updatedAt:  iso,
  };
}

module.exports = {
  SCHEMA_VERSION,
  STATUSES,
  TRASH_RETENTION_DAYS,
  ValidationError,
  buildMigrationPatch,
  isTrashExpired,
  validateUpdate,
  newTodo,
  nextDueDate,
  buildNextInstance,
  todayKeyKST,
};
