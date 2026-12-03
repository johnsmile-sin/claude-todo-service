// 할일 앱 화면 — 화면 그리기와 사용자 입력 처리
// 데이터 계산: todo-model.js / 날짜: date-utils.js / 상태·저장: store.js / 알림: toast.js

import { api, clearToken } from './api.js';
import { todayKey, formatDueLabel, formatDday, formatDateShort } from './date-utils.js';
import {
  selectVisible, summarize, dueBadgeClass, displayTitle, firstLine, isDone,
  statusOf, splitByDone, STATUS_LABELS, countOverdue,
  FILTERS, FILTER_LABELS, FILTER_EMPTY, filterCounts, progressOf,
} from './todo-model.js';
import * as store from './store.js';
import { showToast } from './toast.js';
import * as subtasks from './subtask-editor.js';

// ── 화면 상태 ──
let currentId   = null;
let currentUser = null;
let saveTimer   = null;
let pendingSave = null;  // { s, fields } — 디바운스 대기 중인 저장
let session     = null;  // 편집 중인 할일 { id: string|null, creating: Promise|null } — id가 null이면 아직 서버에 없는 새 할일
let pendingDeleteId = null;
let pollTimer   = null;
let filterMode  = FILTERS[localStorage.getItem('filterMode')] ? localStorage.getItem('filterMode') : 'all'; // todo-model.js FILTERS의 키 (마지막 선택 기억)
let doneCollapsed = localStorage.getItem('doneCollapsed') !== 'false'; // 완료됨 섹션 접힘 (기본: 접힘)

// ── DOM ──
const loadingScreen = document.getElementById('loadingScreen');
const mainApp       = document.getElementById('mainApp');
const todoList      = document.getElementById('todoList');
const todoCount     = document.getElementById('todoCount');
const editorEmpty   = document.getElementById('editorEmpty');
const editorContent = document.getElementById('editorContent');
const titleInput    = document.getElementById('titleInput');
const titleInputMb  = document.getElementById('titleInputMobile');
const bodyInput     = document.getElementById('bodyInput');
const dateInput     = document.getElementById('dateInput');
const saveStatus    = document.getElementById('saveStatus');
const saveStatusMb  = document.getElementById('saveStatusMobile');
const charCount     = document.getElementById('charCount');
const lastModified  = document.getElementById('lastModified');
const searchInput   = document.getElementById('searchInput');
const deleteModal   = document.getElementById('deleteModal');
const userBadge     = document.getElementById('userBadge');
const btnImportant  = document.getElementById('btnImportant');
const btnImportantMb = document.getElementById('btnImportantMobile');
const statusGroup   = document.getElementById('statusGroup');
const statusHint    = document.getElementById('statusHint');
const statusBtns    = [...statusGroup.querySelectorAll('.status-btn')];
const dueHint       = document.getElementById('dueHint');

const showError = (msg) => showToast(msg, { type: 'error' });
store.setErrorHandler(showError);
store.subscribe(() => renderList());
subtasks.init({ notesGetter: () => bodyInput.value });

// ════════════════════════════════════════
//  초기화 — 토큰 확인 후 프로필·할일 로드
// ════════════════════════════════════════
async function init() {
  const token = localStorage.getItem('idToken');
  if (!token) {
    window.location.href = 'index.html';
    return;
  }

  try {
    const [profile, todoData] = await Promise.all([
      api.users.me(),
      api.todos.list(),
    ]);

    // 401 응답 시 api.js가 자동으로 index.html로 리다이렉트
    if (!profile || !todoData) return;

    // 서버 에러(500 등)는 { message } 객체로 오므로 빈 목록으로 숨기지 않고 표시
    if (!Array.isArray(todoData) || profile.message) {
      const msg = todoData.message || profile.message || '알 수 없는 응답';
      console.error('API 에러:', { profile, todoData });
      loadingScreen.innerHTML = `<p style="color:#fff;padding:20px;">데이터를 불러오지 못했습니다: ${escapeHtml(msg)}</p>`;
      return;
    }

    currentUser = {
      uid:   localStorage.getItem('uid') || '',
      name:  profile.name  || '',
      org:   profile.org   || '',
      email: profile.email || '',
    };

    userBadge.textContent = `${currentUser.org} · ${currentUser.name}(${currentUser.email})`;
    loadingScreen.classList.add('hidden');
    mainApp.classList.remove('hidden');

    store.replaceFromServer(todoData);
    startPolling();
  } catch (err) {
    console.error('초기화 실패:', err);
    loadingScreen.innerHTML = '<p style="color:#fff;padding:20px;">서버 연결 실패. 잠시 후 다시 시도해주세요.</p>';
  }
}

