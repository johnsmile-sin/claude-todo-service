// api.js 로그인 유지(토큰 자동 갱신) 테스트 — fetch/localStorage를 가짜로 바꿔서 실행
import test from 'node:test';
import assert from 'node:assert/strict';

// ── 가짜 브라우저 ──
const storage = new Map();
globalThis.localStorage = {
  getItem: (k) => (storage.has(k) ? storage.get(k) : null),
  setItem: (k, v) => storage.set(k, String(v)),
  removeItem: (k) => storage.delete(k),
};
globalThis.window = { location: { href: '' } };

// 가짜 서버: 유효한 idToken 하나만 통과, /api/auth/refresh는 테스트마다 동작을 바꾼다
let validToken;
let refreshBehavior;           // 'ok' | 'fail' | 'network'
let refreshCalls;
let releaseRefresh = null;     // 설정되면 갱신 응답을 붙잡아 두었다가 이 함수를 부를 때 보낸다
let seenAuthHeaders;

const json = (status, body) => ({ status, json: async () => body });

globalThis.fetch = async (url, opts = {}) => {
  const path = new URL(url).pathname;
  if (path === '/api/auth/refresh') {
    refreshCalls++;
    if (refreshBehavior === 'network') throw new Error('network down');
    const respond = () => {
      if (refreshBehavior === 'fail') return json(401, { code: 'TOKEN_EXPIRED' });
      const { refreshToken } = JSON.parse(opts.body);
      assert.equal(refreshToken, 'refresh-1'); // 저장해 둔 refreshToken을 보냈는지
      validToken = `id-${refreshCalls + 1}`;
      return json(200, { idToken: validToken, refreshToken: 'refresh-2', uid: 'u1' });
    };
    if (releaseRefresh === 'hold') {
      return new Promise((resolve) => { releaseRefresh = () => resolve(respond()); });
    }
    return respond();
  }
  if (path === '/api/auth/login') return json(401, { message: '아이디 또는 비밀번호가 틀렸습니다' });

  const auth = opts.headers?.Authorization;
  seenAuthHeaders.push(auth);
  if (auth !== `Bearer ${validToken}`) return json(401, { error: 'Invalid token' });
  return json(200, [{ id: 'a', title: 'A' }]);
};

const { api, setToken, clearToken, getToken, refreshSession } = await import('../memo-app/api.js');

// 테스트마다: 만료된 idToken(id-old)과 refreshToken(refresh-1)으로 로그인된 상태에서 시작
function loggedInWithExpiredToken() {
  storage.clear();
  storage.set('uid', 'u1');
  setToken('id-old', 'refresh-1');
  validToken = 'id-1-not-yet';   // 서버는 id-old를 거부
  refreshBehavior = 'ok';
  refreshCalls = 0;
  releaseRefresh = null;
  seenAuthHeaders = [];
  window.location.href = '';
}

test('401 → 토큰 갱신 → 같은 요청 재시도 성공, 새 토큰 저장, 로그인 화면으로 가지 않음', async () => {
  loggedInWithExpiredToken();
  const data = await api.todos.list();
  assert.deepEqual(data, [{ id: 'a', title: 'A' }]);
  assert.equal(refreshCalls, 1);
  assert.equal(getToken(), 'id-2');
  assert.equal(localStorage.getItem('refreshToken'), 'refresh-2');
  assert.deepEqual(seenAuthHeaders, ['Bearer id-old', 'Bearer id-2']);
  assert.equal(window.location.href, '');
});

test('동시에 여러 요청이 401을 받아도 갱신은 한 번만', async () => {
  loggedInWithExpiredToken();
  releaseRefresh = 'hold'; // 첫 갱신 응답을 붙잡아 나머지 요청이 401을 받을 시간을 준다
  const pending = [api.todos.list(), api.teams.list(), api.users.me()];
  while (typeof releaseRefresh !== 'function') await new Promise((r) => setTimeout(r, 1));
  await new Promise((r) => setTimeout(r, 5));
  releaseRefresh();
  const results = await Promise.all(pending);
  assert.equal(refreshCalls, 1);
  for (const r of results) assert.deepEqual(r, [{ id: 'a', title: 'A' }]);
  assert.equal(window.location.href, '');
});

