import './viewport.js'; // 휴대폰 키보드가 올라오면 보이는 영역에 화면을 맞춤
// 할일 앱 화면 — 화면 그리기와 사용자 입력 처리
// 데이터 계산: todo-model.js / 날짜: date-utils.js / 상태·저장: store.js / 알림: toast.js

import { icon } from './icons.js'; // 아이콘 정의를 문서에 먼저 넣는다
import { api, clearToken } from './api.js';
import { todayKey, toDateKey, formatDueLabel, formatDday, formatDateShort } from './date-utils.js';
import {
  selectVisible, summarize, dueBadgeClass, displayTitle, firstLine, isDone,
  statusOf, splitByDone, STATUS_LABELS, STATUSES, countOverdue, reopenStatusOf,
  FILTERS, FILTER_LABELS, FILTER_EMPTY, filterCounts, progressOf, trashDaysLeft,
  tagsOf, allProjects, allTags, NO_PROJECT,
  RECURRENCE_OPTIONS, recurrenceKey, recurrenceLabel,
  TEAM_ONLY_FILTERS, NON_TAB_FILTERS, BOARD_HIDDEN_FILTERS, COUNTED_FILTERS, initialOf,
} from './todo-model.js';
import * as store from './store.js';
import { showToast } from './toast.js';
import * as subtasks from './subtask-editor.js';
import * as classify from './classify-editor.js';
import * as report from './report-view.js';
import * as reminders from './reminders.js';
import * as teamView from './team-view.js';
import { initChat } from './chat-view.js'; // 채팅 (docs/chat)

// ── 화면 상태 ──
let currentId   = null;
let currentUser = null;
let saveTimer   = null;
let pendingSave = null;  // { s, fields } — 디바운스 대기 중인 저장
let session     = null;  // 편집 중인 할일 { id: string|null, creating: Promise|null } — id가 null이면 아직 서버에 없는 새 할일
let pollTimer   = null;
let filterMode  = FILTERS[localStorage.getItem('filterMode')] ? localStorage.getItem('filterMode') : 'all'; // todo-model.js FILTERS의 키 (마지막 선택 기억)
let doneCollapsed = localStorage.getItem('doneCollapsed') !== 'false'; // 완료됨 섹션 접힘 (기본: 접힘)
// 프로젝트·태그 범위 (필터 탭과 함께 적용, 마지막 선택 기억)
let scope = (() => {
  try { return { project: '', tag: '', ...JSON.parse(localStorage.getItem('scope') || '{}') }; }
  catch { return { project: '', tag: '' }; }
})();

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
classify.init();
report.init();
// 알림을 누르면 그 할일을 연다 (휴지통·다른 필터에 가려져 있으면 전체 목록으로)
reminders.init({
  onOpenTodo: (id) => {
    if (filterMode === 'trash') setFilter('all');
    openTodo(id);
  },
  // 팀 공간에서는 나에게 배정된 할일만 알린다
  include: (t) => !teamView.isTeamSpace() || t.assigneeId === myUid(),
});
store.setSpawnHandler((next) => {
  showToast(`다음 회차를 만들었어요 · ${formatDateShort(next.dueDate)}`);
});

// ── 반복 (2차-3) ──
const recurrenceSelect = document.getElementById('recurrenceSelect');
recurrenceSelect.innerHTML = RECURRENCE_OPTIONS
  .map(o => `<option value="${o.key}">${o.key ? '반복: ' : ''}${o.label}</option>`).join('');
recurrenceSelect.addEventListener('change', async () => {
  const id = currentId;
  if (!id) return;
  const opt = RECURRENCE_OPTIONS.find(o => o.key === recurrenceSelect.value);
  const patch = { recurrence: opt ? opt.value : null };
  // 반복은 마감일 기준으로 다음 회차를 만들므로, 마감일이 없으면 오늘로
  if (patch.recurrence && !dateInput.value) {
    dateInput.value = todayKey();
    patch.dueDate = dateInput.value;
    // 대기 중인 편집 저장이 예전(빈) 마감일로 덮어쓰지 않도록 함께 맞춘다
    if (pendingSave && pendingSave.s.id === id) pendingSave.fields.dueDate = patch.dueDate;
    updateDueHint();
  }
  const ok = await store.mutate(id, patch);
  if (ok && patch.recurrence) showToast(`${opt.label} 반복 — 완료하면 다음 회차가 자동으로 생겨요`);
});

// ════════════════════════════════════════
//  팀 공간·담당자 (3차-1)
// ════════════════════════════════════════
let spaceVersion = 0;
const myUid = () => localStorage.getItem('uid') || '';
const assigneeField  = document.getElementById('assigneeField');
const assigneeSelect = document.getElementById('assigneeSelect');

assigneeSelect.addEventListener('change', () => {
  if (!currentId) return;
  store.mutate(currentId, { assigneeId: assigneeSelect.value || null }, { undoLabel: '담당자 변경' });
});

