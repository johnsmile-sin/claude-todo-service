// Realtime Database admin API의 아주 작은 가짜 — chat-store-firebase.js를 실제 DB 없이 실행해 보기 위한 것
// 지원: ref(path).once('value'), .transaction(fn), .update(multiPath), .set, orderByKey + startAt/endAt/limitToFirst/limitToLast
// 실제 DB처럼 transaction의 첫 실행은 "아직 모르는 값(null)"으로 시작해 다시 실행될 수 있다

const clone = (v) => (v === undefined || v === null ? null : JSON.parse(JSON.stringify(v)));
const parts = (path) => String(path || '').split('/').filter(Boolean);

function createFakeRtdb() {
  let root = {};

  const get = (path) => {
    let cur = root;
    for (const p of parts(path)) {
      if (cur == null || typeof cur !== 'object') return null;
      cur = cur[p];
    }
    return cur === undefined ? null : cur;
  };

  const set = (path, value) => {
    const ps = parts(path);
    if (!ps.length) { root = clone(value) || {}; return; }
    let cur = root;
    for (const p of ps.slice(0, -1)) {
      if (cur[p] == null || typeof cur[p] !== 'object') cur[p] = {};
      cur = cur[p];
    }
    const last = ps[ps.length - 1];
    if (value === null || value === undefined) delete cur[last];
    else {
      if (JSON.stringify(value).includes('undefined')) throw new Error('undefined 값은 저장할 수 없음');
      cur[last] = clone(value);
    }
  };

  const snapshot = (value, entries) => ({
    val: () => clone(value),
    exists: () => value != null,
    forEach: (cb) => { for (const [key, v] of entries || []) cb({ key, val: () => clone(v) }); },
  });

  function query(path, opts = {}) {
    const q = {
      orderByKey: () => query(path, { ...opts, byKey: true }),
      startAt: (k) => query(path, { ...opts, startAt: k }),
      endAt: (k) => query(path, { ...opts, endAt: k }),
      limitToFirst: (n) => query(path, { ...opts, first: n }),
      limitToLast: (n) => query(path, { ...opts, last: n }),
      async once() {
        const value = get(path);
        if (!opts.byKey) return snapshot(value, value && typeof value === 'object' ? Object.entries(value) : []);
        let entries = Object.entries(value || {}).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        if (opts.startAt != null) entries = entries.filter(([k]) => k >= opts.startAt);
        if (opts.endAt != null) entries = entries.filter(([k]) => k <= opts.endAt);
        if (opts.first != null) entries = entries.slice(0, opts.first);
        if (opts.last != null) entries = entries.slice(Math.max(0, entries.length - opts.last));
        return snapshot(Object.fromEntries(entries), entries);
      },
    };
    return q;
  }

  return {
    ref(path = '') {
      return {
        ...query(path),
        async set(value) { set(path, value); },
        async update(obj) {
          for (const [k, v] of Object.entries(obj)) set(`${path}/${k}`, v);
        },
        async transaction(fn) {
          // 첫 실행: 로컬에 값이 없다고 가정(null) → 실제 값과 다르면 실제 값으로 다시 실행
          const actual = clone(get(path));
          let result = fn(null);
          if (JSON.stringify(actual) !== JSON.stringify(null)) result = fn(clone(actual));
          if (result === undefined) return { committed: false, snapshot: snapshot(get(path)) };
          set(path, result);
          return { committed: true, snapshot: snapshot(get(path)) };
        },
      };
    },
    _dump: () => clone(root),
  };
}

module.exports = { createFakeRtdb };
