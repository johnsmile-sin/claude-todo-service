import { api, clearToken } from './api.js';

// ── 앱 상태 ──
let todos       = [];
let currentId   = null;
let currentUser = null;
let saveTimer   = null;
let pendingSave = null;  // { s, fields } — 디바운스 대기 중인 저장
let session     = null;  // 편집 중인 할일 { id: string|null, creating: Promise|null } — id가 null이면 아직 서버에 없는 새 할일
let pendingDeleteId = null;
let pollTimer   = null;
let filterMode  = 'all'; // 'all' | 'important'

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

    updateTodos(todoData);
    startPolling();
  } catch (err) {
    console.error('초기화 실패:', err);
    loadingScreen.innerHTML = '<p style="color:#fff;padding:20px;">서버 연결 실패. 잠시 후 다시 시도해주세요.</p>';
  }
}

function updateTodos(data) {
  todos = Array.isArray(data) ? data : [];
  todos.sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  renderList(searchInput.value);
}

// ── 폴링: 5초마다 할일 목록 갱신 ──
function startPolling() {
  pollTimer = setInterval(async () => {
    try {
      const data = await api.todos.list();
      if (Array.isArray(data)) updateTodos(data);
      else if (data) console.error('할일 목록 갱신 실패:', data);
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
document.getElementById('filterAll').addEventListener('click', () => setFilter('all'));
document.getElementById('filterImportant').addEventListener('click', () => setFilter('important'));

function setFilter(mode) {
  filterMode = mode;
  document.getElementById('filterAll').classList.toggle('active', mode === 'all');
  document.getElementById('filterImportant').classList.toggle('active', mode === 'important');
  renderList(searchInput.value);
}

document.getElementById('btnNew').addEventListener('click', createTodo);
document.getElementById('btnNewFab').addEventListener('click', createTodo);
document.getElementById('btnDelete').addEventListener('click', onDeleteClick);
document.getElementById('btnDeleteMobile').addEventListener('click', onDeleteClick);
btnImportant.addEventListener('click', () => toggleImportant(currentId));
btnImportantMb.addEventListener('click', () => toggleImportant(currentId));
document.getElementById('btnBack').addEventListener('click', goBackToList);
document.getElementById('btnConfirm').addEventListener('click', confirmDelete);
document.getElementById('btnCancel').addEventListener('click', closeDeleteModal);
deleteModal.addEventListener('click', (e) => { if (e.target === deleteModal) closeDeleteModal(); });

titleInput.addEventListener('input', onEditorChange);
titleInputMb.addEventListener('input', onEditorChange);
bodyInput.addEventListener('input', onEditorChange);
dateInput.addEventListener('change', onEditorChange);
searchInput.addEventListener('input', () => renderList(searchInput.value));

document.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 'n') {
    e.preventDefault();
    if (currentUser) createTodo();
  }
  if (e.key === 'Escape' && isMobile()) goBackToList();
});

// ════════════════════════════════════════
//  할일 기능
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
  renderList(searchInput.value);
}

// ── 편집 세션 ──
// 새 할일은 내용이 처음 입력될 때 서버에 생성한다 (빈 할일이 쌓이지 않도록)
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

function firstLine(text) {
  const line = text.split('\n').map(l => l.trim()).find(Boolean) || '';
  return line.length > 50 ? line.slice(0, 50) + '…' : line;
}

async function persist(s, fields) {
  if (!s.id) {
    if (isEmptyFields(fields)) return;
    if (!s.creating) s.creating = api.todos.create(currentUser.name);
    const todo = await s.creating;
    if (!todo || !todo.id) return;
    if (!s.id) {
      s.id = todo.id;
      if (!getTodo(todo.id)) todos.unshift({ ...todo });
      if (session === s) currentId = todo.id;
    }
  }
  await api.todos.update(s.id, fields);
  const todo = getTodo(s.id);
  if (todo) Object.assign(todo, fields, { updatedAt: new Date().toISOString() });
}

function flushSave() {
  if (!pendingSave) return Promise.resolve();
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
  const fields = readEditor();

  flushSave().then(() => {
    if (!s.id) return;
    if (isEmptyFields(fields)) {
      api.todos.delete(s.id);
    } else if (!fields.title && fields.notes.trim()) {
      persist(s, { ...fields, title: firstLine(fields.notes) }).then(() => renderList(searchInput.value));
    }
  });

  if (s.id && isEmptyFields(fields)) {
    todos = todos.filter(t => t.id !== s.id);
  }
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

  renderList(searchInput.value);
  showEditor();
  (isMobile() ? titleInputMb : titleInput).focus();
}

function openTodo(id) {
  if (session && session.id === id) { showEditor(); return; }
  const todo = getTodo(id);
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

  document.querySelectorAll('.todo-item').forEach(el => {
    el.classList.toggle('active', el.dataset.id === id);
  });

  updateImportantButtons(!!todo.important);
  showEditor();
}

async function toggleImportant(id) {
  if (!currentUser) return;
  const todo = getTodo(id);
  if (!todo) return;
  const next = !todo.important;

  // 로컬 즉시 반영
  todo.important = next;
  updateImportantButtons(next);

  await api.todos.update(id, { important: next });
}

