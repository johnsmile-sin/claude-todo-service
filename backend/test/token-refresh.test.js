// 토큰 갱신(refreshIdToken) 테스트 — Firebase 호출은 가짜 fetch로 대신한다
const test   = require('node:test');
const assert = require('node:assert/strict');
const { refreshIdToken, SECURETOKEN_URL } = require('../src/lib/token-refresh');

// 호출 내용을 기록하고 정해진 응답을 돌려주는 가짜 fetch
function fakeFetch(status, body) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url, opts });
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  fn.calls = calls;
  return fn;
}

test('성공: Firebase 응답을 idToken·refreshToken·uid로 바꿔 돌려준다', async () => {
  const fetchFn = fakeFetch(200, { id_token: 'new-id', refresh_token: 'new-refresh', user_id: 'u1', expires_in: '3600' });
  const r = await refreshIdToken('old-refresh', { apiKey: 'KEY', fetchFn });
  assert.deepEqual(r, { ok: true, idToken: 'new-id', refreshToken: 'new-refresh', uid: 'u1' });

  // securetoken API에 refresh_token 방식으로 요청했는지
  const { url, opts } = fetchFn.calls[0];
  assert.equal(url, `${SECURETOKEN_URL}?key=KEY`);
  assert.equal(opts.method, 'POST');
  const body = new URLSearchParams(opts.body);
  assert.equal(body.get('grant_type'), 'refresh_token');
  assert.equal(body.get('refresh_token'), 'old-refresh');
});

test('Firebase가 새 refreshToken을 주지 않으면 기존 값을 유지한다', async () => {
  const fetchFn = fakeFetch(200, { id_token: 'new-id', user_id: 'u1' });
  const r = await refreshIdToken('old-refresh', { apiKey: 'KEY', fetchFn });
  assert.equal(r.refreshToken, 'old-refresh');
});

test('만료·폐기된 refreshToken: 401과 Firebase 오류 코드', async () => {
  const fetchFn = fakeFetch(400, { error: { message: 'TOKEN_EXPIRED' } });
  const r = await refreshIdToken('old-refresh', { apiKey: 'KEY', fetchFn });
  assert.deepEqual(r, { ok: false, status: 401, code: 'TOKEN_EXPIRED' });
});

test('refreshToken이 없거나 이상하면 Firebase를 부르지 않고 400', async () => {
  for (const bad of [undefined, '', 123, 'x'.repeat(5000)]) {
    const fetchFn = fakeFetch(200, {});
    const r = await refreshIdToken(bad, { apiKey: 'KEY', fetchFn });
    assert.equal(r.ok, false);
    assert.equal(r.status, 400);
    assert.equal(fetchFn.calls.length, 0);
  }
});

test('Firebase에 연결할 수 없으면 502', async () => {
  const fetchFn = async () => { throw new Error('network down'); };
  const r = await refreshIdToken('old-refresh', { apiKey: 'KEY', fetchFn });
  assert.deepEqual(r, { ok: false, status: 502, code: 'REFRESH_UNAVAILABLE' });
});