function updateAssigneeControl(todo) {
  const team = teamView.currentTeam();
  assigneeField.classList.toggle('hidden', !team);
  if (!team) return;
  const opts = team.members.map(m => `<option value="${escapeHtml(m.uid)}">${escapeHtml(m.name || m.email)}${m.uid === myUid() ? ' (나)' : ''}</option>`);
  // 팀을 나간 사람이 담당자로 남아 있으면 이름을 그대로 보여 준다
  if (todo && todo.assigneeId && !team.members.some(m => m.uid === todo.assigneeId)) {
    opts.push(`<option value="${escapeHtml(todo.assigneeId)}">${escapeHtml(todo.assigneeName || '나간 팀원')} (나간 팀원)</option>`);
  }
  assigneeSelect.innerHTML = `<option value="">미지정</option>${opts.join('')}`;
  assigneeSelect.value = (todo && todo.assigneeId) || '';
  assigneeSelect.disabled = !todo;
}

// 공간 표시: 팀 공간이면 '내 담당' 탭을 보이고, 개인 공간이면 숨긴다
function applySpaceUi() {
  const team = teamView.isTeamSpace();
  if (!team && TEAM_ONLY_FILTERS.includes(filterMode)) filterMode = 'all';
  mainApp.classList.toggle('team-space', team);
  updateAssigneeControl(currentId ? store.getTodo(currentId) : null);
}

// 공간을 바꾸기 직전: 열려 있던 편집과 진행 중인 저장을 '이전 공간'에서 모두 마친다
// (api의 공간이 바뀐 뒤에 저장이 나가면 다른 공간에 기록될 수 있으므로)
async function beforeSpaceChange() {
  await subtasks.idle();
  await leaveSession();
  await store.whenIdle();
  closeEditor();
  mainApp.classList.remove('editor-open');
  spaceVersion++; // 이전 공간으로 나간 5초 갱신 응답은 버린다
}

async function onSpaceChange(team, { membersOnly = false } = {}) {
  if (membersOnly) { applySpaceUi(); renderList(); return; }
  const version = spaceVersion;
  store.replaceFromServer([]);
  applySpaceUi();
  todoCount.textContent = '불러오는 중…';

  const data = await api.todos.list();
  if (version !== spaceVersion) return;
  if (!Array.isArray(data)) {
    showError(data?.message || '할일을 불러오지 못했어요');
    return;
  }
  store.replaceFromServer(data);
  showToast(team ? `${team.name} 팀 할일을 보고 있어요` : '내 할일을 보고 있어요');
}

function updateRecurrenceControl(todo) {
  recurrenceSelect.disabled = !todo;
  const key = todo ? recurrenceKey(todo.recurrence) : '';
  if (key === 'custom' && !recurrenceSelect.querySelector('option[value="custom"]')) {
    recurrenceSelect.insertAdjacentHTML('beforeend', `<option value="custom">반복: ${recurrenceLabel(todo.recurrence)}</option>`);
  }
  recurrenceSelect.value = key;
  recurrenceSelect.classList.toggle('active', !!key);
}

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
    // 팀 목록을 먼저 읽어 기억된 공간(내 할일/팀)을 정한 뒤 그 공간의 할일을 불러온다
    teamView.init({ uid: localStorage.getItem('uid') || '', beforeSpaceChange, onSpaceChange, confirm: openModal });
    const [profile] = await Promise.all([api.users.me(), teamView.load()]);
    if (!profile) return; // 401 → api.js가 로그인 화면으로
    const todoData = await api.todos.list();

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

    // 헤더에는 아바타+이름만. 소속·이메일은 계정 메뉴를 열었을 때만 보인다
    const displayName = currentUser.name || currentUser.email.split('@')[0] || '나';
    document.getElementById('userAvatar').textContent   = initialOf(displayName);
    document.getElementById('userName').textContent     = displayName;
    document.getElementById('userMenuName').textContent = displayName;
    document.getElementById('userMenuEmail').textContent =
      [currentUser.org, currentUser.email].filter(Boolean).join(' · ');
    loadingScreen.classList.add('hidden');
    mainApp.classList.remove('hidden');

    applySpaceUi();
    store.replaceFromServer(todoData);
    startPolling();
    reminders.start();
    // 채팅: 실패해도 할일 기능은 그대로 쓸 수 있게 분리
    try { initChat({ uid: currentUser.uid, name: displayName }); }
    catch (err) { console.error('채팅 시작 실패:', err); }
  } catch (err) {
    console.error('초기화 실패:', err);
    loadingScreen.innerHTML = '<p style="color:#fff;padding:20px;">서버 연결 실패. 잠시 후 다시 시도해주세요.</p>';
  }
}

