// 편집 화면의 프로젝트·태그 입력
// - 프로젝트: 하나, 기존 프로젝트 자동완성(datalist), 입력을 마치면(change) 저장
// - 태그: 여러 개, Enter·쉼표로 추가, × 또는 빈 칸에서 Backspace로 삭제, 바로 저장

import * as store from './store.js';
import { tagsOf, normalizeTag, allTags, allProjects, TAG_LIMIT } from './todo-model.js';
import { showToast } from './toast.js';

const wrap         = document.getElementById('classifyWrap');
const projectInput = document.getElementById('projectInput');
const projectList  = document.getElementById('projectOptions');
const tagBox       = document.getElementById('tagBox');
const tagInput     = document.getElementById('tagInput');
const tagList      = document.getElementById('tagOptions');

let todoId = null;
let tags   = [];

export function init() {
  projectInput.addEventListener('change', saveProject);
  projectInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); projectInput.blur(); }
  });

  tagInput.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addTag(tagInput.value);
    } else if (e.key === 'Backspace' && tagInput.value === '' && tags.length) {
      removeTag(tags[tags.length - 1]);
    }
  });
  // 붙여넣기 등으로 쉼표가 들어오면 나눠서 추가
  tagInput.addEventListener('input', () => {
    if (tagInput.value.includes(',')) tagInput.value.split(',').forEach(addTag);
  });
  // 입력하다 다른 곳을 누르면 입력한 태그를 추가 (자동완성에서 고른 뒤 나가도 추가됨)
  tagInput.addEventListener('blur', () => { if (tagInput.value.trim()) addTag(tagInput.value, { refocus: false }); });
  tagBox.addEventListener('click', (e) => { if (e.target === tagBox) tagInput.focus(); });
}

export function open(todo) {
  todoId = todo ? todo.id : null;
  projectInput.value = todo ? (todo.project || '') : '';
  tags = todo ? tagsOf(todo) : [];
  refreshOptions();
  render();
}

// 새 할일이 서버에 만들어지면 입력을 켠다
export function attach(todo) {
  if (todoId || !todo) return;
  todoId = todo.id;
  render();
}

function refreshOptions() {
  const all = store.getTodos();
  projectList.innerHTML = allProjects(all).map(p => `<option value="${escapeAttr(p)}"></option>`).join('');
  tagList.innerHTML     = allTags(all).map(t => `<option value="${escapeAttr(t)}"></option>`).join('');
}

function saveProject() {
  if (!todoId) return;
  const value = projectInput.value.trim().slice(0, 30);
  projectInput.value = value;
  const current = store.getTodo(todoId);
  if ((current?.project || '') === value) return;
  store.mutate(todoId, { project: value || null });
}

function saveTags() {
  if (!todoId) return;
  store.mutate(todoId, { tags: tags.length ? [...tags] : null });
}

function addTag(raw, { refocus = true } = {}) {
  const tag = normalizeTag(raw);
  tagInput.value = '';
  if (!tag || !todoId) return;
  if (tags.includes(tag)) return;
  if (tags.length >= TAG_LIMIT) {
    showToast(`태그는 ${TAG_LIMIT}개까지 붙일 수 있어요`, { type: 'error' });
    return;
  }
  tags.push(tag);
  render();
  saveTags();
  if (refocus) tagInput.focus();
}

function removeTag(tag) {
  tags = tags.filter(t => t !== tag);
  render();
  saveTags();
  tagInput.focus();
}

function render() {
  const enabled = !!todoId;
  wrap.classList.toggle('disabled', !enabled);
  projectInput.disabled = !enabled;
  tagInput.disabled     = !enabled;

  tagBox.querySelectorAll('.tag-chip').forEach(el => el.remove());
  tags.forEach(tag => {
    const chip = document.createElement('span');
    chip.className = 'tag-chip';
    chip.textContent = `#${tag}`;
    const x = document.createElement('button');
    x.type = 'button';
    x.className = 'tag-chip-x';
    x.textContent = '×';
    x.setAttribute('aria-label', `태그 ${tag} 삭제`);
    x.addEventListener('click', () => removeTag(tag));
    chip.appendChild(x);
    tagBox.insertBefore(chip, tagInput);
  });
}

function escapeAttr(s) {
  return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}
