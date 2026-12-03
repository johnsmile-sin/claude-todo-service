// 할일 데이터 구조(스키마) 정의 · 이전(마이그레이션) · 입력 검증
// DB 호출 없이 순수 함수로만 구성 — backend/test/todo-schema.test.js 에서 검증

const SCHEMA_VERSION = 2;

// 상태 단계: 대기 / 진행 / 보류 / 완료
const STATUSES = ['todo', 'doing', 'hold', 'done'];

const TRASH_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

const LIMITS = {
  title:        200,
  notes:        20000,
  subtasks:     100,
  subtaskTitle: 200,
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

// 클라이언트가 보낸 수정 내용을 검증하고, 서버가 관리하는 값(done/completedAt/updatedAt)을 맞춰 넣는다.
// current: DB의 현재 할일 (completedAt 유지 판단용), now: 테스트용 시각 주입
function validateUpdate(body, current = {}, now = new Date()) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ValidationError('요청 형식이 올바르지 않습니다');
  }

  const allowed = ['title', 'notes', 'dueDate', 'important', 'done', 'status', 'subtasks', 'deletedAt'];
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
    } else {
      out.completedAt = null; // RTDB에서 null은 필드 삭제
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
};