// ── 폴링: 5초마다 할일 목록 갱신 ──
// 편집 중(저장 대기)인 할일은 로컬 값을 유지한다 (store.replaceFromServer)
function startPolling() {
  pollTimer = setInterval(async () => {
    try {
      const data = await api.todos.list();
      if (Array.isArray(data)) {
        const keepLocal = new Set();
        if (pendingSave && pendingSave.s.id) keepLocal.add(pendingSave.s.id);
        store.replaceFromServer(data, { keepLocal });
      } else if (data) {
        console.error('할일 목록 갱신 실패:', data);
      }
    } catch (err) {
      console.error('할일 목록 갱신 실패:', err);
    }
  }, 5000);
}

function stopPolling() {
  if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
}

// ════════════════════════════════════════
//  이벤트 등록
// ════════════════════════════════════════
document.getElementById('btnLogout').addEventListener('click', async () => {
  stopPolling();
  await flushSave();
  await api.auth.logout();
  clearToken();
  window.location.href = 'index.html';
});

// ── 필터 탭 ──
const filterTabs = document.getElementById('filterTabs');
const filterBtns = {};
for (const key of Object.keys(FILTERS)) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'filter-tab' + (key === 'overdue' ? ' filter-overdue' : '');
  btn.dataset.filter = key;
  btn.addEventListener('click', () => setFilter(key));
  filterTabs.appendChild(btn);
  filterBtns[key] = btn;
}

function setFilter(mode) {
  filterMode = mode;
  localStorage.setItem('filterMode', mode);
  renderList();
  filterBtns[mode].scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// 탭 이름 + 개수 갱신 (renderList에서 호출)
function renderFilterTabs(today) {
  const counts = filterCounts(store.getTodos(), today);
  for (const [key, btn] of Object.entries(filterBtns)) {
    const on = key === filterMode;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
    const n = counts[key];
    btn.innerHTML = `${FILTER_LABELS[key]}${key !== 'all' && n > 0 ? ` <span class="filter-count">${n}</span>` : ''}`;
    btn.classList.toggle('has-alert', key === 'overdue' && n > 0);
  }
}

document.getElementById('btnNew').addEventListener('click', createTodo);
document.getElementById('btnNewFab').addEventListener('click', createTodo);
document.getElementById('btnDelete').addEventListener('click', onDeleteClick);
document.getElementById('btnDeleteMobile').addEventListener('click', onDeleteClick);
btnImportant.addEventListener('click', () => toggleImportant(currentId));
btnImportantMb.addEventListener('click', () => toggleImportant(currentId));
statusBtns.forEach(btn => btn.addEventListener('click', () => setStatus(currentId, btn.dataset.status)));
document.getElementById('btnBack').addEventListener('click', goBackToList);
document.getElementById('btnConfirm').addEventListener('click', confirmDelete);
document.getElementById('btnCancel').addEventListener('click', closeDeleteModal);
deleteModal.addEventListener('click', (e) => { if (e.target === deleteModal) closeDeleteModal(); });

titleInput.addEventListener('input', onEditorChange);
titleInputMb.addEventListener('input', onEditorChange);
bodyInput.addEventListener('input', onEditorChange);
dateInput.addEventListener('change', onEditorChange);
searchInput.addEventListener('input', () => renderList());

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'n') {
    e.preventDefault();
    if (currentUser) createTodo();
  }
  if (e.key === 'Escape' && isMobile()) goBackToList();
});

