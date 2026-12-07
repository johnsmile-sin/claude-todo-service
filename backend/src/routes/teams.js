// 팀 공간: /api/teams
// 팀 데이터는 서비스 계정(adminDb)으로만 읽고 쓴다 → 모든 요청에서 팀원 여부를 먼저 확인한다
const express        = require('express');
const authMiddleware = require('../middleware/auth');
const { auth, adminDb } = require('../firebase-admin');
const { ValidationError } = require('../lib/todo-schema');
const { createTodoRouter, isValidId } = require('../lib/todo-router');
const {
  TEAM_LIMITS, validateTeamName, normalizeEmail, isMember, isOwner, publicTeam, validateAssignee,
} = require('../lib/team-schema');
const { teamChatDeletePatch } = require('../chat/chat-store');

const router = express.Router();
router.use(authMiddleware);

const fail = (res, err, label) => {
  if (err instanceof ValidationError) return res.status(400).json({ message: err.message });
  console.error(`[teams ${label}]`, err.message);
  return res.status(500).json({ message: '팀 요청을 처리하지 못했습니다' });
};

// 내 프로필 (이름·이메일) — 팀원 목록 표시용
async function profileOf(uid) {
  const p = (await adminDb('GET', `/users/${uid}`)) || {};
  return { name: p.name || '', email: p.email || '' };
}

// :teamId가 붙은 요청은 팀을 읽고 팀원인지 확인 → req.team
async function loadTeam(req, res, next) {
  const { teamId } = req.params;
  if (!isValidId(teamId)) return res.status(400).json({ message: '잘못된 팀 ID입니다' });
  try {
    const team = await adminDb('GET', `/teams/${teamId}`);
    // 팀이 없거나 팀원이 아니면 똑같이 404 (팀 존재 여부를 노출하지 않음)
    if (!team || !isMember(team, req.uid)) return res.status(404).json({ message: '팀을 찾을 수 없습니다' });
    req.team = team;
    req.teamId = teamId;
    next();
  } catch (err) { fail(res, err, 'load'); }
}

const ownerOnly = (req, res, next) =>
  isOwner(req.team, req.uid) ? next() : res.status(403).json({ message: '팀장만 할 수 있어요' });

// GET /api/teams — 내가 속한 팀 목록
router.get('/', async (req, res) => {
  try {
    const index = (await adminDb('GET', `/userTeams/${req.uid}`)) || {};
    const teams = [];
    for (const teamId of Object.keys(index)) {
      const team = await adminDb('GET', `/teams/${teamId}`);
      if (team && isMember(team, req.uid)) teams.push(publicTeam(teamId, team, req.uid));
      else await adminDb('DELETE', `/userTeams/${req.uid}/${teamId}`); // 끊어진 색인 정리
    }
    res.json(teams);
  } catch (err) { fail(res, err, 'list'); }
});

// POST /api/teams { name } — 팀 만들기 (만든 사람이 팀장)
router.post('/', async (req, res) => {
  try {
    const name = validateTeamName(req.body?.name);
    const index = (await adminDb('GET', `/userTeams/${req.uid}`)) || {};
    if (Object.keys(index).length >= TEAM_LIMITS.teamsPerUser) {
      throw new ValidationError(`팀은 ${TEAM_LIMITS.teamsPerUser}개까지 참여할 수 있어요`);
    }
    const me = await profileOf(req.uid);
    const now = new Date().toISOString();
    const team = {
      name, ownerId: req.uid, createdAt: now,
      members: { [req.uid]: { ...me, role: 'owner', joinedAt: now } },
    };
    const { name: teamId } = await adminDb('POST', '/teams', team);
    await adminDb('PUT', `/userTeams/${req.uid}/${teamId}`, true);
    res.json(publicTeam(teamId, team, req.uid));
  } catch (err) { fail(res, err, 'create'); }
});

// GET /api/teams/:teamId
router.get('/:teamId', loadTeam, (req, res) => res.json(publicTeam(req.teamId, req.team, req.uid)));

// PATCH /api/teams/:teamId { name } — 이름 바꾸기 (팀장)
router.patch('/:teamId', loadTeam, ownerOnly, async (req, res) => {
  try {
    const name = validateTeamName(req.body?.name);
    await adminDb('PATCH', `/teams/${req.teamId}`, { name });
    res.json(publicTeam(req.teamId, { ...req.team, name }, req.uid));
  } catch (err) { fail(res, err, 'rename'); }
});

