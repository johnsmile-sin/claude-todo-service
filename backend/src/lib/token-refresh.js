// 로그인 유지 — refreshToken으로 새 idToken 받기 (Firebase securetoken API)
// idToken은 1시간이면 만료된다. 로그인 때 함께 받은 refreshToken을 보내면 새 idToken을 준다.
// 네트워크 호출(fetchFn)을 밖에서 넣을 수 있게 해 테스트에서 가짜로 바꾼다.

const SECURETOKEN_URL = 'https://securetoken.googleapis.com/v1/token';
const REFRESH_TOKEN_MAX = 4096; // 비정상적으로 긴 값 거부

// 결과: { ok: true, idToken, refreshToken, uid }
//     | { ok: false, status, code }   status: 400 입력 없음, 401 갱신 거부(다시 로그인), 502 Firebase 연결 실패
async function refreshIdToken(refreshToken, { apiKey, fetchFn = fetch } = {}) {
  if (typeof refreshToken !== 'string' || !refreshToken || refreshToken.length > REFRESH_TOKEN_MAX) {
    return { ok: false, status: 400, code: 'REFRESH_TOKEN_REQUIRED' };
  }

  let res;
  let data;
  try {
    res = await fetchFn(`${SECURETOKEN_URL}?key=${encodeURIComponent(apiKey || '')}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }).toString(),
    });
    data = await res.json();
  } catch {
    return { ok: false, status: 502, code: 'REFRESH_UNAVAILABLE' };
  }

  // 만료·폐기된 refreshToken(로그아웃 시 폐기), 삭제·정지된 계정 등 → 다시 로그인해야 함
  if (!res.ok || !data?.id_token) {
    return { ok: false, status: 401, code: data?.error?.message || 'REFRESH_FAILED' };
  }

  return {
    ok: true,
    idToken: data.id_token,
    refreshToken: data.refresh_token || refreshToken, // 새 값을 주면 새 값으로 교체
    uid: data.user_id,
  };
}

module.exports = { refreshIdToken, SECURETOKEN_URL };