test('다른 요청이 이미 갱신해 두었으면 다시 갱신하지 않고 새 토큰으로 재시도', async () => {
  loggedInWithExpiredToken();
  await refreshSession();           // 먼저 갱신 (id-2)
  assert.equal(refreshCalls, 1);
  // 오래된 토큰으로 보낸 요청이 늦게 401을 받은 상황을 만든다
  storage.set('idToken', 'id-old');
  const origGet = localStorage.getItem;
  let first = true;
  localStorage.getItem = (k) => {
    if (k === 'idToken' && !first) return 'id-2';
    if (k === 'idToken') { first = false; return 'id-old'; }
    return origGet(k);
  };
  try {
    const data = await api.todos.list();
    assert.deepEqual(data, [{ id: 'a', title: 'A' }]);
    assert.equal(refreshCalls, 1); // 추가 갱신 없음
  } finally {
    localStorage.getItem = origGet;
  }
});

test('갱신도 실패하면 토큰을 지우고 로그인 화면으로', async () => {
  loggedInWithExpiredToken();
  refreshBehavior = 'fail';
  const data = await api.todos.list();
  assert.equal(data, null);
  assert.equal(refreshCalls, 1);
  assert.equal(window.location.href, 'index.html');
  assert.equal(getToken(), null);
  assert.equal(localStorage.getItem('refreshToken'), null);
  assert.equal(localStorage.getItem('uid'), null);
});

test('네트워크 오류로 갱신하지 못해도 로그인 화면으로 (기존과 같은 동작)', async () => {
  loggedInWithExpiredToken();
  refreshBehavior = 'network';
  const data = await api.todos.list();
  assert.equal(data, null);
  assert.equal(window.location.href, 'index.html');
});

test('refreshToken이 없으면(이 기능 이전 로그인) 갱신 요청 없이 로그인 화면으로', async () => {
  loggedInWithExpiredToken();
  storage.delete('refreshToken');
  const data = await api.todos.list();
  assert.equal(data, null);
  assert.equal(refreshCalls, 0);
  assert.equal(window.location.href, 'index.html');
});

test('갱신 후 재시도도 401이면 더 반복하지 않고 로그인 화면으로', async () => {
  loggedInWithExpiredToken();
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    if (new URL(url).pathname === '/api/auth/refresh') return origFetch(url, opts);
    seenAuthHeaders.push(opts.headers?.Authorization);
    return json(401, { error: 'Invalid token' }); // 새 토큰도 거부
  };
  try {
    const data = await api.todos.list();
    assert.equal(data, null);
    assert.equal(refreshCalls, 1);
    assert.equal(seenAuthHeaders.length, 2); // 처음 1번 + 재시도 1번
    assert.equal(window.location.href, 'index.html');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('로그인 API의 401(비밀번호 틀림)은 갱신하지 않고 메시지를 그대로 돌려준다', async () => {
  loggedInWithExpiredToken();
  const data = await api.auth.login('a@b.c', 'wrong');
  assert.equal(data.message, '아이디 또는 비밀번호가 틀렸습니다');
  assert.equal(refreshCalls, 0);
  assert.equal(window.location.href, '');
});

test('setToken: refreshToken 없이 부르면 기존 refreshToken 유지 / clearToken은 모두 지움', () => {
  storage.clear();
  setToken('id-a', 'refresh-a');
  setToken('id-b');
  assert.equal(getToken(), 'id-b');
  assert.equal(localStorage.getItem('refreshToken'), 'refresh-a');
  storage.set('uid', 'u1');
  clearToken();
  assert.equal(getToken(), null);
  assert.equal(localStorage.getItem('refreshToken'), null);
  assert.equal(localStorage.getItem('uid'), null);
});
