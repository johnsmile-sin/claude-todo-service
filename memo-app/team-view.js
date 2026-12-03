// 팀 공간 (3차): 공간 전환 + 팀 관리 창
// - 공간: '👤 내 할일' 또는 팀. 선택은 기억한다
// - 팀 관리: 팀 만들기, 이메일로 팀원 추가(팀장), 내보내기/나가기, 이름 변경, 팀 삭제(팀장)

import { api, setSpace } from './api.js';
import { showToast } from './toast.js';
import { initialOf } from './todo-model.js';

const spaceSelect = document.getElementById('spaceSelect');
const modal       = document.getElementById('teamModal');
const body        = document.getElementById('teamBody');
const btnClose    = document.getElementById('btnTeamClose');

const SPACE_KEY = 'space';
const MANAGE = '__manage__';

let teams = [];
let currentId = '';
let myUid = '';
let onChange = () => {};
let beforeChange = async () => {};
let switching = false;
let confirmFn = (text, label, action) => { if (window.confirm(text)) action(); };
let lastFocus = null;

export function init({ uid, beforeSpaceChange, onSpaceChange, confirm }) {
  myUid = uid;
  onChange = onSpaceChange;
  if (beforeSpaceChange) beforeChange = beforeSpaceChange;
  if (confirm) confirmFn = confirm;

  spaceSelect.addEventListener('change', () => {
    const v = spaceSelect.value;
    if (v === MANAGE) {
      spaceSelect.value = currentId;
      openManager();
      return;
    }
    switchTo(v);
  });
  btnClose.addEventListener('click', closeManager);
  modal.addEventListener('click', (e) => { if (e.target === modal) closeManager(); });
  modal.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeManager(); } });
}

// 앱 시작 시: 팀 목록을 읽고 기억된 공간을 복원. 실패해도 개인 공간으로 계속
export async function load() {
  try {
    const list = await api.teams.list();
    teams = Array.isArray(list) ? list : [];
  } catch {
    teams = [];
  }
  const saved = localStorage.getItem(SPACE_KEY) || '';
  currentId = teams.some(t => t.id === saved) ? saved : '';
  setSpace(currentId);
  renderSelect();
  return currentId;
}

export const currentTeam = () => teams.find(t => t.id === currentId) || null;
export const isTeamSpace = () => !!currentId;

async function switchTo(id) {
  if (id === currentId || switching) { spaceSelect.value = currentId; return; }
  switching = true;
  spaceSelect.disabled = true;
  try {
    await beforeChange();          // 이전 공간의 저장을 모두 마친 뒤에
    currentId = id;
    localStorage.setItem(SPACE_KEY, id);
    setSpace(id);              // 할일 API를 새 공간으로
    renderSelect();
    await onChange(currentTeam());
  } finally {
    switching = false;
    spaceSelect.disabled = false;
  }
}

function renderSelect() {
  spaceSelect.innerHTML =
    `<option value="">👤 내 할일</option>` +
    teams.map(t => `<option value="${esc(t.id)}">👥 ${esc(t.name)}</option>`).join('') +
    `<option value="${MANAGE}">⚙ 팀 만들기·관리…</option>`;
  spaceSelect.value = currentId;
  spaceSelect.classList.toggle('team', !!currentId);
}

// ── 팀 관리 창 ──
let managing = '';  // 창에서 보고 있는 팀 ('' = 새 팀 만들기 화면)

function openManager() {
  lastFocus = document.activeElement;
  managing = currentId || (teams[0] && teams[0].id) || '';
  renderManager();
  modal.classList.remove('hidden');
  btnClose.focus();
}

function closeManager() {
  modal.classList.add('hidden');
  if (lastFocus) lastFocus.focus();
}