function updateImportantButtons(isImportant) {
  const label = isImportant ? '⭐ 중요' : '☆ 중요';
  btnImportant.textContent   = label;
  btnImportantMb.textContent = isImportant ? '⭐' : '☆';
  btnImportant.classList.toggle('active', isImportant);
  btnImportantMb.classList.toggle('active', isImportant);
}

async function toggleDone(id) {
  if (!currentUser) return;
  const todo = getTodo(id);
  if (!todo) return;
  const next = !todo.done;

  // 로컬 즉시 반영
  todo.done = next;
  renderList(searchInput.value);

  await api.todos.update(id, { done: next });
}

function onEditorChange() {
  if (!session || !currentUser) return;

  const activeEl = document.activeElement;
  if (activeEl === titleInput)        titleInputMb.value = titleInput.value;
  else if (activeEl === titleInputMb) titleInput.value   = titleInputMb.value;

  const fields = readEditor();
  charCount.textContent = `${fields.notes.length}자`;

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
    const s = pendingSave && pendingSave.s;
    await flushSave();
    renderList(searchInput.value);
    if (s && session === s) {
      setSaveStatus('저장됨');
      lastModified.textContent = '방금 전';
      setTimeout(() => { if (session === s) setSaveStatus(''); }, 1500);
    }
  }, 400);
}

function setSaveStatus(text) {
  saveStatus.textContent   = text;
  saveStatusMb.textContent = text;
}

function updateFooter(todo) {
  charCount.textContent    = `${(todo.notes || '').length}자`;
  lastModified.textContent = formatDate(todo.updatedAt);
}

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
  if (pendingSave && pendingSave.s.id === id) {
    clearTimeout(saveTimer);
    pendingSave = null;
  }

  await api.todos.delete(id);
  todos = todos.filter(t => t.id !== id);

  if (session && session.id === id) {
    closeEditor();
    mainApp.classList.remove('editor-open');
  }

  renderList(searchInput.value);
  closeDeleteModal();
}

function renderList(query = '') {
  const q = query.trim().toLowerCase();
  let base = q
    ? todos.filter(t =>
        (t.title || '').toLowerCase().includes(q) ||
        (t.notes || '').toLowerCase().includes(q)
      )
    : todos;

  if (filterMode === 'important') {
    base = base.filter(t => t.important);
  }

  const sorted = [...base].sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if (!!a.important !== !!b.important) return a.important ? -1 : 1;
    if (!a.dueDate && !b.dueDate) return 0;
    if (!a.dueDate) return 1;
    if (!b.dueDate) return -1;
    return a.dueDate.localeCompare(b.dueDate);
  });

  const undoneCount    = sorted.filter(t => !t.done).length;
  const importantCount = todos.filter(t => t.important && !t.done).length;
  const importantBadge = importantCount > 0 ? ` · ⭐ ${importantCount}개` : '';
  todoCount.textContent = `${undoneCount}개 남음 / 전체 ${sorted.length}개${importantBadge}`;
  todoList.innerHTML = '';

  if (sorted.length === 0) {
    const li = document.createElement('li');
    li.style.cssText = 'padding:24px 18px;text-align:center;color:#fff;font-size:13px;';
    li.textContent = q ? '검색 결과가 없습니다' : '할일이 없습니다';
    todoList.appendChild(li);
    return;
  }

  sorted.forEach(todo => {
    const li = document.createElement('li');
    const isActive = todo.id === currentId;
    li.className = 'todo-item'
      + (isActive        ? ' active'    : '')
      + (todo.done       ? ' done'      : '')
      + (todo.important  ? ' important' : '');
    li.dataset.id = todo.id;

    // 제목이 없으면 메모 첫 줄로 대신 표시
    const title    = todo.title || firstLine(todo.notes || '') || '제목 없음';
    const dueBadge = todo.dueDate
      ? `<span class="due-badge ${getDueBadgeClass(todo)}">${formatDueDate(todo.dueDate)}</span>`
      : '';
    // 작성자 표시는 개인용 앱에서 의미가 없어 숨김 (authorName/authorId 데이터는 3차 담당자 기능을 위해 유지)
    const authorTag = '';
    const starTag = todo.important
      ? `<span class="todo-item-star">⭐</span>`
      : '';

    li.innerHTML = `
      <div class="todo-check-wrap">
        <input type="checkbox" class="todo-checkbox" ${todo.done ? 'checked' : ''} aria-label="완료 표시">
      </div>
      <div class="todo-item-content">
        <div class="todo-item-title">${q ? highlight(title, q) : escapeHtml(title)}</div>
        <div class="todo-item-meta">${dueBadge}${authorTag}</div>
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

    todoList.appendChild(li);
  });
}

// ── 헬퍼 함수 ──
function getDueBadgeClass(todo) {
  if (todo.done) return 'due-done';
  const today = new Date().toISOString().split('T')[0];
  if (todo.dueDate < today) return 'due-overdue';
  if (todo.dueDate === today) return 'due-today';
  return '';
}

function formatDueDate(dateStr) {
  const today = new Date().toISOString().split('T')[0];
  if (dateStr === today) return '오늘';
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  if (dateStr === tomorrow.toISOString().split('T')[0]) return '내일';
  return new Date(dateStr).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
}

function getTodo(id)  { return todos.find(t => t.id === id); }

function formatDate(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  const now  = new Date();
  const diff = now - date;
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