// ── 폴링: 5초마다 할일 목록 갱신 ──
// 편집 중(저장 대기)인 할일은 로컬 값을 유지한다 (store.replaceFromServer)
function startPolling() {
  pollTimer = setInterval(async () => {
    const version = spaceVersion;
    try {
      const data = await api.todos.list();
      // 응답이 오는 사이 공간을 바꿨으면 예전 공간의 목록은 버린다
      if (version !== spaceVersion) return;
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
  closeMenu();
  stopPolling();
  await flushSave();
  await api.auth.logout();
  clearToken();
  window.location.href = 'index.html';
});

// ── 배경 테마 (그라데이션 / 차분한 중립색) ──
// 첫 그리기 전에 app.html의 인라인 스크립트가 적용하고, 여기서는 메뉴 표시와 변경만
const themeItems = [...document.querySelectorAll('#userMenu [data-theme]')];
function currentTheme() { return document.documentElement.dataset.theme === 'calm' ? 'calm' : 'gradient'; }
function renderThemeItems() {
  themeItems.forEach(b => b.setAttribute('aria-checked', String(b.dataset.theme === currentTheme())));
}
themeItems.forEach(b => b.addEventListener('click', () => {
  document.documentElement.dataset.theme = b.dataset.theme;
  localStorage.setItem('theme', b.dataset.theme);
  renderThemeItems();
}));
renderThemeItems();

// ── 필터 탭 ──
// 휴지통은 칩이 아니라 목록 아래 버튼으로 연다
const filterTabs = document.getElementById('filterTabs');
const filterBtns = {};
for (const key of Object.keys(FILTERS)) {
  if (NON_TAB_FILTERS.includes(key)) continue;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'filter-tab' + (key === 'overdue' ? ' filter-overdue' : '');
  btn.dataset.filter = key;
  btn.addEventListener('click', () => setFilter(key));
  filterTabs.appendChild(btn);
  filterBtns[key] = btn;
}

// ── 보기 방식: 목록 / 보드 ──
let viewMode = localStorage.getItem('viewMode') === 'board' ? 'board' : 'list';
if (viewMode === 'board' && BOARD_HIDDEN_FILTERS.includes(filterMode)) filterMode = 'all';
if (filterMode === 'done') filterMode = 'all'; // 예전에 '완료' 칩을 골라 둔 경우 (이제 칩이 없음)
const viewBtns = [...document.querySelectorAll('.view-btn')];
viewBtns.forEach(btn => btn.addEventListener('click', () => setView(btn.dataset.view)));
document.getElementById('btnCloseDrawer').addEventListener('click', goBackToList);

// 보드 보기(데스크탑): 서랍 바깥을 누르면 서랍을 닫는다
// (다른 카드를 누른 경우는 그 카드가 열리므로 제외, 메뉴·확인 창·알림 위 클릭도 제외)
document.addEventListener('click', (e) => {
  if (viewMode !== 'board' || isMobile() || !mainApp.classList.contains('editor-open')) return;
  const t = e.target;
  if (!(t instanceof Element) || !t.isConnected) return;
  if (t.closest('.editor, .todo-item, .menu, .modal-overlay, .toast-container, .header, .fab-new')) return;
  goBackToList();
});
applyViewMode();

function setView(mode) {
  if (mode === viewMode) return;
  viewMode = mode;
  localStorage.setItem('viewMode', mode);
  // 보드에는 휴지통이 없고, '완료'는 보드의 완료 열과 겹치므로 전체로
  if (mode === 'board' && BOARD_HIDDEN_FILTERS.includes(filterMode)) filterMode = 'all';
  applyViewMode();
  renderList();
}

function applyViewMode() {
  const board = viewMode === 'board';
  mainApp.classList.toggle('board-mode', board);
  document.getElementById('board').classList.toggle('hidden', !board);
  viewBtns.forEach(b => {
    const on = b.dataset.view === viewMode;
    b.classList.toggle('active', on);
    b.setAttribute('aria-pressed', String(on));
  });
  // 보드로 바꾸면 열려 있던 편집 화면은 서랍으로 계속 보이게
  if (board && session) mainApp.classList.add('editor-open');
  if (!board && !isMobile()) mainApp.classList.remove('editor-open');
}

function setFilter(mode) {
  // 휴지통은 목록 보기에서만
  if (mode === 'trash' && viewMode === 'board') {
    viewMode = 'list';
    localStorage.setItem('viewMode', 'list');
    applyViewMode();
  }
  filterMode = mode;
  localStorage.setItem('filterMode', mode);
  renderList();
  if (filterBtns[mode]) filterBtns[mode].scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

// 목록 아래 휴지통 버튼: 누르면 휴지통, 다시 누르면 전체로
const btnTrash   = document.getElementById('btnTrash');
const trashLabel = document.getElementById('trashLabel');
btnTrash.addEventListener('click', () => setFilter(filterMode === 'trash' ? 'all' : 'trash'));

// ── 프로젝트·태그 범위 ──
const scopeBar      = document.getElementById('scopeBar');
const projectFilter = document.getElementById('projectFilter');
const scopeTagBtn   = document.getElementById('scopeTag');

projectFilter.addEventListener('change', () => setScope({ project: projectFilter.value }));
scopeTagBtn.addEventListener('click', () => setScope({ tag: '' }));

function setScope(patch) {
  scope = { ...scope, ...patch };
  localStorage.setItem('scope', JSON.stringify(scope));
  renderList();
}

function renderScopeBar() {
  const all = store.getTodos();
  const projects = allProjects(all);
  const tags = allTags(all);
  // 선택했던 프로젝트·태그가 더 이상 없으면 해제
  if (scope.project && scope.project !== NO_PROJECT && !projects.includes(scope.project)) scope.project = '';
  if (scope.tag && !tags.includes(scope.tag)) scope.tag = '';

  scopeBar.classList.toggle('hidden', projects.length === 0 && tags.length === 0 && !scope.tag);
  document.getElementById('projectChip').classList.toggle('hidden', projects.length === 0);
  projectFilter.innerHTML =
    `<option value="">모든 프로젝트</option>` +
    projects.map(p => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('') +
    `<option value="${NO_PROJECT}">프로젝트 없음</option>`;
  projectFilter.value = scope.project;
  document.getElementById('projectChip').classList.toggle('active', !!scope.project);

  scopeTagBtn.classList.toggle('hidden', !scope.tag);
  scopeTagBtn.innerHTML = scope.tag ? `#${escapeHtml(scope.tag)}${icon('x', 'ic-sm')}` : '';
}

// 탭 이름 + 개수 갱신 (renderList에서 호출)
// 개수는 '오늘'·'지연'에만 붙인다 (지연은 빨간색)
function renderFilterTabs(today) {
  const counts = filterCounts(store.getTodos(), today, scope, myUid());
  const team = teamView.isTeamSpace();
  const board = viewMode === 'board';
  for (const [key, btn] of Object.entries(filterBtns)) {
    // '내 담당'은 팀 공간에서만, 상태 관련 필터는 보드에서 숨김
    btn.classList.toggle('hidden', (TEAM_ONLY_FILTERS.includes(key) && !team) || (board && BOARD_HIDDEN_FILTERS.includes(key)));
    const on = key === filterMode;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', String(on));
    const n = counts[key];
    const showCount = COUNTED_FILTERS.includes(key) && n > 0;
    btn.innerHTML = `${FILTER_LABELS[key]}${showCount ? `<span class="filter-count">${n}</span>` : ''}`;
    btn.classList.toggle('has-alert', key === 'overdue' && n > 0);
  }
  // 휴지통 버튼 (목록 보기에서만)
  const inTrash = filterMode === 'trash';
  btnTrash.classList.toggle('hidden', board);
  btnTrash.classList.toggle('active', inTrash);
  btnTrash.setAttribute('aria-pressed', String(inTrash));
  trashLabel.textContent = inTrash ? '휴지통 닫기' : `휴지통${counts.trash ? ` ${counts.trash}` : ''}`;
}

document.getElementById('btnNew').addEventListener('click', createTodo);
document.getElementById('btnNewFab').addEventListener('click', createTodo);
btnImportant.addEventListener('click', () => toggleImportant(currentId));
btnImportantMb.addEventListener('click', () => toggleImportant(currentId));
statusBtns.forEach(btn => btn.addEventListener('click', () => setStatus(currentId, btn.dataset.status)));
document.getElementById('btnBack').addEventListener('click', goBackToList);
document.getElementById('btnConfirm').addEventListener('click', () => { const fn = modalAction; closeModal(); fn && fn(); });
document.getElementById('btnCancel').addEventListener('click', closeModal);
deleteModal.addEventListener('click', (e) => { if (e.target === deleteModal) closeModal(); });

// ── 메뉴 (편집 '⋯', 카드 '⋯', 계정) — 한 번에 하나만 열린다 ──
const moreMenu = document.getElementById('moreMenu');
const cardMenu = document.getElementById('cardMenu');
const userMenu = document.getElementById('userMenu');
const moreBtns = [document.getElementById('btnMore'), document.getElementById('btnMoreMobile')];
let menuOwner = null;  // 메뉴를 연 버튼
let openMenuEl = null; // 열려 있는 메뉴
moreBtns.forEach(btn => btn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (menuOwner === btn) closeMenu(); else openMenu(btn, moreMenu);
}));
const btnUser = document.getElementById('btnUser');
btnUser.addEventListener('click', (e) => {
  e.stopPropagation();
  if (menuOwner === btnUser) closeMenu(); else openMenu(btnUser, userMenu);
});
document.getElementById('menuTrash').addEventListener('click', () => { closeMenu(); onTrashClick(); });
document.addEventListener('click', (e) => { if (openMenuEl && !openMenuEl.contains(e.target)) closeMenu(); });
// 화면 폭이 바뀔 때만 닫는다 (모바일은 주소창이 숨거나 키보드가 뜰 때도 resize가 와서, 높이 변화로는 닫지 않음)
let lastWidth = window.innerWidth;
window.addEventListener('resize', () => {
  if (window.innerWidth === lastWidth) return;
  lastWidth = window.innerWidth;
  closeMenu();
});
// 메뉴 안 위·아래 화살표로 항목 이동
[moreMenu, cardMenu, userMenu].forEach(menu => menu.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  const items = [...menu.querySelectorAll('.menu-item:not(:disabled)')];
  const i = items.indexOf(document.activeElement);
  const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
  items[next].focus();
}));