// ════════════════════════════════════════
//  화면 전환
// ════════════════════════════════════════
function isMobile() {
  return window.innerWidth <= 767;
}

function showEditor() {
  if (isMobile()) mainApp.classList.add('editor-open');
}

function goBackToList() {
  if (!mainApp.classList.contains('editor-open')) return;
  leaveSession();
  closeEditor();
  mainApp.classList.remove('editor-open');
}

function closeEditor() {
  session   = null;
  currentId = null;
  editorEmpty.classList.remove('hidden');
  editorContent.classList.add('hidden');
  renderList();
}

// ════════════════════════════════════════
//  편집 세션
//  새 할일은 내용이 처음 입력될 때 서버에 생성한다 (빈 할일이 쌓이지 않도록)
// ════════════════════════════════════════
function readEditor() {
  return {
    title:   (titleInput.value || titleInputMb.value).trim(),
    notes:   bodyInput.value,
    dueDate: dateInput.value,
  };
}

function isEmptyFields(f) {
  return !f.title && !f.notes.trim() && !f.dueDate;
}

// 편집 내용 저장. 성공하면 true
async function persist(s, fields) {
  if (!s.id) {
    if (isEmptyFields(fields)) return false;
    if (!s.creating) s.creating = api.todos.create(currentUser.name);
    const todo = await s.creating;
    if (!todo || !todo.id) {
      s.creating = null; // 다음 입력 때 다시 시도
      showError(todo?.message || '할일을 만들지 못했습니다');
      return false;
    }
    if (!s.id) {
      s.id = todo.id;
      store.addLocal({ ...todo });
      if (session === s) currentId = todo.id;
    }
  }

  let res;
  try {
    res = await store.track(s.id, api.todos.update(s.id, fields));
  } catch {
    res = null;
  }
  if (!res || res.success !== true) {
    showError(res?.message || '저장하지 못했습니다. 네트워크를 확인해 주세요');
    return false;
  }
  store.patchLocal(s.id, res.updates || fields);
  return true;
}

function flushSave() {
  if (!pendingSave) return Promise.resolve(true);
  clearTimeout(saveTimer);
  const p = pendingSave;
  pendingSave = null;
  return persist(p.s, p.fields);
}

// 다른 할일로 이동하기 전에 호출: 대기 중인 저장을 마치고,
// 내용이 비었으면 삭제, 제목만 비었으면 메모 첫 줄로 채운다
function leaveSession() {
  const s = session;
  if (!s) return;
  subtasks.flush();
  const fields = readEditor();
  // 하위 할일이 있으면 빈 할일로 보지 않는다
  const t = s.id ? store.getTodo(s.id) : null;
  const empty  = isEmptyFields(fields) && !(t && progressOf(t).total > 0);

  if (s.id && empty) store.removeLocal(s.id);

  flushSave().then(() => {
    if (!s.id) return;
    if (empty) {
      store.track(s.id, api.todos.delete(s.id));
    } else if (!fields.title && fields.notes.trim()) {
      persist(s, { ...fields, title: firstLine(fields.notes) });
    }
  });

  session = null;
}

function createTodo() {
  if (!currentUser) return;
  leaveSession();

  session   = { id: null, creating: null };
  currentId = null;

  editorEmpty.classList.add('hidden');
  editorContent.classList.remove('hidden');
  titleInput.value         = '';
  titleInputMb.value       = '';
  bodyInput.value          = '';
  dateInput.value          = '';
  charCount.textContent    = '0자';
  lastModified.textContent = '새 할일';
  setSaveStatus('');
  updateImportantButtons(false);
  updateStatusControl(null);
  updateDueHint();
  subtasks.open(null);

  renderList();
  showEditor();
  (isMobile() ? titleInputMb : titleInput).focus();
}

function openTodo(id) {
  if (session && session.id === id) { showEditor(); return; }
  const todo = store.getTodo(id);
  if (!todo) return;

  leaveSession();
  session   = { id, creating: null };
  currentId = id;
  setSaveStatus('');

  editorEmpty.classList.add('hidden');
  editorContent.classList.remove('hidden');
  titleInput.value   = todo.title   || '';
  titleInputMb.value = todo.title   || '';
  bodyInput.value    = todo.notes   || '';
  dateInput.value    = todo.dueDate || '';
  updateFooter(todo);
  updateImportantButtons(!!todo.important);
  updateStatusControl(todo);
  updateDueHint();
  subtasks.open(todo);

  renderList();
  showEditor();
}

