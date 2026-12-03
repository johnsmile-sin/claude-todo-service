const BASE_URL = 'https://claude-todo-service.onrender.com';

function getToken()      { return localStorage.getItem('idToken'); }
export function setToken(token) { localStorage.setItem('idToken', token); }
export function clearToken()    { localStorage.removeItem('idToken'); localStorage.removeItem('uid'); }

async function request(path, options = {}) {
  const token = getToken();
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  // 로그인·회원가입 등 인증 API의 401은 "비밀번호 틀림" 같은 정상적인 실패이므로
  // 리다이렉트하지 않고 응답 메시지를 그대로 호출부에 돌려준다
  if (res.status === 401 && !path.startsWith('/api/auth/')) {
    clearToken();
    window.location.href = 'index.html';
    return null;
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
  ai: {
    status:   ()                        => request('/api/ai/status'),
    subtasks: (title, notes, existing)  => request('/api/ai/subtasks', { method: 'POST', body: { title, notes, existing } }),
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
