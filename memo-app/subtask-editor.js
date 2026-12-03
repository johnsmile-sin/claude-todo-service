// 편집 화면의 하위 할일 체크리스트
// - 체크·추가·삭제는 바로 저장, 제목 입력은 0.4초 모아서 저장
// - 저장은 store.mutate(화면 먼저 반영, 실패 시 되돌림)로 하고, 요청 순서가 섞이지 않도록 한 줄로 세운다

import * as store from './store.js';
import {
  subtaskList, subtaskMap, newSubtaskId, parseListItems, SUBTASK_LIMIT, SUBTASK_TITLE_MAX,
} from './todo-model.js';
import { showToast } from './toast.js';
import { api } from './api.js';

const wrap      = document.getElementById('subtaskWrap');
const listEl    = document.getElementById('subtaskList');
const newInput  = document.getElementById('subtaskNew');
const hint      = document.getElementById('subtaskHint');
const progWrap  = document.getElementById('subtaskProgress');
const progBar   = document.getElementById('subtaskProgressBar');
const progText  = document.getElementById('subtaskProgressText');
const btnImport = document.getElementById('btnImportSubtasks');
const btnAi     = document.getElementById('btnAiSubtasks');
const aiPanel   = document.getElementById('aiPanel');
let aiEnabled   = false;
let aiRequest   = 0;   // 진행 중인 AI 요청 번호 (다른 할일로 옮기면 이전 결과 버림)
let getTitle    = () => '';

let todoId  = null;   // 편집 중인 할일 (null = 아직 서버에 없는 새 할일)
let items   = [];     // [{ id, title, done }]
let timer   = null;
let pending = null;   // { id, map } — 0.4초 대기 중인 저장
let chain   = Promise.resolve();
let getNotes = () => '';

export function init({ notesGetter, titleGetter }) {
  getNotes = notesGetter;
  if (titleGetter) getTitle = titleGetter;

  // 서버에 AI 키가 있을 때만 버튼을 보인다
  btnAi.addEventListener('click', aiExtract);
  api.ai.status().then(r => {
    aiEnabled = !!(r && r.enabled);
    btnAi.classList.toggle('hidden', !aiEnabled);
  }).catch(() => {});

  newInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      const title = newInput.value.trim();
      if (title) { add(title, items.length); newInput.value = ''; }
    }
  });
  btnImport.addEventListener('click', importFromNotes);
}

// 할일을 열 때 (todo=null이면 새 할일)
export function open(todo) {
  flush();
  closeAiPanel();
  todoId = todo ? todo.id : null;
  items  = todo ? subtaskList(todo).map(({ id, title, done }) => ({ id, title, done })) : [];
  render();
}

// 새 할일이 서버에 만들어지면 하위 할일 입력을 켠다 (목록은 비어 있는 상태 그대로)
export function attach(todo) {
  if (todoId || !todo) return;
  todoId = todo.id;
  render();
}

// 보낸 저장이 모두 끝날 때까지 (공간 전환 전)
export function idle() { flush(); return chain; }

// 다른 할일로 이동하기 전: 대기 중인 저장을 바로 보낸다
export function flush() {
  if (!pending) return;
  clearTimeout(timer);
  const p = pending;
  pending = null;
  enqueue(p.id, p.map);
}

function enqueue(id, map) {
  chain = chain.then(async () => {
    const ok = await store.mutate(id, { subtasks: map });
    if (!ok && todoId === id) {
      // 실패하면 서버 기준(되돌려진 값)으로 다시 그린다
      const t = store.getTodo(id);
      items = t ? subtaskList(t).map(({ id: sid, title, done }) => ({ id: sid, title, done })) : [];
      render();
    }
  });
}

function save({ debounce = false } = {}) {
  if (!todoId) return;
  // 제목이 빈 항목은 저장하지 않는다 (입력 중일 수 있으므로 화면에서는 유지)
  const map = subtaskMap(items.filter(s => s.title.trim()));
  pending = { id: todoId, map };
  clearTimeout(timer);
  if (debounce) timer = setTimeout(flush, 400);
  else flush();
  updateProgress();
}

function add(title, index, { focus = false } = {}) {
  if (!todoId) return;
  if (items.length >= SUBTASK_LIMIT) {
    showToast(`하위 할일은 ${SUBTASK_LIMIT}개까지 추가할 수 있어요`, { type: 'error' });
    return;
  }
  const item = { id: newSubtaskId(), title: title.slice(0, SUBTASK_TITLE_MAX), done: false };
  items.splice(index, 0, item);
  render();
  save();
  if (focus) listEl.querySelector(`[data-id="${item.id}"] .subtask-title`)?.focus();
  else newInput.focus();
}

function remove(id, { focusPrev = false } = {}) {
  const idx = items.findIndex(s => s.id === id);
  if (idx < 0) return;
  items.splice(idx, 1);
  render();
  save();
  if (focusPrev) {
    const prev = items[idx - 1];
    const el = prev ? listEl.querySelector(`[data-id="${prev.id}"] .subtask-title`) : newInput;
    el?.focus();
  }
}

function importFromNotes() {
  if (!todoId) return;
  const existing = new Set(items.map(s => s.title.trim()));
  const found = parseListItems(getNotes()).filter(t => !existing.has(t.trim()));
  if (!found.length) {
    showToast('메모에서 가져올 번호·글머리 목록이 없어요');
    return;
  }
  const room = SUBTASK_LIMIT - items.length;
  const added = found.slice(0, room);
  added.forEach(title => items.push({ id: newSubtaskId(), title, done: false }));
  render();
  save();
  showToast(`메모에서 ${added.length}개를 하위 할일로 가져왔어요`);
}