function onEditorChange() {
  if (!session || !currentUser) return;

  const activeEl = document.activeElement;
  if (activeEl === titleInput)        titleInputMb.value = titleInput.value;
  else if (activeEl === titleInputMb) titleInput.value   = titleInputMb.value;

  const fields = readEditor();
  charCount.textContent = `${fields.notes.length}자`;
  updateDueHint();

  // 새 할일인데 아직 비어 있으면 저장하지 않음
  if (!session.id && isEmptyFields(fields)) {
    clearTimeout(saveTimer);
    pendingSave = null;
    setSaveStatus('');
    return;
  }

  setSaveStatus('저장 중...');
  // 저장 대상(s)을 지금 고정해 둔다 — 0.4초 안에 다른 할일로 옮겨도 엉뚱한 할일에 저장되지 않도록
  pendingSave = { s: session, fields };

  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const s  = pendingSave && pendingSave.s;
    const ok = await flushSave();
    if (s && session === s) {
      setSaveStatus(ok ? '저장됨' : '저장 실패');
      if (ok) lastModified.textContent = '방금 전';
      setTimeout(() => { if (session === s) setSaveStatus(''); }, ok ? 1500 : 4000);
    }
  }, 400);
}

// 편집 화면 날짜 옆 D-day 표시 (목록 배지와 같은 색 규칙)
function updateDueHint() {
  const key = dateInput.value;
  if (!key) {
    dueHint.className = 'due-badge hidden';
    dueHint.textContent = '';
    return;
  }
  const today = todayKey();
  const todo  = currentId ? store.getTodo(currentId) : null;
  const done  = todo ? isDone(todo) : false;
  dueHint.className   = `due-badge ${dueBadgeClass({ ...(todo || {}), dueDate: key, status: done ? 'done' : 'todo' }, today)}`;
  dueHint.textContent = done ? '완료' : formatDday(key, today);
}

function setSaveStatus(text) {
  saveStatus.textContent   = text;
  saveStatusMb.textContent = text;
}

function updateFooter(todo) {
  charCount.textContent    = `${(todo.notes || '').length}자`;
  lastModified.textContent = formatRelative(todo.updatedAt);
}

// ════════════════════════════════════════
//  할일 변경 (store.mutate: 화면 먼저 반영, 실패 시 되돌림)
// ════════════════════════════════════════
async function toggleImportant(id) {
  const todo = id && store.getTodo(id);
  if (!todo) return;
  const next = !todo.important;
  updateImportantButtons(next);
  const ok = await store.mutate(id, { important: next });
  if (!ok && currentId === id) updateImportantButtons(!next);
}

function updateImportantButtons(isImportant) {
  btnImportant.textContent   = isImportant ? '⭐ 중요' : '☆ 중요';
  btnImportantMb.textContent = isImportant ? '⭐' : '☆';
  btnImportant.classList.toggle('active', isImportant);
  btnImportantMb.classList.toggle('active', isImportant);
}

// ── 상태 단계 ──
// 편집 화면의 상태 버튼. 아직 서버에 없는 새 할일(todo=null)은 선택 불가
function updateStatusControl(todo) {
  const current = todo ? statusOf(todo) : null;
  statusBtns.forEach(btn => {
    const on = btn.dataset.status === current;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
    btn.disabled = !todo;
  });
  statusHint.classList.toggle('hidden', !!todo);
}

async function setStatus(id, status) {
  const todo = id && store.getTodo(id);
  if (!todo || statusOf(todo) === status) return;
  const prev = statusOf(todo);
  const ok = await store.mutate(id, { status }, { undoLabel: '상태 변경' });
  if (ok && status === 'done') announceDone(id, prev);
}

