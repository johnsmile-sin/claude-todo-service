// 할일 상태 저장소
// - mutate: 화면 먼저 반영 → 서버 저장 → 실패 시 되돌림 (+ 실행 취소 기록)
// - track: 저장 중인 할일 표시 → 5초 갱신이 저장 중인 값을 덮어쓰지 않도록

import { api } from './api.js';

let todos = [];
const pending   = new Map();  // id → 진행 중인 서버 요청 수
const listeners = new Set();
const undoStack = [];         // { label, revert }
const UNDO_LIMIT = 20;
let errorHandler = (msg) => console.error(msg);
let spawnHandler = () => {};  // 반복 할일 완료로 서버가 다음 회차를 만들었을 때

// 서버가 받는 필드와, 값이 없을 때 되돌릴 기본값
const FIELD_DEFAULTS = {
  title: '', notes: '', dueDate: '', important: false,
  status: 'todo', subtasks: null, deletedAt: null,
  tags: null, project: null, recurrence: null, assigneeId: null,
};

// ── 구독 ──
export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() { listeners.forEach(fn => fn()); }
export function setErrorHandler(fn) { errorHandler = fn; }
export function setSpawnHandler(fn) { spawnHandler = fn; }

// ── 조회 ──
export function getTodos() { return todos; }
export function getTodo(id) { return todos.find(t => t.id === id); }
export function isPending(id) { return pending.has(id); }

// ── 로컬 변경 ──
export function addLocal(todo) {
  if (!getTodo(todo.id)) todos.unshift(todo);
  emit();
}
export function removeLocal(id) {
  todos = todos.filter(t => t.id !== id);
  emit();
}
export function patchLocal(id, fields) {
  const t = getTodo(id);
  if (t) { Object.assign(t, fields); emit(); }
}

// ── 서버 목록 반영 (C6) ──
// 저장 중(pending)이거나 편집 중(keepLocal)인 할일은 로컬 값을 유지한다.
// 로컬에서 지웠는데 삭제 요청이 아직 진행 중이면 다시 살아나지 않게 한다.
export function replaceFromServer(list, { keepLocal = new Set() } = {}) {
  const local = new Map(todos.map(t => [t.id, t]));
  const next = [];
  for (const s of list) {
    const hold = pending.has(s.id) || keepLocal.has(s.id);
    if (!hold) { next.push(s); continue; }
    if (local.has(s.id)) next.push(local.get(s.id));
  }
  // 서버 목록에 아직 없는 새 할일(생성 직후)도 저장 중이면 유지
  for (const t of todos) {
    if ((pending.has(t.id) || keepLocal.has(t.id)) && !next.some(n => n.id === t.id)) next.push(t);
  }
  todos = next;
  emit();
}

// ── 서버 요청 추적 ──
const inflight = new Set();

export async function track(id, promise) {
  pending.set(id, (pending.get(id) || 0) + 1);
  inflight.add(promise);
  try {
    return await promise;
  } finally {
    inflight.delete(promise);
    const n = pending.get(id) - 1;
    if (n > 0) pending.set(id, n); else pending.delete(id);
  }
}

// 진행 중인 서버 요청이 모두 끝날 때까지 기다린다 (공간 전환 전)
export async function whenIdle() {
  while (inflight.size) await Promise.allSettled([...inflight]);
}

// 상태를 바꾸면 done/completedAt도 화면에서 바로 맞춘다 (서버 응답으로 최종 확정)
// prevStatus: 바꾸기 전 상태 — 완료로 바꿀 때 직전 상태(진행·보류)를 기억해 두면 체크를 풀 때 그 상태로 돌아간다
function applyDerived(todo, patch, prevStatus) {
  if ('status' in patch) {
    todo.done = patch.status === 'done';
    if (patch.status === 'done') {
      todo.completedAt = todo.completedAt || new Date().toISOString();
      if (prevStatus !== 'done') todo.reopenStatus = ['doing', 'hold'].includes(prevStatus) ? prevStatus : null;
    } else {
      todo.completedAt = null;
      todo.reopenStatus = null;
    }
  }
}

// ── 변경 (C4) ──
// 성공하면 true. undoLabel을 주면 실행 취소 기록을 남긴다.
export async function mutate(id, patch, { undoLabel } = {}) {
  const todo = getTodo(id);
  if (!todo) return false;

  // 되돌리기용 이전 값 (파생 필드 포함)
  const keys = [...Object.keys(patch), ...('status' in patch ? ['done', 'completedAt', 'reopenStatus'] : [])];
  const prev = {};
  for (const k of keys) prev[k] = todo[k];
  const prevStatus = todo.status || (todo.done ? 'done' : 'todo');

  Object.assign(todo, patch);
  applyDerived(todo, patch, prevStatus);
  emit();

  let res;
  try {
    res = await track(id, api.todos.update(id, patch));
  } catch {
    res = null;
  }

  if (!res || res.success !== true) {
    const current = getTodo(id);
    if (current) Object.assign(current, prev);
    emit();
    errorHandler(res?.message || '저장하지 못했습니다. 네트워크를 확인해 주세요');
    return false;
  }

  const current = getTodo(id);
  if (current && res.updates) Object.assign(current, res.updates);
  if (res.spawned && res.spawned.id && !getTodo(res.spawned.id)) {
    todos.unshift(res.spawned);
    spawnHandler(res.spawned);
  }

  if (undoLabel) {
    // 서버에 보낼 수 있는 필드만 이전 값으로 되돌린다
    const revertPatch = {};
    for (const k of Object.keys(patch)) {
      if (k in FIELD_DEFAULTS) revertPatch[k] = prev[k] ?? FIELD_DEFAULTS[k];
    }
    undoStack.push({ label: undoLabel, revert: () => mutate(id, revertPatch) });
    if (undoStack.length > UNDO_LIMIT) undoStack.shift();
  }

  emit();
  return true;
}

// ── 실행 취소 ──
export function canUndo() { return undoStack.length > 0; }
export function peekUndo() { return undoStack[undoStack.length - 1] || null; }
export async function undo() {
  const entry = undoStack.pop();
  if (!entry) return false;
  return entry.revert();
}
