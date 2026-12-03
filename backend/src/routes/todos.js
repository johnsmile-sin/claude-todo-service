const express        = require('express');
const router         = express.Router();
const authMiddleware = require('../middleware/auth');
const { dbRequest }  = require('../firebase-admin');
const {
  ValidationError,
  buildMigrationPatch,
  isTrashExpired,
  validateUpdate,
  newTodo,
  buildNextInstance,
} = require('../lib/todo-schema');

router.use(authMiddleware);

// Firebase push ID 형식만 허용 (경로 조작 방지)
const isValidId = (id) => /^[A-Za-z0-9_-]{1,40}$/.test(id);

// GET /api/todos
// - 예전 형식 할일은 이 사용자 것만 한 번에 이전 (앱을 열 때 자동)
// - 휴지통에서 30일 지난 항목은 목록에서 빼고 DB에서도 정리
// - 휴지통 항목(30일 이내)은 deletedAt과 함께 내려주고, 화면에서 걸러서 보여준다
router.get('/', async (req, res) => {
  try {
    const data = (await dbRequest('GET', `/todos/${req.uid}`, null, req.idToken)) || {};

    const multiPatch = {};
    const todos = [];
    const now = Date.now();

    for (const [id, val] of Object.entries(data)) {
      if (!val || typeof val !== 'object') continue;

      if (isTrashExpired(val, now)) {
        multiPatch[id] = null; // 완전 삭제
        continue;
      }

      const patch = buildMigrationPatch(val);
      if (patch) {
        for (const [k, v] of Object.entries(patch)) multiPatch[`${id}/${k}`] = v;
        Object.assign(val, patch);
      }
      todos.push({ id, ...val });
    }

    if (Object.keys(multiPatch).length) {
      // 이전·정리는 목록 응답을 막지 않도록 실패해도 로그만 남긴다 (다음 조회 때 재시도)
      try {
        await dbRequest('PATCH', `/todos/${req.uid}`, multiPatch, req.idToken);
      } catch (err) {
        console.error('[todos migrate/purge]', err.message);
      }
    }

    res.json(todos);
  } catch (err) {
    console.error('[todos GET]', err.message);
    res.status(500).json({ message: '할일을 불러오는데 실패했습니다' });
  }
});

// POST /api/todos
router.post('/', async (req, res) => {
  try {
    const todo   = newTodo({ authorName: req.body?.authorName, authorId: req.uid });
    const result = await dbRequest('POST', `/todos/${req.uid}`, todo, req.idToken);
    res.json({ id: result.name, ...todo });
  } catch (err) {
    console.error('[todos POST]', err.message);
    res.status(500).json({ message: '할일 생성에 실패했습니다' });
  }
});

// PATCH /api/todos/:id
router.patch('/:id', async (req, res) => {
  if (!isValidId(req.params.id)) return res.status(400).json({ message: '잘못된 할일 ID입니다' });

  const path = `/todos/${req.uid}/${req.params.id}`;
  try {
    // 상태가 바뀌는 경우에만 현재 값을 읽는다 (완료 시각 유지 판단)
    const changesStatus = req.body && ('status' in req.body || 'done' in req.body);
    const current = changesStatus ? (await dbRequest('GET', path, null, req.idToken)) : {};
    if (changesStatus && !current) return res.status(404).json({ message: '할일을 찾을 수 없습니다' });

    const updates = validateUpdate(req.body, current || {});
    await dbRequest('PATCH', path, updates, req.idToken);

    // 반복 할일을 완료하면 다음 회차를 만든다 (한 번만 — 완료 해제 후 다시 완료해도 중복 생성 안 함)
    let spawned = null;
    const merged = { ...(current || {}), ...updates };
    if (changesStatus && updates.status === 'done' && current.status !== 'done' &&
        merged.recurrence && !current.nextSpawnedId && !merged.deletedAt) {
      try {
        const next   = buildNextInstance(merged, { authorId: req.uid });
        const result = await dbRequest('POST', `/todos/${req.uid}`, next, req.idToken);
        await dbRequest('PATCH', path, { nextSpawnedId: result.name }, req.idToken);
        updates.nextSpawnedId = result.name;
        spawned = { id: result.name, ...next };
      } catch (err) {
        // 완료 처리 자체는 성공했으므로 응답은 성공으로, 다음 회차 생성 실패만 기록
        console.error('[todos recurrence]', err.message);
      }
    }

    res.json({ success: true, updates, spawned });
  } catch (err) {
    if (err instanceof ValidationError) return res.status(400).json({ message: err.message });
    console.error('[todos PATCH]', err.message);
    res.status(500).json({ message: '할일 수정에 실패했습니다' });
  }
});

// DELETE /api/todos/:id  (완전 삭제 — 휴지통 이동은 PATCH deletedAt 사용)
router.delete('/:id', async (req, res) => {
  if (!isValidId(req.params.id)) return res.status(400).json({ message: '잘못된 할일 ID입니다' });
  try {
    await dbRequest('DELETE', `/todos/${req.uid}/${req.params.id}`, null, req.idToken);
    res.json({ success: true });
  } catch (err) {
    console.error('[todos DELETE]', err.message);
    res.status(500).json({ message: '할일 삭제에 실패했습니다' });
  }
});

module.exports = router;
