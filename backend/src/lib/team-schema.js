// 팀 공간 데이터 규칙 — 순수 함수 (backend/test/team-schema.test.js)
//
// DB 구조 (서비스 계정만 접근, 클라이언트 보안 규칙에는 없음 = 기본 차단)
//   teams/{teamId}         { name, ownerId, createdAt, members: { [uid]: { name, email, role, joinedAt } } }
//   userTeams/{uid}/{teamId}  true   — 내가 속한 팀 목록 색인
//   teamTodos/{teamId}/{todoId}  할일 (개인 할일과 같은 형식 + assigneeId, assigneeName)

const { ValidationError } = require('./todo-schema');

const TEAM_LIMITS = { name: 30, members: 20, teamsPerUser: 10 };

function validateTeamName(v) {
  if (typeof v !== 'string') throw new ValidationError('팀 이름을 입력해 주세요');
  const name = v.trim();
  if (!name) throw new ValidationError('팀 이름을 입력해 주세요');
  if (name.length > TEAM_LIMITS.name) throw new ValidationError(`팀 이름은 ${TEAM_LIMITS.name}자 이하여야 합니다`);
  return name;
}

function normalizeEmail(v) {
  const email = String(v || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ValidationError('이메일 형식이 올바르지 않습니다');
  return email;
}

const isMember = (team, uid) => !!(team && team.members && team.members[uid]);
const isOwner  = (team, uid) => !!(team && team.ownerId === uid);

// 화면에 내려줄 팀 정보 (이메일은 같은 팀원에게만 보인다)
function publicTeam(id, team, uid) {
  const members = Object.entries(team.members || {})
    .map(([mid, m]) => ({ uid: mid, name: m.name || '', email: m.email || '', role: m.role || 'member' }))
    .sort((a, b) => (a.role === 'owner' ? -1 : b.role === 'owner' ? 1 : a.name.localeCompare(b.name, 'ko')));
  return { id, name: team.name, ownerId: team.ownerId, role: isOwner(team, uid) ? 'owner' : 'member', members };
}

// 담당자 지정 검증: 팀원만, null/'' 이면 해제
function validateAssignee(team, assigneeId) {
  if (assigneeId === null || assigneeId === '') return { assigneeId: null, assigneeName: null };
  if (typeof assigneeId !== 'string' || !isMember(team, assigneeId)) {
    throw new ValidationError('담당자는 팀원 중에서 고를 수 있습니다');
  }
  return { assigneeId, assigneeName: team.members[assigneeId].name || team.members[assigneeId].email || '' };
}

module.exports = { TEAM_LIMITS, validateTeamName, normalizeEmail, isMember, isOwner, publicTeam, validateAssignee };