function renderManager() {
  const team = teams.find(t => t.id === managing);
  const tabs = teams.map(t =>
    `<button type="button" class="team-tab${t.id === managing ? ' active' : ''}" data-id="${esc(t.id)}">${esc(t.name)}</button>`).join('');

  body.innerHTML = `
    <div class="team-tabs">${tabs}<button type="button" class="team-tab${!team ? ' active' : ''}" data-id="">＋ 새 팀</button></div>
    ${team ? teamDetail(team) : createForm()}
  `;

  body.querySelectorAll('.team-tab').forEach(b => b.addEventListener('click', () => { managing = b.dataset.id; renderManager(); }));

  if (!team) {
    const form = body.querySelector('#teamCreateForm');
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = form.querySelector('input').value.trim();
      if (!name) return;
      const res = await api.teams.create(name);
      if (!res || !res.id) { showToast(res?.message || '팀을 만들지 못했어요', { type: 'error' }); return; }
      teams.push(res);
      managing = res.id;
      renderSelect();
      renderManager();
      showToast(`'${res.name}' 팀을 만들었어요. 팀원을 추가해 보세요`);
    });
    form.querySelector('input').focus();
    return;
  }

  const owner = team.role === 'owner';
  body.querySelector('#btnUseTeam')?.addEventListener('click', () => { switchTo(team.id); closeManager(); });

  if (owner) {
    const invite = body.querySelector('#teamInviteForm');
    invite.addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = invite.querySelector('input');
      const email = input.value.trim();
      if (!email) return;
      const res = await api.teams.addMember(team.id, email);
      if (!res || !res.id) { showToast(res?.message || '팀원을 추가하지 못했어요', { type: 'error' }); return; }
      replaceTeam(res);
      input.value = '';
      showToast(`${email} 님을 팀원으로 추가했어요`);
    });

    body.querySelector('#btnRenameTeam').addEventListener('click', async () => {
      const name = window.prompt('새 팀 이름', team.name);
      if (!name || !name.trim() || name.trim() === team.name) return;
      const res = await api.teams.rename(team.id, name.trim());
      if (!res || !res.id) { showToast(res?.message || '이름을 바꾸지 못했어요', { type: 'error' }); return; }
      replaceTeam(res);
    });

    body.querySelector('#btnDeleteTeam').addEventListener('click', () => {
      confirmFn(`'${team.name}' 팀과 팀 할일을 모두 삭제할까요?`, '팀 삭제', async () => {
        const res = await api.teams.remove(team.id);
        if (!res || res.success !== true) { showToast(res?.message || '팀을 삭제하지 못했어요', { type: 'error' }); return; }
        dropTeam(team.id);
        showToast('팀을 삭제했어요');
      });
    });
  }

  body.querySelectorAll('.btn-member-remove').forEach(btn => btn.addEventListener('click', () => {
    const uid = btn.dataset.uid;
    const self = uid === myUid;
    const m = team.members.find(x => x.uid === uid);
    const text = self ? `'${team.name}' 팀에서 나갈까요?` : `${m?.name || m?.email} 님을 팀에서 내보낼까요?`;
    confirmFn(text, self ? '나가기' : '내보내기', async () => {
      const res = await api.teams.removeMember(team.id, uid);
      if (!res || res.success !== true) { showToast(res?.message || '처리하지 못했어요', { type: 'error' }); return; }
      if (self) { dropTeam(team.id); showToast('팀에서 나왔어요'); return; }
      replaceTeam({ ...team, members: team.members.filter(x => x.uid !== uid) });
    });
  }));
}

function teamDetail(team) {
  const owner = team.role === 'owner';
  const members = team.members.map(m => `
    <li class="member">
      <span class="avatar" aria-hidden="true">${esc(initialOf(m.name || m.email))}</span>
      <span class="member-info">
        <span class="member-name">${esc(m.name || '(이름 없음)')}${m.uid === myUid ? ' <small>(나)</small>' : ''}${m.role === 'owner' ? ' <span class="role-badge">팀장</span>' : ''}</span>
        <span class="member-email">${esc(m.email)}</span>
      </span>
      ${m.role !== 'owner' && (owner || m.uid === myUid)
        ? `<button type="button" class="btn-member-remove" data-uid="${esc(m.uid)}">${m.uid === myUid ? '나가기' : '내보내기'}</button>`
        : ''}
    </li>`).join('');

  return `
    <div class="team-detail">
      <div class="team-detail-head">
        <h3>👥 ${esc(team.name)}</h3>
        ${team.id === currentId
          ? '<span class="team-current">지금 보는 공간</span>'
          : '<button type="button" class="btn-restore" id="btnUseTeam">이 팀 공간으로 이동</button>'}
      </div>
      <p class="team-help">팀 공간의 할일은 팀원 모두가 보고 고칠 수 있어요. 할일마다 담당자를 정할 수 있어요.</p>
      <h4>팀원 ${team.members.length}명</h4>
      <ul class="member-list">${members}</ul>
      ${owner ? `
        <form id="teamInviteForm" class="team-form">
          <label class="sr-only" for="inviteEmail">추가할 팀원 이메일</label>
          <input id="inviteEmail" type="email" placeholder="팀원 이메일 (MY TODO 가입자)" autocomplete="off" required>
          <button type="submit" class="btn-primary">팀원 추가</button>
        </form>
        <div class="team-danger">
          <button type="button" class="btn-link" id="btnRenameTeam">팀 이름 바꾸기</button>
          <button type="button" class="btn-link danger" id="btnDeleteTeam">팀 삭제</button>
        </div>` : ''}
    </div>`;
}

function createForm() {
  return `
    <form id="teamCreateForm" class="team-create">
      <h3>새 팀 만들기</h3>
      <p class="team-help">팀을 만들면 팀원을 이메일로 추가하고, 할일을 함께 보며 담당자를 정할 수 있어요.<br>개인 할일(👤 내 할일)은 팀원에게 보이지 않아요.</p>
      <div class="team-form">
        <label class="sr-only" for="teamName">팀 이름</label>
        <input id="teamName" type="text" maxlength="30" placeholder="팀 이름 (예: 경영지원팀)" required>
        <button type="submit" class="btn-primary">만들기</button>
      </div>
    </form>`;
}

function replaceTeam(team) {
  teams = teams.map(t => (t.id === team.id ? team : t));
  renderSelect();
  renderManager();
  if (team.id === currentId) onChange(team, { membersOnly: true });
}

function dropTeam(id) {
  teams = teams.filter(t => t.id !== id);
  managing = teams[0] ? teams[0].id : '';
  if (currentId === id) switchTo('');
  renderSelect();
  renderManager();
}

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