// DELETE /api/teams/:teamId — 팀 삭제 (팀장). 팀 할일·팀 채팅방도 함께 삭제
router.delete('/:teamId', loadTeam, ownerOnly, async (req, res) => {
  try {
    const memberUids = Object.keys(req.team.members || {});
    const patch = {
      [`teams/${req.teamId}`]: null,
      [`teamTodos/${req.teamId}`]: null,
      ...teamChatDeletePatch(req.teamId, memberUids), // 채팅: 방 정보·메시지·중복 색인·읽은 위치
    };
    for (const uid of memberUids) patch[`userTeams/${uid}/${req.teamId}`] = null;
    await adminDb('PATCH', '/', patch);
    res.json({ success: true });
  } catch (err) { fail(res, err, 'delete'); }
});

// POST /api/teams/:teamId/members { email } — 팀원 추가 (팀장, 가입한 사용자만)
router.post('/:teamId/members', loadTeam, ownerOnly, async (req, res) => {
  try {
    const email = normalizeEmail(req.body?.email);
    if (Object.keys(req.team.members || {}).length >= TEAM_LIMITS.members) {
      throw new ValidationError(`팀원은 ${TEAM_LIMITS.members}명까지 가능합니다`);
    }
    let user;
    try {
      user = await auth.getUserByEmail(email);
    } catch (err) {
      if (err.code === 'auth/user-not-found') {
        return res.status(404).json({ message: '가입하지 않은 이메일이에요. 먼저 송아지 To do 앱에 가입하도록 안내해 주세요' });
      }
      throw err;
    }
    if (isMember(req.team, user.uid)) throw new ValidationError('이미 팀원이에요');

    const index = (await adminDb('GET', `/userTeams/${user.uid}`)) || {};
    if (Object.keys(index).length >= TEAM_LIMITS.teamsPerUser) {
      throw new ValidationError('그 사용자는 더 이상 팀에 참여할 수 없어요 (최대 10개)');
    }
    const p = await profileOf(user.uid);
    const member = { name: p.name || user.displayName || '', email: p.email || user.email || email, role: 'member', joinedAt: new Date().toISOString() };
    await adminDb('PATCH', '/', {
      [`teams/${req.teamId}/members/${user.uid}`]: member,
      [`userTeams/${user.uid}/${req.teamId}`]: true,
    });
    const team = { ...req.team, members: { ...req.team.members, [user.uid]: member } };
    res.json(publicTeam(req.teamId, team, req.uid));
  } catch (err) { fail(res, err, 'invite'); }
});

// DELETE /api/teams/:teamId/members/:uid — 내보내기(팀장) 또는 나가기(본인)
router.delete('/:teamId/members/:memberId', loadTeam, async (req, res) => {
  const { memberId } = req.params;
  try {
    const self = memberId === req.uid;
    if (!self && !isOwner(req.team, req.uid)) return res.status(403).json({ message: '팀장만 팀원을 내보낼 수 있어요' });
    if (isOwner(req.team, memberId)) throw new ValidationError('팀장은 나갈 수 없어요. 팀을 삭제하거나 그대로 두세요');
    if (!isMember(req.team, memberId)) return res.status(404).json({ message: '팀원이 아니에요' });
    await adminDb('PATCH', '/', {
      [`teams/${req.teamId}/members/${memberId}`]: null,
      [`userTeams/${memberId}/${req.teamId}`]: null,
    });
    res.json({ success: true });
  } catch (err) { fail(res, err, 'remove'); }
});

// 팀 할일: /api/teams/:teamId/todos — 개인 할일과 같은 규칙 + 담당자
router.use('/:teamId/todos', loadTeam, createTodoRouter({
  base: (req) => `/teamTodos/${req.teamId}`,
  db:   () => adminDb,
  alwaysLoadCurrent: true,
  extraUpdate: async (req, body) => {
    if (!('assigneeId' in body)) return {};
    const out = validateAssignee(req.team, body.assigneeId);
    delete body.assigneeId;
    return out;
  },
}));

module.exports = router;
