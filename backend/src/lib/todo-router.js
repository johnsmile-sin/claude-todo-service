// 할일 CRUD 라우터 — 개인 공간(/api/todos)과 팀 공간(/api/teams/:teamId/todos)이 함께 쓴다
//
// options
//   base(req)            → 할일 목록이 저장된 DB 경로 (예: `/todos/${uid}`)
//   db(req)              → (method, path, body) => Promise  저장소 호출 함수
//   extraUpdate(req, body, current)
//                        → 공간별 추가 필드 검증 (예: 팀 담당자). body에서 해당 키를 지우고 검증된 값을 돌려준다
//   alwaysLoadCurrent    → 수정 전 항상 현재 값을 읽어 존재 여부를 확인 (팀 공간: 지워진 할일이 다시 생기지 않도록)

const express = require('express');
const {
  ValidationError,
  buildMigrationPatch,
  isTrashExpired,
  validateUpdate,
  newTodo,
  buildNextInstance,
} = require('./todo-schema');

// Firebase push ID 형식만 허용 (경로 조작 방지)
const isValidId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(id);

function createTodoRouter({ base, db, extraUpdate = null, alwaysLoadCurrent = false, decorateNew = null }) {
  const router = express.Router({ mergeParams: true });

  // GET — 목록
  // - 예전 형식 할일은 이 목록 것만 한 번에 이전 (앱을 열 때 자동)
  // - 휴지통에서 30일 지난 항목은 목록에서 빼고 DB에서도 정리
  router.get('/', async (req, res) => {
    try {
      const call = db(req);
      const data = (await call('GET', base(req))) || {};
      const multiPatch = {};
      const todos = [];
      const now = Date.now();

      for (const [id, val] of Object.entries(data)) {
        if (!val || typeof val !== 'object') continue;
        if (isTrashExpired(val, now)) { multiPatch[id] = null; continue; }
        const patch = buildMigrationPatch(val);
        if (patch) {
          for (const [k, v] of Object.entries(patch)) multiPatch[`${id}/${k}`] = v;
          Object.assign(val, patch);
        }
        todos.push({ id, ...val });
      }

      if (Object.keys(multiPatch).length) {
        // 이전·정리는 목록 응답을 막지 않도록 실패해도 로그만 남긴다 (다음 조회 때 재시도)
        try { await call('PATCH', base(req), multiPatch); }
        catch (err) { console.error('[todos migrate/purge]', err.message); }
      }
      res.json(todos);
    } catch (err) {
      console.error('[todos GET]', err.message);
      res.status(500).json({ message: '할일을 불러오는데 실패했습니다' });
    }
  });

  // POST — 생성
  router.post('/', async (req, res) => {
    try {
      const todo = newTodo({ authorName: req.body?.authorName, authorId: req.uid });
      if (decorateNew) decorateNew(req, todo);
      const result = await db(req)('POST', base(req), todo);
      res.json({ id: result.name, ...todo });
    } catch (err) {
      console.error('[todos POST]', err.message);
      res.status(500).json({ message: '할일 생성에 실패했습니다' });
    }
  });

  // PATCH — 수정
  router.patch('/:id', async (req, res) => {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: '잘못된 할일 ID입니다' });

    const call = db(req);
    const path = `${base(req)}/${req.params.id}`;
    try {
      const body = { ...(req.body || {}) };
      // 상태가 바뀌는 경우(완료 시각 유지 판단)나 공간이 요구할 때만 현재 값을 읽는다
      const changesStatus = 'status' in body || 'done' in body;
      const needCurrent = changesStatus || alwaysLoadCurrent;
      const current = needCurrent ? (await call('GET', path)) : {};
      if (needCurrent && !current) return res.status(404).json({ message: '할일을 찾을 수 없습니다' });

      const extra = extraUpdate ? await extraUpdate(req, body, current || {}) : {};
      const updates = { ...validateUpdate(body, current || {}), ...extra };
      await call('PATCH', path, updates);

      // 반복 할일을 완료하면 다음 회차를 만든다 (한 번만 — 완료 해제 후 다시 완료해도 중복 생성 안 함)
      let spawned = null;
      const merged = { ...(current || {}), ...updates };
      if (changesStatus && updates.status === 'done' && current.status !== 'done' &&
          merged.recurrence && !current.nextSpawnedId && !merged.deletedAt) {
        try {
          const next = buildNextInstance(merged, { authorId: req.uid });
          if (merged.assigneeId) { next.assigneeId = merged.assigneeId; next.assigneeName = merged.assigneeName || ''; }
          const result = await call('POST', base(req), next);
          await call('PATCH', path, { nextSpawnedId: result.name });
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

  // DELETE — 완전 삭제 (휴지통 이동은 PATCH deletedAt)
  router.delete('/:id', async (req, res) => {
    if (!isValidId(req.params.id)) return res.status(400).json({ message: '잘못된 할일 ID입니다' });
    try {
      await db(req)('DELETE', `${base(req)}/${req.params.id}`);
      res.json({ success: true });
    } catch (err) {
      console.error('[todos DELETE]', err.message);
      res.status(500).json({ message: '할일 삭제에 실패했습니다' });
    }
  });

  return router;
}

module.exports = { createTodoRouter, isValidId };
