// 채팅(chat-client)도 같은 주소로 연결한다
export const BASE_URL = 'https://claude-todo-service.onrender.com';

// ── 로그인 토큰 ──
// idToken: 요청마다 보내는 출입증 (1시간이면 만료)
// refreshToken: 만료된 idToken 대신 새 idToken을 받는 데 쓰는 값 (로그아웃하면 서버가 폐기)
export function getToken() { return localStorage.getItem('idToken'); }
export function setToken(token, refreshToken) {
  localStorage.setItem('idToken', token);
  if (refreshToken) localStorage.setItem('refreshToken', refreshToken); // 없으면 기존 값 유지
}
export function clearToken() {
  localStorage.removeItem('idToken');
  localStorage.removeItem('refreshToken');
  localStorage.removeItem('uid');
}

// 새 idToken 받기. 여러 요청이 동시에 401을 받아도 서버에는 한 번만 묻는다
// (진행 중인 갱신이 있으면 그 결과를 함께 기다림). 성공하면 새 idToken, 실패하면 null.
// 채팅(chat-client)도 연결이 거부되면 이 함수로 토큰을 갱신한다.
let refreshing = null;
export function refreshSession() {
  if (!refreshing) refreshing = doRefresh().finally(() => { refreshing = null; });
  return refreshing;
}

async function doRefresh() {
  const refreshToken = localStorage.getItem('refreshToken');
  if (!refreshToken) return null; // 이 기능 이전에 로그인한 경우 → 다시 로그인
  try {
    const res = await fetch(`${BASE_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    if (res.status !== 200) return null;
    const data = await res.json();
    if (!data?.idToken) return null;
    setToken(data.idToken, data.refreshToken);
    return data.idToken;
  } catch {
    return null; // 네트워크 오류
  }
}

function send(path, options, token) {
  return fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
}

async function request(path, options = {}) {
  const token = getToken();
  let res = await send(path, options, token);

  // 로그인·회원가입 등 인증 API의 401은 "비밀번호 틀림" 같은 정상적인 실패이므로
  // 갱신·리다이렉트하지 않고 응답 메시지를 그대로 호출부에 돌려준다
  if (res.status === 401 && !path.startsWith('/api/auth/')) {
    // 그사이 다른 요청이 이미 새 토큰을 받아 두었으면 그것을 쓰고, 아니면 한 번 갱신한다
    const current = getToken();
    const fresh = current && current !== token ? current : await refreshSession();
    if (fresh) res = await send(path, options, fresh); // 재시도는 한 번만
    if (res.status === 401) {
      clearToken();
      window.location.href = 'index.html';
      return null;
    }
  }

  return res.json();
}

// 할일 API가 향하는 공간: null = 내 할일(/api/todos), 팀 ID = 팀 할일(/api/teams/:id/todos)
let spaceTeamId = null;
export function setSpace(teamId) { spaceTeamId = teamId || null; }
const todosBase = () => (spaceTeamId ? `/api/teams/${spaceTeamId}/todos` : '/api/todos');

export const api = {
  auth: {
    login:          (email, password)            => request('/api/auth/login',           { method: 'POST', body: { email, password } }),
    signup:         (email, password, name, org) => request('/api/auth/signup',          { method: 'POST', body: { email, password, name, org } }),
    logout:         ()                           => request('/api/auth/logout',          { method: 'POST' }),
    forgotPassword: (email)                      => request('/api/auth/forgot-password', { method: 'POST', body: { email } }),
  },
  users: {
    me: () => request('/api/users/me'),
  },
  todos: {
    list:   ()            => request(todosBase()),
    create: (authorName)  => request(todosBase(),             { method: 'POST',   body: { authorName } }),
    update: (id, updates) => request(`${todosBase()}/${id}`,  { method: 'PATCH',  body: updates }),
    delete: (id)          => request(`${todosBase()}/${id}`,  { method: 'DELETE' }),
  },
  teams: {
    list:         ()              => request('/api/teams'),
    create:       (name)          => request('/api/teams',                          { method: 'POST',   body: { name } }),
    rename:       (id, name)      => request(`/api/teams/${id}`,                    { method: 'PATCH',  body: { name } }),
    remove:       (id)            => request(`/api/teams/${id}`,                    { method: 'DELETE' }),
    addMember:    (id, email)     => request(`/api/teams/${id}/members`,            { method: 'POST',   body: { email } }),
    removeMember: (id, uid)       => request(`/api/teams/${id}/members/${uid}`,     { method: 'DELETE' }),
  },
};