function openMenu(btn, menu) {
  closeMenu();
  menuOwner = btn;
  openMenuEl = menu;
  btn.setAttribute('aria-expanded', 'true');
  menu.classList.remove('hidden');
  // 버튼 아래 오른쪽 정렬, 화면 아래로 넘치면 버튼 위로
  const r = btn.getBoundingClientRect();
  menu.style.right = `${Math.max(8, window.innerWidth - r.right)}px`;
  const h = menu.offsetHeight;
  const below = r.bottom + 6 + h <= window.innerHeight - 8;
  menu.style.top = `${below ? r.bottom + 6 : Math.max(8, r.top - 6 - h)}px`;
  (menu.querySelector('.menu-item[aria-checked="true"]') || menu.querySelector('.menu-item')).focus();
}

function closeMenu({ restoreFocus = false } = {}) {
  if (!menuOwner) return;
  const owner = menuOwner;
  const menu = openMenuEl;
  menuOwner = null;
  openMenuEl = null;
  owner.setAttribute('aria-expanded', 'false');
  menu.classList.add('hidden');
  if (restoreFocus && owner.isConnected) owner.focus();
}

// 카드 '⋯' 메뉴: 끌어다 놓기 없이도 상태를 바꿀 수 있게 (터치·키보드)
let cardMenuId = null;
function openCardMenu(btn, id) {
  const todo = store.getTodo(id);
  if (!todo) return;
  cardMenuId = id;
  const cur = statusOf(todo);
  cardMenu.innerHTML = `
    <div class="menu-group-label" id="cardMenuStatus">${icon('move', 'ic-sm')}상태 변경</div>
    <div role="group" aria-labelledby="cardMenuStatus">
      ${STATUSES.map(s => `
        <button type="button" class="menu-item" role="menuitemradio" aria-checked="${s === cur}" data-status="${s}">
          ${icon('check', 'menu-check')}<span class="status-dot status-dot-${s}" aria-hidden="true"></span>${STATUS_LABELS[s]}
        </button>`).join('')}
    </div>
    <div class="menu-sep" role="separator"></div>
    <button type="button" class="menu-item" role="menuitem" data-act="important">${icon('star')}${todo.important ? '중요 표시 해제' : '중요 표시'}</button>
    <button type="button" class="menu-item menu-danger" role="menuitem" data-act="trash">${icon('trash')}휴지통으로 이동</button>`;
  cardMenu.querySelectorAll('[data-status]').forEach(b => b.addEventListener('click', () => {
    closeMenu({ restoreFocus: true });
    setStatus(id, b.dataset.status);
  }));
  cardMenu.querySelector('[data-act="important"]').addEventListener('click', () => {
    closeMenu({ restoreFocus: true });
    toggleImportant(id);
  });
  cardMenu.querySelector('[data-act="trash"]').addEventListener('click', () => {
    closeMenu();
    // 편집 중인 할일이면 입력 중이던 내용을 저장한 뒤 옮긴다
    if (session && session.id === id) onTrashClick(); else moveToTrash(id);
  });
  openMenu(btn, cardMenu);
}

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
  if (e.key === 'Escape') {
    if (menuOwner) { closeMenu({ restoreFocus: true }); return; }
    if (!deleteModal.classList.contains('hidden')) { closeModal(); return; }
    if (isMobile() || viewMode === 'board') goBackToList();
  }
  // Ctrl+Z: 입력창 밖에서 누르면 마지막 변경(상태 변경·휴지통 이동 등)을 되돌린다
  // (입력창 안에서는 브라우저 기본 글자 되돌리기를 그대로 쓴다)
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !isTypingTarget(e.target)) {
    e.preventDefault();
    undoLast();
  }
});