// ── AI 추출 (3차-2) ──
async function aiExtract() {
  if (!todoId) return;
  const notes = getNotes();
  if (!notes.trim()) {
    showToast('메모에 할 일을 먼저 적어 주세요. AI가 메모를 읽고 하위 할일을 찾아 줘요');
    return;
  }
  const id = todoId;
  const req = ++aiRequest;
  btnAi.disabled = true;
  aiPanel.classList.remove('hidden');
  aiPanel.innerHTML = '<p class="ai-loading">✨ AI가 메모를 읽고 있어요…</p>';

  let res;
  try {
    res = await api.ai.subtasks(getTitle(), notes, items.map(s => s.title).filter(Boolean));
  } catch {
    res = null;
  } finally {
    btnAi.disabled = false;
  }
  if (req !== aiRequest || todoId !== id) return; // 그새 다른 할일로 옮겼으면 버림

  if (!res || !Array.isArray(res.subtasks)) {
    closeAiPanel();
    showToast(res?.message || 'AI 추출에 실패했어요. 다시 시도해 주세요', { type: 'error' });
    return;
  }
  if (!res.subtasks.length) {
    closeAiPanel();
    showToast('메모에서 새로 추가할 하위 할일을 찾지 못했어요');
    return;
  }
  renderAiPanel(res.subtasks);
}

function renderAiPanel(suggestions) {
  aiPanel.innerHTML = `
    <div class="ai-head">✨ AI 추천 ${suggestions.length}개 <small>추가할 항목을 고르세요</small></div>
    <ul class="ai-list">
      ${suggestions.map((s, i) => `
        <li><label><input type="checkbox" checked data-i="${i}"> <span>${escapeHtml(s)}</span></label></li>`).join('')}
    </ul>
    <div class="ai-actions">
      <button type="button" class="btn-link" data-act="cancel">닫기</button>
      <button type="button" class="btn-primary btn-sm" data-act="add">선택한 항목 추가</button>
    </div>`;
  aiPanel.querySelector('[data-act="cancel"]').addEventListener('click', closeAiPanel);
  aiPanel.querySelector('[data-act="add"]').addEventListener('click', () => {
    const picked = [...aiPanel.querySelectorAll('input[type="checkbox"]:checked')].map(cb => suggestions[Number(cb.dataset.i)]);
    closeAiPanel();
    if (!picked.length) return;
    const room = SUBTASK_LIMIT - items.length;
    const added = picked.slice(0, room);
    added.forEach(title => items.push({ id: newSubtaskId(), title: title.slice(0, SUBTASK_TITLE_MAX), done: false }));
    render();
    save();
    showToast(`AI 추천 ${added.length}개를 하위 할일로 추가했어요`);
  });
  aiPanel.querySelector('[data-act="add"]').focus();
}

function closeAiPanel() {
  aiRequest++;
  aiPanel.classList.add('hidden');
  aiPanel.innerHTML = '';
}

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function updateProgress() {
  const saved = items.filter(s => s.title.trim());
  const total = saved.length;
  const done  = saved.filter(s => s.done).length;
  const pct   = total ? Math.round((done / total) * 100) : 0;
  progWrap.classList.toggle('hidden', total === 0);
  progBar.style.width = `${pct}%`;
  progWrap.setAttribute('aria-valuenow', String(pct));
  progText.textContent = total ? `${done}/${total} · ${pct}%` : '';
}

let rendering = false;

function render() {
  rendering = true;
  try { renderInner(); } finally { rendering = false; }
}

function renderInner() {
  const enabled = !!todoId;
  wrap.classList.toggle('disabled', !enabled);
  newInput.disabled  = !enabled;
  btnImport.disabled = !enabled;
  btnAi.disabled     = !enabled;
  hint.classList.toggle('hidden', enabled);
  listEl.innerHTML = '';

  items.forEach((s) => {
    const li = document.createElement('li');
    li.className = 'subtask-item' + (s.done ? ' done' : '');
    li.dataset.id = s.id;

    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.className = 'subtask-check';
    cb.checked = s.done;
    cb.setAttribute('aria-label', '하위 할일 완료');
    cb.addEventListener('change', () => {
      s.done = cb.checked;
      li.classList.toggle('done', s.done);
      save();
    });

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'subtask-title';
    input.value = s.title;
    input.maxLength = SUBTASK_TITLE_MAX;
    input.setAttribute('aria-label', '하위 할일 제목');
    input.addEventListener('input', () => { s.title = input.value; save({ debounce: true }); });
    input.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        add('', items.indexOf(s) + 1, { focus: true });
      } else if (e.key === 'Backspace' && input.value === '') {
        e.preventDefault();
        remove(s.id, { focusPrev: true });
      }
    });
    // 제목을 비운 채 나가면 삭제
    // (다시 그리는 중 입력칸이 사라지며 생기는 blur는 무시)
    input.addEventListener('blur', () => {
      if (rendering) return;
      if (!input.value.trim() && items.includes(s)) setTimeout(() => { if (!s.title.trim()) remove(s.id); }, 0);
    });

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'subtask-del';
    del.textContent = '×';
    del.setAttribute('aria-label', '하위 할일 삭제');
    del.addEventListener('click', () => remove(s.id));

    li.append(cb, input, del);
    listEl.appendChild(li);
  });

  updateProgress();
}