// 목록 체크박스: 완료 ↔ 대기
function toggleDone(id) {
  const todo = store.getTodo(id);
  if (!todo) return;
  if (isDone(todo)) {
    store.mutate(id, { status: 'todo' });
  } else {
    setStatus(id, 'done');
  }
}

// 완료하면 '완료됨' 섹션으로 옮겨져 사라진 것처럼 보이므로, 되돌리기를 함께 안내
function announceDone(id, prevStatus) {
  showToast('완료로 표시했어요', {
    actionLabel: '되돌리기',
    onAction: () => store.mutate(id, { status: prevStatus }),
  });
}

// ── 삭제 ──
function onDeleteClick() {
  if (!session) return;
  // 아직 서버에 저장되지 않은 새 할일은 확인 없이 닫기만 한다
  if (!session.id) {
    clearTimeout(saveTimer);
    pendingSave = null;
    closeEditor();
    mainApp.classList.remove('editor-open');
    return;
  }
  openDeleteModal(session.id);
}

function openDeleteModal(id) {
  if (!id) return;
  pendingDeleteId = id;
  deleteModal.classList.remove('hidden');
}

function closeDeleteModal() {
  pendingDeleteId = null;
  deleteModal.classList.add('hidden');
}

async function confirmDelete() {
  if (!pendingDeleteId || !currentUser) return;

  const id = pendingDeleteId;
  closeDeleteModal();

  if (pendingSave && pendingSave.s.id === id) {
    clearTimeout(saveTimer);
    pendingSave = null;
  }

  const backup = store.getTodo(id);
  store.removeLocal(id);
  if (session && session.id === id) {
    closeEditor();
    mainApp.classList.remove('editor-open');
  }

  let res;
  try {
    res = await store.track(id, api.todos.delete(id));
  } catch {
    res = null;
  }
  if (!res || res.success !== true) {
    if (backup) store.addLocal(backup);
    showError(res?.message || '삭제하지 못했습니다');
  }
}

// ════════════════════════════════════════
//  목록 그리기
// ════════════════════════════════════════
function renderList() {
  const query   = searchInput.value;
  const q       = query.trim().toLowerCase();
  const today   = todayKey();
  const all     = store.getTodos();
  const visible = selectVisible(all, { query, filter: filterMode, today });
  const { active, done } = splitByDone(visible);
  const sum = summarize(all);

  const overdue = countOverdue(all, today);

  // 상단 요약은 필터와 무관한 전체 기준 (필터별 개수는 탭에 표시)
  const parts = [`${sum.undone}개 남음`];
  if (overdue > 0)       parts.push(`지연 ${overdue}`);
  if (sum.doing > 0)     parts.push(`진행 ${sum.doing}`);
  if (sum.hold > 0)      parts.push(`보류 ${sum.hold}`);
  if (sum.important > 0) parts.push(`⭐ ${sum.important}`);
  todoCount.textContent = parts.join(' · ');
  todoList.innerHTML = '';

  // 열려 있는 할일의 상태 버튼·D-day도 최신 값으로 (다른 기기에서 바뀐 경우, 완료 처리 등)
  if (currentId) {
    const cur = store.getTodo(currentId);
    if (cur) { updateStatusControl(cur); updateDueHint(); subtasks.attach(cur); }
  }

  renderFilterTabs(today);

  if (visible.length === 0) {
    todoList.appendChild(emptyItem(q ? '검색 결과가 없습니다' : FILTER_EMPTY[filterMode]));
    return;
  }

  // 완료 탭: 접이식 섹션 없이 완료 항목만 바로 보여준다
  if (filterMode === 'done') {
    visible.forEach(todo => todoList.appendChild(todoItem(todo, { q, today })));
    return;
  }

  if (active.length === 0) {
    todoList.appendChild(emptyItem(q ? '진행 중인 검색 결과가 없습니다' : '남은 할일이 없어요 🎉'));
  }
  active.forEach(todo => todoList.appendChild(todoItem(todo, { q, today })));

  if (done.length > 0) {
    // 검색 중에는 완료 항목도 바로 보이게 펼친다
    const collapsed = doneCollapsed && !q;
    const header = document.createElement('li');
    header.className = 'done-section';
    header.innerHTML = `
      <button type="button" class="done-toggle" aria-expanded="${!collapsed}">
        <span class="done-caret">${collapsed ? '▸' : '▾'}</span> 완료됨 ${done.length}개
      </button>`;
    header.querySelector('button').addEventListener('click', () => {
      doneCollapsed = !doneCollapsed;
      localStorage.setItem('doneCollapsed', String(doneCollapsed));
      renderList();
    });
    todoList.appendChild(header);

    // 열려 있는 할일이 완료 목록에 있으면 접혀 있어도 그 항목은 보여준다
    done.forEach(todo => {
      if (!collapsed || todo.id === currentId) todoList.appendChild(todoItem(todo, { q, today }));
    });
  }
}