function isTypingTarget(el) {
  return el && (el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && el.type !== 'checkbox') || el.isContentEditable);
}

async function undoLast() {
  const entry = store.peekUndo();
  if (!entry) { showToast('되돌릴 작업이 없어요'); return; }
  const ok = await store.undo();
  if (ok) showToast(`되돌렸어요 · ${entry.label}`);
}

// ════════════════════════════════════════
//  화면 전환
// ════════════════════════════════════════
function isMobile() {
  return window.innerWidth <= 767;
}

// 모바일은 화면 전환, 보드 보기는 오른쪽 서랍으로 편집 화면을 연다
function showEditor() {
  if (isMobile() || viewMode === 'board') mainApp.classList.add('editor-open');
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

  const work = flushSave().then(() => {
    if (!s.id) return null;
    if (empty) return store.track(s.id, api.todos.delete(s.id));
    if (!fields.title && fields.notes.trim()) return persist(s, { ...fields, title: firstLine(fields.notes) });
    return null;
  });

  session = null;
  return work;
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
  classify.open(null);
  updateRecurrenceControl(null);
  updateAssigneeControl(null);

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
  classify.open(todo);
  updateRecurrenceControl(todo);
  updateAssigneeControl(todo);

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
      if (ok) {
        const saved = s.id && store.getTodo(s.id);
        lastModified.textContent = saved ? footerDates(saved) : '수정 방금 전';
      }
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
  lastModified.textContent = footerDates(todo);
}

// 편집 화면 하단: '등록 12월 3일 (수) · 수정 1일 전'
// 날짜 형식은 한 가지('6월 4일 (목)', 올해가 아니면 '2025년 6월 4일 (목)')로 통일
function footerDates(todo) {
  const parts = [];
  const created = formatDateLabel(todo.createdAt);
  if (created) parts.push(`등록 ${created}`);
  const edited = formatRelative(todo.updatedAt);
  if (edited) parts.push(`수정 ${edited}`);
  return parts.join(' · ');
}

function formatDateLabel(iso) {
  const d = iso ? new Date(iso) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  const year = d.getFullYear() !== new Date().getFullYear() ? `${d.getFullYear()}년 ` : '';
  return `${year}${formatDateShort(toDateKey(d))}`;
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

// 별 아이콘은 그대로 두고, 켜지면 CSS가 별을 채운다
function updateImportantButtons(isImportant) {
  for (const b of [btnImportant, btnImportantMb]) {
    b.classList.toggle('active', isImportant);
    b.setAttribute('aria-pressed', String(isImportant));
  }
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

// 목록 체크박스: 완료 ↔ 완료 직전 상태
// 규칙: 체크를 풀면 완료하기 직전 상태(진행·보류)로 돌아가고, 기억된 상태가 없으면 대기로
// (편집 화면의 상태 버튼은 고른 상태로 바로 바뀐다)
async function toggleDone(id) {
  const todo = store.getTodo(id);
  if (!todo) return;
  if (isDone(todo)) {
    const back = reopenStatusOf(todo);
    const ok = await store.mutate(id, { status: back }, { undoLabel: '완료 해제' });
    if (ok && back !== 'todo') showToast(`'${STATUS_LABELS[back]}' 상태로 되돌렸어요`);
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

// ════════════════════════════════════════
//  삭제 = 휴지통 이동 (30일 보관, 되돌리기 가능)
// ════════════════════════════════════════
async function onTrashClick() {
  if (!session) return;
  const s = session;

  // 아직 서버에 저장되지 않은 새 할일은 버리기만 한다
  if (!s.id) {
    clearTimeout(saveTimer);
    pendingSave = null;
    closeEditor();
    mainApp.classList.remove('editor-open');
    return;
  }

  // 입력 중이던 내용을 먼저 저장한 뒤 휴지통으로
  const id = s.id;
  subtasks.flush();
  await flushSave();
  session = null;
  closeEditor();
  mainApp.classList.remove('editor-open');
  moveToTrash(id);
}

async function moveToTrash(id) {
  const ok = await store.mutate(id, { deletedAt: new Date().toISOString() }, { undoLabel: '휴지통으로 이동' });
  if (!ok) return;
  showToast('휴지통으로 이동했어요', {
    actionLabel: '되돌리기',
    onAction: () => restoreFromTrash(id),
  });
}

async function restoreFromTrash(id) {
  const ok = await store.mutate(id, { deletedAt: null });
  if (ok) showToast('복원했어요');
}

// 영구 삭제 (휴지통에서만, 확인 창 거침)
async function deleteForever(ids) {
  const backups = ids.map(id => store.getTodo(id)).filter(Boolean);
  ids.forEach(id => store.removeLocal(id));

  const results = await Promise.all(ids.map(id =>
    store.track(id, api.todos.delete(id)).catch(() => null)));
  const failed = ids.filter((_, i) => !results[i] || results[i].success !== true);
  if (failed.length) {
    backups.filter(t => failed.includes(t.id)).forEach(t => store.addLocal(t));
    showError(`${failed.length}개를 삭제하지 못했어요`);
  } else {
    showToast(ids.length > 1 ? `${ids.length}개를 영구 삭제했어요` : '영구 삭제했어요');
  }
}

// ── 확인 창 ──
let modalAction = null;
const modalText    = document.getElementById('modalText');
const modalConfirm = document.getElementById('btnConfirm');

function openModal(text, confirmLabel, action) {
  modalText.textContent    = text;
  modalConfirm.textContent = confirmLabel;
  modalAction = action;
  deleteModal.classList.remove('hidden');
  document.getElementById('btnCancel').focus();
}

function closeModal() {
  modalAction = null;
  deleteModal.classList.add('hidden');
}

// ════════════════════════════════════════
//  목록 그리기
// ════════════════════════════════════════
function renderList() {
  drawList();
  reattachCardMenu();
}

// 카드 메뉴가 열린 채로 목록이 다시 그려지면(5초 갱신 등) 새로 그려진 같은 카드의 버튼에 다시 연결한다
function reattachCardMenu() {
  if (openMenuEl !== cardMenu || menuOwner?.isConnected) return;
  const btn = document.querySelector(`.todo-item[data-id="${CSS.escape(cardMenuId)}"] .card-more`);
  if (!btn) { closeMenu(); return; }
  menuOwner = btn;
  btn.setAttribute('aria-expanded', 'true');
}

function drawList() {
  const query   = searchInput.value;
  const q       = query.trim().toLowerCase();
  const today   = todayKey();
  const all     = store.getTodos();
  const visible = selectVisible(all, { query, filter: filterMode, today, scope, uid: myUid() });
  const { active, done } = splitByDone(visible);
  const sum = summarize(all);

  const overdue = countOverdue(all, today);

  // 상단 요약은 필터와 무관한 전체 기준 (필터별 개수는 탭에 표시)
  const parts = [`${sum.undone}개 남음`];
  if (overdue > 0)       parts.push(`지연 ${overdue}`);
  if (sum.doing > 0)     parts.push(`진행 ${sum.doing}`);
  if (sum.hold > 0)      parts.push(`보류 ${sum.hold}`);
  if (sum.important > 0) parts.push(`중요 ${sum.important}`);
  todoCount.textContent = parts.join(' · ');
  todoList.innerHTML = '';

  // 열려 있는 할일의 상태 버튼·D-day도 최신 값으로 (다른 기기에서 바뀐 경우, 완료 처리 등)
  if (currentId) {
    const cur = store.getTodo(currentId);
    if (cur && cur.deletedAt) {
      // 열려 있던 할일이 휴지통으로 갔으면(다른 기기·되돌리기 등) 편집 화면을 닫는다
      session = null;
      closeEditor();
      mainApp.classList.remove('editor-open');
      return;
    }
    if (cur) {
      updateStatusControl(cur);
      updateDueHint();
      subtasks.attach(cur);
      classify.attach(cur);
      if (document.activeElement !== recurrenceSelect) updateRecurrenceControl(cur);
      if (document.activeElement !== assigneeSelect) updateAssigneeControl(cur);
    }
  }

  renderScopeBar();
  renderFilterTabs(today);

  if (viewMode === 'board') {
    renderBoard(visible, { q, today });
    return;
  }

  if (visible.length === 0) {
    todoList.appendChild(emptyItem(q ? '검색 결과가 없습니다' : FILTER_EMPTY[filterMode]));
    return;
  }

  // 휴지통 탭: 안내 + 비우기 버튼 + 복원/영구 삭제 카드
  if (filterMode === 'trash') {
    const head = document.createElement('li');
    head.className = 'trash-head';
    head.innerHTML = `
      <span>30일이 지나면 자동으로 영구 삭제돼요</span>
      <button type="button" class="btn-empty-trash">휴지통 비우기</button>`;
    head.querySelector('button').addEventListener('click', () => {
      const ids = store.getTodos().filter(t => t.deletedAt).map(t => t.id);
      openModal(`휴지통의 ${ids.length}개를 모두 영구 삭제할까요?`, '모두 영구 삭제', () => deleteForever(ids));
    });
    todoList.appendChild(head);
    visible.forEach(todo => todoList.appendChild(trashItem(todo, { q })));
    return;
  }

  // 완료 탭: 접이식 섹션 없이 완료 항목만 바로 보여준다
  if (filterMode === 'done') {
    visible.forEach(todo => todoList.appendChild(todoItem(todo, { q, today })));
    return;
  }

  if (active.length === 0) {
    todoList.appendChild(emptyItem(q ? '진행 중인 검색 결과가 없습니다' : '남은 할일이 없어요'));
  }
  active.forEach(todo => todoList.appendChild(todoItem(todo, { q, today })));

  if (done.length > 0) {
    // 검색 중에는 완료 항목도 바로 보이게 펼친다
    const collapsed = doneCollapsed && !q;
    const header = document.createElement('li');
    header.className = 'done-section';
    header.innerHTML = `
      <button type="button" class="done-toggle" aria-expanded="${!collapsed}">
        ${icon('chevron', 'done-caret' + (collapsed ? ' collapsed' : ''))}완료됨 ${done.length}개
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

// ════════════════════════════════════════
//  칸반 보드 (2차-2)
//  상태별 4열, 카드를 다른 열로 끌어다 놓으면 상태 변경
// ════════════════════════════════════════
const boardEl = document.getElementById('board');
const BOARD_COLUMNS = ['todo', 'doing', 'hold', 'done'];
const BOARD_DONE_LIMIT = 30; // 완료 열은 최근 완료 30개만

function renderBoard(visible, { q, today }) {
  boardEl.innerHTML = '';
  for (const status of BOARD_COLUMNS) {
    let items = visible.filter(t => statusOf(t) === status);
    const total = items.length;
    if (status === 'done') {
      items = items
        .sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''))
        .slice(0, BOARD_DONE_LIMIT);
    }

    const col = document.createElement('div');
    col.className = `board-col board-${status}`;
    col.dataset.status = status;
    col.innerHTML = `
      <div class="board-col-head">
        <span class="board-col-title">${STATUS_LABELS[status]}</span>
        <span class="board-col-count">${total}</span>
      </div>
      <ul class="board-cards" aria-label="${STATUS_LABELS[status]} ${total}개"></ul>`;
    const ul = col.querySelector('ul');

    items.forEach(todo => {
      const li = todoItem(todo, { q, today });
      li.draggable = true;
      li.addEventListener('dragstart', (e) => {
        e.dataTransfer.setData('text/plain', todo.id);
        e.dataTransfer.effectAllowed = 'move';
        li.classList.add('dragging');
      });
      li.addEventListener('dragend', () => li.classList.remove('dragging'));
      ul.appendChild(li);
    });
    if (status === 'done' && total > BOARD_DONE_LIMIT) {
      const more = document.createElement('li');
      more.className = 'board-more';
      more.textContent = `최근 ${BOARD_DONE_LIMIT}개만 표시 · 나머지는 목록의 '완료' 탭에서`;
      ul.appendChild(more);
    }
    if (total === 0) {
      const empty = document.createElement('li');
      empty.className = 'board-empty';
      empty.textContent = '여기로 끌어다 놓기';
      ul.appendChild(empty);
    }

    // 끌어다 놓기
    col.addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; col.classList.add('drop-target'); });
    col.addEventListener('dragleave', (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove('drop-target'); });
    col.addEventListener('drop', (e) => {
      e.preventDefault();
      col.classList.remove('drop-target');
      const id = e.dataTransfer.getData('text/plain');
      if (id) setStatus(id, status);
    });

    boardEl.appendChild(col);
  }
}

// 휴지통 카드: 열어서 편집하지 않고 복원·영구 삭제만 한다
function trashItem(todo, { q }) {
  const li = document.createElement('li');
  li.className = 'todo-item trashed';
  li.dataset.id = todo.id;
  const title = displayTitle(todo);
  const left  = trashDaysLeft(todo);
  li.innerHTML = `
    <div class="todo-item-content">
      <div class="todo-item-title">${q ? highlight(title, q) : escapeHtml(title)}</div>
      <div class="todo-item-meta"><span class="due-badge">${left > 0 ? `${left}일 후 영구 삭제` : '곧 영구 삭제'}</span></div>
    </div>
    <div class="trash-actions">
      <button type="button" class="btn-restore">복원</button>
      <button type="button" class="btn-purge" aria-label="영구 삭제">영구 삭제</button>
    </div>`;
  li.querySelector('.btn-restore').addEventListener('click', () => restoreFromTrash(todo.id));
  li.querySelector('.btn-purge').addEventListener('click', () =>
    openModal(`'${title}'을(를) 영구 삭제할까요?`, '영구 삭제', () => deleteForever([todo.id])));
  return li;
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
  // 카드 2번째 줄(메타): 담당 · 상태 · D-day · 하위 할일 2/5 · 반복 · 프로젝트 · #태그 — 있는 것만
  // 대기(기본)·완료(체크박스로 표시)는 배지 생략, 진행·보류만 표시
  const projectTag = todo.project ? `<span class="card-project" title="${escapeHtml(todo.project)}">${icon('folder', 'ic-sm')}<span class="card-project-name">${escapeHtml(todo.project)}</span></span>` : '';
  // 팀 공간: 담당자 표시 (개인 공간에서는 담당자 개념이 없음)
  const assigneeTag = teamView.isTeamSpace() && todo.assigneeId
    ? `<span class="card-assignee${todo.assigneeId === myUid() ? ' me' : ''}" title="담당 ${escapeHtml(todo.assigneeName || '')}">
         <span class="avatar sm" aria-hidden="true">${escapeHtml(initialOf(todo.assigneeName))}</span>${todo.assigneeId === myUid() ? '나' : escapeHtml(todo.assigneeName || '')}
       </span>`
    : '';
  const repeatTag = todo.recurrence && !done
    ? `<span class="card-repeat" title="${recurrenceLabel(todo.recurrence)} 반복">${icon('repeat', 'ic-sm')}${recurrenceLabel(todo.recurrence)}</span>`
    : '';
  // 태그를 누르면 그 태그로 묶어 보기
  const tagChips = tagsOf(todo)
    .map(t => `<button type="button" class="card-tag${scope.tag === t ? ' active' : ''}" data-tag="${escapeHtml(t)}">#${escapeHtml(t)}</button>`)
    .join('');
  const statusBadge = (status === 'doing' || status === 'hold')
    ? `<span class="status-badge status-${status}">${STATUS_LABELS[status]}</span>`
    : '';
  const dueBadge = todo.dueDate
    ? `<span class="due-badge ${dueBadgeClass(todo, today)}" title="마감 ${formatDateShort(todo.dueDate)}">${formatDueLabel(todo.dueDate, today, { done })}</span>`
    : '';
  // 작성자 표시는 개인용 앱에서 의미가 없어 숨김 (authorName/authorId 데이터는 3차 담당자 기능을 위해 유지)
  const starTag = todo.important ? `<span class="todo-item-star" title="중요">${icon('star')}<span class="sr-only">중요</span></span>` : '';
  // 하위 할일 진행률: 메타 줄 안에 '작은 막대 + 2/5'
  const prog = progressOf(todo);
  const progress = prog.total
    ? `<span class="card-progress" title="하위 할일 ${prog.done}/${prog.total} 완료">
         <span class="progress" role="progressbar" aria-label="하위 할일 진행률" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${prog.pct}">
           <span class="progress-bar" style="width:${prog.pct}%"></span>
         </span>
         <span class="progress-text">${prog.done}/${prog.total}</span>
       </span>`
    : '';
  const meta = `${assigneeTag}${statusBadge}${dueBadge}${progress}${repeatTag}${projectTag}${tagChips}`;

  li.innerHTML = `
    <div class="todo-check-wrap">
      <input type="checkbox" class="todo-checkbox" ${done ? 'checked' : ''} aria-label="완료 표시">
    </div>
    <div class="todo-item-content">
      <div class="todo-item-head">
        <div class="todo-item-title">${q ? highlight(title, q) : escapeHtml(title)}</div>
        ${starTag}
      </div>
      ${meta.trim() ? `<div class="todo-item-meta">${meta}</div>` : ''}
    </div>
    <button type="button" class="card-more" aria-label="'${escapeHtml(title)}' 메뉴 (상태 변경)" aria-haspopup="menu" aria-expanded="false" aria-controls="cardMenu">${icon('more')}</button>
  `;

  li.querySelector('.todo-checkbox').addEventListener('change', (e) => {
    e.stopPropagation();
    toggleDone(todo.id);
  });
  const moreBtn = li.querySelector('.card-more');
  moreBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (menuOwner === moreBtn) closeMenu(); else openCardMenu(moreBtn, todo.id);
  });
  // 끌어다 놓기가 ⋯ 버튼에서 시작되지 않도록
  moreBtn.addEventListener('mousedown', (e) => e.stopPropagation());
  li.querySelectorAll('.card-tag').forEach(btn => btn.addEventListener('click', (e) => {
    e.stopPropagation();
    const tag = btn.dataset.tag;
    setScope({ tag: scope.tag === tag ? '' : tag });
  }));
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
  return formatDateLabel(iso);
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