function emptyItem(text) {
  const li = document.createElement('li');
  li.className = 'todo-empty';
  li.textContent = text;
  return li;
}

function todoItem(todo, { q, today }) {
  const done   = isDone(todo);
  const status = statusOf(todo);
  const li = document.createElement('li');
  li.className = 'todo-item'
    + (todo.id === currentId ? ' active'    : '')
    + (done                  ? ' done'      : '')
    + (status === 'hold'     ? ' hold'      : '')
    + (todo.important        ? ' important' : '');
  li.dataset.id = todo.id;

  const title    = displayTitle(todo);
  // 대기(기본)·완료(체크박스로 표시)는 배지 생략, 진행·보류만 표시
  const statusBadge = (status === 'doing' || status === 'hold')
    ? `<span class="status-badge status-${status}">${STATUS_LABELS[status]}</span>`
    : '';
  const dueBadge = todo.dueDate
    ? `<span class="due-badge ${dueBadgeClass(todo, today)}" title="마감 ${formatDateShort(todo.dueDate)}">${formatDueLabel(todo.dueDate, today, { done })}</span>`
    : '';
  // 작성자 표시는 개인용 앱에서 의미가 없어 숨김 (authorName/authorId 데이터는 3차 담당자 기능을 위해 유지)
  const starTag = todo.important ? `<span class="todo-item-star">⭐</span>` : '';
  const prog = progressOf(todo);
  const progress = prog.total
    ? `<div class="card-progress" title="하위 할일 ${prog.done}/${prog.total} 완료">
         <div class="progress" role="progressbar" aria-label="하위 할일 진행률" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${prog.pct}">
           <div class="progress-bar" style="width:${prog.pct}%"></div>
         </div>
         <span class="progress-text">${prog.done}/${prog.total}</span>
       </div>`
    : '';

  li.innerHTML = `
    <div class="todo-check-wrap">
      <input type="checkbox" class="todo-checkbox" ${done ? 'checked' : ''} aria-label="완료 표시">
    </div>
    <div class="todo-item-content">
      <div class="todo-item-title">${q ? highlight(title, q) : escapeHtml(title)}</div>
      <div class="todo-item-meta">${statusBadge}${dueBadge}</div>
      ${progress}
    </div>
    ${starTag}
  `;

  li.querySelector('.todo-checkbox').addEventListener('change', (e) => {
    e.stopPropagation();
    toggleDone(todo.id);
  });
  li.addEventListener('click', (e) => {
    if (e.target.classList.contains('todo-checkbox')) return;
    openTodo(todo.id);
  });
  return li;
}

// ── 헬퍼 함수 ──
function formatRelative(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  const diff = Date.now() - date;
  const mins  = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days  = Math.floor(diff / 86400000);
  if (mins  <  1) return '방금 전';
  if (mins  < 60) return `${mins}분 전`;
  if (hours < 24) return `${hours}시간 전`;
  if (days  <  7) return `${days}일 전`;
  return date.toLocaleDateString('ko-KR');
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function highlight(text, query) {
  const safe      = escapeHtml(text);
  const safeQuery = escapeHtml(query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return safe.replace(new RegExp(safeQuery, 'gi'), m => `<mark class="highlight">${m}</mark>`);
}

// ── 앱 시작 ──
init();
