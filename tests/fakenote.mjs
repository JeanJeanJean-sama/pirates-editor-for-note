// にせの note.com（v0.7.1）。記事ごとの日ごとの増えた数から、ALL・CUSTOM・DAY の答えを作る。
//  ・CUSTOM（date〜endDate）と DAY は正しい値
//  ・ALL は note の不具合をまねる：
//      septBug：2026/10/1 からの ALL は「8/31 までの累計＋10月の分」（9月の分が抜ける。2026/10/2 に本物で確かめた形）
//      floorDays：今日から floorDays 日より前の日を聞くと、エラーにならずに「その日」の値が返る（1か月より前は約1か月前の値。2026/10/1）
//  ・ログインの印：tokenTtl 回の問い合わせで古くなり、古い印だと0件で返る（note.com のページを読み込むと新しい印になる）
const addDays = (d, n) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
export const jstToday = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);
export { addDays };

/** 記事の並び（新しい順）と、日ごとの増えた数。first：最初の記事の日、articles：記事の数 */
export function makeModel({ first = '2025-12-08', last = jstToday(), articles = 12, urlname = 'fake', impDrop = false } = {}) {
  const days = []; for (let d = first; d <= last; d = addDays(d, 1)) days.push(d);
  const arts = [];
  for (let i = 0; i < articles; i++) {
    // 公開日：最初の記事は first、残りは期間にまんべんなく（9月・10月の記事も入るように最後の方を厚く）
    const pos = i === 0 ? 0 : Math.floor((days.length - 1) * Math.min(1, (i / (articles - 1)) ** 0.7));
    const pub = days[pos];
    const key = `n${String(i + 1).padStart(12, '0')}`;
    arts.push({ key, pub, title: `にせの記事 ${i + 1}`, url: `https://note.com/${urlname}/n/${key}`, publishedAt: `${addDays(pub, -1)}T23:30:00.000Z` });
  }
  // 日ごとの増えた数（決まった式で作る）
  const inc = new Map(); // key → Map(day → {imp,pv,like,comment,sales})
  for (const [ai, a] of arts.entries()) {
    const m = new Map();
    days.forEach((d, di) => {
      if (d < a.pub) return;
      const age = di - days.indexOf(a.pub);
      let imp = 30 + ((ai * 7 + di * 3) % 40) + (age < 7 ? 80 : 0);
      if (impDrop && (ai + di) % 37 === 0 && age > 3) imp = -5; // note の数え直し（インプレッションだけ減ることがある）
      const pv = Math.max(0, Math.floor(Math.abs(imp) / 9));
      m.set(d, { imp, pv, like: (ai + di) % 3 === 0 ? 1 : 0, comment: (ai + di) % 11 === 0 ? 1 : 0, sales: (ai === 2 && di % 13 === 0) ? 300 : 0 });
    });
    inc.set(a.key, m);
  }
  const NUMS = ['imp', 'pv', 'like', 'comment', 'sales'];
  /** その記事の [from, to] の増えた数の合計 */
  function sumRange(key, from, to) {
    const o = { imp: 0, pv: 0, like: 0, comment: 0, sales: 0 };
    for (const [d, v] of inc.get(key)) if (d >= from && d <= to) for (const c of NUMS) o[c] += v[c];
    return o;
  }
  const cum = (key, d) => sumRange(key, '2000-01-01', d);
  return { first, last, arts, inc, days, NUMS, sumRange, cum, urlname };
}

/** 答えの行（新しい順）。unit・date・endDate は note と同じ書き方（YYYY-MM-DDT00:00:00.000Z） */
export function answer(model, v, opts = {}) {
  const { septBug = true, floorDays = 30, today = jstToday() } = opts;
  const day = (s) => String(s || '').slice(0, 10);
  let rows = [];
  const pick = (a, vals) => ({ a, vals });
  if (v.unit === 'CUSTOM') {
    const from = day(v.date), to = day(v.endDate);
    rows = model.arts.filter((a) => a.pub <= to).map((a) => pick(a, model.sumRange(a.key, from, to)));
  } else if (v.unit === 'DAY') {
    const d = day(v.date);
    rows = model.arts.filter((a) => a.pub <= d).map((a) => pick(a, model.sumRange(a.key, d, d))).filter((r) => model.NUMS.some((c) => r.vals[c] !== 0));
    if (opts.dayBroken) rows = rows.map((r) => ({ a: r.a, vals: { ...r.vals, pv: r.vals.pv + 1 } })); // 照合が合わないとき
  } else if (v.unit === 'ALL') {
    let d = day(v.date);
    const floor = addDays(today, -floorDays);
    if (floorDays != null && d < floor) d = floor; // 古い日は、範囲のいちばん古い日の値（その日より後の記事まで入る）
    rows = model.arts.filter((a) => a.pub <= d).map((a) => {
      const c = model.cum(a.key, d);
      if (septBug && d >= '2026-10-01') { const s = model.sumRange(a.key, '2026-09-01', '2026-09-30'); for (const k of model.NUMS) c[k] -= s[k]; }
      return pick(a, c);
    });
  } else if (v.unit === 'LAST_28_DAYS') { // 1.2.0：直近に公開した20本（その28日の数字）
    const from = day(v.date), to = today;
    rows = model.arts.filter((a) => a.pub <= to).map((a) => pick(a, model.sumRange(a.key, from, to)));
  } else throw new Error(`unit ${v.unit}`);
  rows.sort((x, y) => y.a.pub.localeCompare(x.a.pub) || y.a.key.localeCompare(x.a.key));
  return rows.map(({ a, vals }) => ({ node: { note: { key: a.key, title: a.title, status: 'published', publishedAt: a.publishedAt, link: { absoluteUrl: a.url }, ...(a.thumb ? { thumbnailImage: { url: a.thumb } } : {}) },
    metrics: { pageViewCount: vals.pv, impressionCount: vals.imp, likeCount: vals.like, commentCount: vals.comment, salesAmount: vals.sales } } }));
}

/**
 * 1.2.0：ダッシュボードの全体の集計（dashboardSummary・dashboardMetricChart・dashboardNoteReferrersChart）。
 * 2026/12/25 に本物で見た形：LAST_28_DAYS は日ごと28点、CUSTOM（90日）は最後の日で区切った週ごと、LAST_365_DAYS は月ごと（最初の月は途中から）。
 * どこから読まれたかの labels は日ごと「m/d」（週の期間でも日ごと）、月ごと「YYYY/M」
 */
export function summaryAnswer(model, v, opts = {}) {
  const today = opts.today || jstToday();
  const day = (x) => String(x || '').slice(0, 10);
  const start = day(v.date), end = v.endDate ? day(v.endDate) : today;
  let pts = [], gran = 'DAY';
  if (v.unit === 'LAST_28_DAYS') { for (let d = start; d <= end; d = addDays(d, 1)) pts.push({ s: d, e: d }); }
  else if (v.unit === 'CUSTOM') { gran = 'WEEK'; for (let e = end; e >= start; e = addDays(e, -7)) { const s = addDays(e, -6) < start ? start : addDays(e, -6); pts.unshift({ s, e }); } }
  else if (v.unit === 'LAST_365_DAYS') {
    gran = 'MONTH';
    for (let s = start; s <= end;) { const y = +s.slice(0, 4), m = +s.slice(5, 7); const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); const e = last > end ? end : last; pts.push({ s, e }); s = addDays(last, 1); }
  } else throw new Error(`summary unit ${v.unit}`);
  const sum = (s, e) => { const o = { imp: 0, pv: 0, like: 0, comment: 0 }; for (const a of model.arts) { const r = model.sumRange(a.key, s, e); for (const k of Object.keys(o)) o[k] += r[k]; } return o; };
  const vals = pts.map((p) => sum(p.s, p.e));
  const chart = (k) => ({ granularity: gran, points: pts.map((p, i) => ({ startDate: p.s, endDate: p.e, value: vals[i][k] })) });
  // どこから読まれたか：日ごとの PV を note.com 70%・Google 15%・no referrer 10%・X 3%・other の残り
  const labelDays = []; if (gran === 'MONTH') pts.forEach((p) => labelDays.push(p)); else for (let d = start; d <= end; d = addDays(d, 1)) labelDays.push({ s: d, e: d });
  const pvs = labelDays.map((p) => sum(p.s, p.e).pv);
  const part = (r) => pvs.map((x) => Math.floor(x * r));
  const nn = part(0.7), g = part(0.15), nr = part(0.1), x = part(0.03);
  const ref = { legend: [], timeSeriesBarChart: {
    labels: labelDays.map((p) => (gran === 'MONTH' ? `${+p.s.slice(0, 4)}/${+p.s.slice(5, 7)}` : `${+p.s.slice(5, 7)}/${+p.s.slice(8, 10)}`)),
    data: [{ label: 'note.com', data: nn }, { label: 'Google', data: g }, { label: 'no referrer', data: nr }, { label: 'X', data: x }, { label: 'other', data: pvs.map((v2, i) => v2 - nn[i] - g[i] - nr[i] - x[i]) }],
  } };
  const tot = sum(pts[0].s, pts[pts.length - 1].e);
  return { summary: { lastUpdatedAt: new Date().toISOString(), metrics: { impressionCount: tot.imp, pageViewCount: tot.pv, likeCount: tot.like, commentCount: tot.comment, salesAmount: 0 } },
    imp: chart('imp'), pv: chart('pv'), like: chart('like'), comment: chart('comment'), ref };
}

/**
 * Playwright の context に にせの note.com を入れる。戻り値 { log, model, opts }
 *  log：graphql の問い合わせ（{ at, vars, token, stale }）と、note.com の通信の道
 */
export async function installFakeNote(ctx, model, opts = {}) {
  // v1.0.0：jwt＝本物と同じ形の印（期限 exp・ログインしていない人用 gu を中に持つ）。jwtTtlMs＝最初の印の期限までの時間（取り直した印は本物と同じ30分）。
  //   loggedOut＝ログインしていない（印は gu、current_user と印の取り直しは 401）。印の取り直し POST /api/v3/graphql/auth は log.auth に数える
  const o = { septBug: true, floorDays: 30, tokenTtl: null, urlname: model.urlname, followers: 12, jwt: false, jwtTtlMs: 30 * 60e3, loggedOut: false, pageCookie: true, rejectStale: false, userGone: false, ...opts };
  //   pageCookie＝ページを読み込むと新しい印になる（false なら印の取り直しでだけ）。rejectStale＝古い印は 0件ではなく 401。userGone＝current_user が 401
  const log = { gql: [], paths: [], tokens: 0, auth: 0, posts: [], refused: 0 };
  const b64 = (x) => Buffer.from(JSON.stringify(x)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const mkTok = (n) => (o.jwt || o.loggedOut ? `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ n, exp: Math.floor((Date.now() + (n === 0 ? o.jwtTtlMs : 30 * 60e3)) / 1000), ...(o.loggedOut ? { gu: true } : {}) })}.sig${n}` : `tok-${n}`);
  let token = mkTok(0), used = 0;
  const json = (route, body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  await ctx.route('https://graphql.note.com/**', (route) => {
    const req = route.request();
    let body = {}; try { body = JSON.parse(req.postData() || '{}'); } catch (_) { /* noop */ }
    const v = body.variables || {};
    const auth = (req.headers().authorization || '').replace(/^Bearer /, '');
    used++;
    const stale = o.loggedOut || auth !== token || (o.tokenTtl != null && used > o.tokenTtl);
    log.gql.push({ at: Date.now(), vars: v, token: auth, stale, kind: /dashboardMetricChart/.test(body.query || '') ? 'quick' : /dashboardNoteListConnection/.test(body.query || '') ? 'list' : 'other' });
    if (/thumbnailImage/.test(body.query || '') && opts.noThumb && ++log.refused) return json(route, { errors: [{ message: 'Cannot query field "thumbnailImage" on type "DashboardNoteListItem".' }] });
    if (stale && o.rejectStale) return route.fulfill({ status: 401, contentType: 'application/json', body: '{"errors":[{"message":"unauthorized"}]}' });
    // 自分がスキした記事（本物の形。2026/12/24）。o.myLikes：[{ key, urlname, displayName, url, cc }]（urlname が無ければ退会した人）
    if (/noteLikesConnection/.test(body.query || '')) {
      if (stale) return json(route, { data: { viewer: null } });
      const all = o.myLikes || [], off = Number(v.after || 0), end = off + (v.first || 10);
      return json(route, { data: { viewer: { noteLikesConnection: { edges: all.slice(off, end).map((n) => ({ node: { note: { key: n.key, common: { commentCount: n.cc || 0, link: { absoluteUrl: `https://note.com/${n.urlname || 'x'}/n/${n.key}` } }, openContents: { title: n.title || `スキした記事 ${n.key}` }, creator: n.urlname ? { __typename: 'Creator', urlname: n.urlname, displayName: n.displayName || n.urlname, profileImage: { url: n.url || '' } } : { __typename: 'DeactivatedCreator' } } } })), pageInfo: { hasNextPage: end < all.length, endCursor: end < all.length ? String(end) : null } } } } });
    }
    if (/dashboardMetricChart/.test(body.query || '')) { // 1.2.0 ひと目の画面
      log.quick = (log.quick || 0) + 1;
      if (/dashboardNoteReferrersChart/.test(body.query) && o.noRef && ++log.refused) return json(route, { errors: [{ message: 'Cannot query field "dashboardNoteReferrersChart" on type "Query".' }] });
      if (o.quickFail) return route.fulfill({ status: 500, contentType: 'application/json', body: '{"errors":[{"message":"boom"}]}' });
      if (stale) { const e = { granularity: 'DAY', points: [] }; return json(route, { data: { summary: { lastUpdatedAt: null, metrics: { impressionCount: 0, pageViewCount: 0, likeCount: 0, commentCount: 0 } }, imp: e, pv: e, like: e, comment: e } }); } // 古い印：0件と同じく空で返す（一覧と同じ形にした）
      const d = summaryAnswer(model, v, o);
      if (!/dashboardNoteReferrersChart/.test(body.query)) delete d.ref;
      return json(route, { data: d });
    }
    if (/PenQuickPrev/.test(body.query || '')) { // 1.2.1：前の期間の合計（dashboardSummary を3つ）
      log.prev = (log.prev || 0) + 1;
      if (o.prevFail) return json(route, { errors: [{ message: 'boom' }] });
      const sumOf = (d, e) => { const t = { impressionCount: 0, pageViewCount: 0, likeCount: 0, commentCount: 0 }; for (const a of model.arts) { const r = model.sumRange(a.key, String(d).slice(0, 10), String(e).slice(0, 10)); t.impressionCount += r.imp; t.pageViewCount += r.pv; t.likeCount += r.like; t.commentCount += r.comment; } return { metrics: t }; };
      return json(route, { data: { day: sumOf(v.d1, v.e1), week: sumOf(v.d2, v.e2), month: sumOf(v.d3, v.e3) } });
    }
    if (!/dashboardNoteListConnection/.test(body.query || '')) return json(route, { data: {} });
    let edges = stale ? [] : answer(model, v, o);
    const off = Number(v.after || 0), first = v.first || 100;
    const page = edges.slice(off, off + first);
    const hasNext = off + first < edges.length;
    if (/\bc: dashboardNoteListConnection/.test(body.query)) return json(route, { data: { c: { pageInfo: { hasNextPage: hasNext, endCursor: hasNext ? String(off + first) : null }, edges: page } } }); // 1.2.0 直近20本（名前を付けた問い合わせ）
    return json(route, { data: { dashboardNoteListConnection: { pageInfo: { hasNextPage: hasNext, endCursor: hasNext ? String(off + first) : null }, edges: page }, dashboardStatLastUpdatedTimes: { id: 'x', noteStatLastUpdatedAt: new Date().toISOString() } } });
  });
  await ctx.route('https://note.com/**', (route) => {
    const u = new URL(route.request().url());
    log.paths.push(u.pathname);
    if (route.request().method() !== 'GET') log.posts.push(u.pathname);
    if (u.pathname === '/api/v3/graphql/auth' && route.request().method() === 'POST') {
      log.auth++;
      if (o.loggedOut) return route.fulfill({ status: 401, contentType: 'application/json', body: '{}' });
      token = mkTok(++log.tokens); used = 0;
      return route.fulfill({ status: 201, contentType: 'application/json', headers: { 'set-cookie': `note_gql_auth_token=${token}; Domain=.note.com; Path=/` }, body: '{}' });
    }
    if (u.pathname === '/api/v2/current_user') return o.loggedOut || o.userGone ? route.fulfill({ status: 401, contentType: 'application/json', body: '{"error":{"code":"unauthorized"}}' }) : json(route, { data: { id: 1001, urlname: o.urlname, nickname: 'にせのアカウント', follower_count: o.followers } });
    if (u.pathname === `/api/v2/creators/${o.urlname}`) return json(route, { data: { id: 1001, urlname: o.urlname, profileImageUrl: 'https://assets.st-note.com/production/uploads/images/1/profile_me.png' } }); // 本物の形（2026/12/24）
    if (u.pathname === `/api/v2/creators/${o.urlname}/contents` && u.searchParams.get('kind') === 'magazine') { // 1.2.0 マガジン（本物は1ページに数誌）
      const all = o.magazines || [], page = Number(u.searchParams.get('page') || 1), per = 6;
      log.mags = (log.mags || 0) + 1;
      return json(route, { data: { contents: all.slice((page - 1) * per, page * per), isLastPage: page * per >= all.length, totalCount: all.length } });
    }
    if (u.pathname.startsWith('/api/v3/notices') || /note_comments$/.test(u.pathname)) return json(route, { data: [], next_page: null });
    if (u.pathname.startsWith('/api/')) return json(route, { data: { notices: [], comments: [], contents: [], isLastPage: true, is_last_page: true, last_page: true } });
    // ページを読み込むと新しいログインの印になる
    if (!o.pageCookie) return route.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><html><head><title>note</title></head><body><p>にせの note</p></body></html>' });
    token = mkTok(++log.tokens); used = 0;
    return route.fulfill({ status: 200, contentType: 'text/html', headers: { 'set-cookie': `note_gql_auth_token=${token}; Domain=.note.com; Path=/` }, body: '<!doctype html><html><head><title>note</title></head><body><p>にせの note</p></body></html>' });
  });
  await ctx.addCookies([{ name: 'note_gql_auth_token', value: token, domain: '.note.com', path: '/' }]);
  return { log, model, opts: o, setAccount: (u) => { o.urlname = u; }, token: () => token, expire: async () => { token = mkTok(++log.tokens); used = 0; } };
}

/** その日の正しい記録（Pen の新しい形）。CUSTOM の値。extra：足す項目 */
export function rightSnap(model, d, extra = {}) {
  const arts = model.arts.filter((a) => a.pub <= d);
  const rows = arts.map((a) => { const c = model.cum(a.key, d); return [a.key, c.imp, c.pv, c.like, c.comment, c.sales]; });
  return withTotals({ date: d, capturedAt: `${d}T14:00:00.000Z`, statUpdatedAt: `${d}T13:00:00.000Z`, followerCount: 100, account: model.urlname, fmt: 2, cols: ['key', 'imp', 'pv', 'like', 'comment', 'sales'], rows, ...extra });
}
/** 0.7.0 の誤った記録（ALL の値。10/1 からは9月の分が抜けている） */
export function wrongSnap(model, d, extra = {}) {
  const e = answer(model, { unit: 'ALL', date: `${d}T00:00:00.000Z` }, { today: d });
  const rows = e.map(({ node }) => [node.note.key, node.metrics.impressionCount, node.metrics.pageViewCount, node.metrics.likeCount, node.metrics.commentCount, node.metrics.salesAmount]);
  return withTotals({ date: d, capturedAt: `${d}T14:00:00.000Z`, statUpdatedAt: `${d}T13:00:00.000Z`, followerCount: 100, account: model.urlname, fmt: 2, cols: ['key', 'imp', 'pv', 'like', 'comment', 'sales'], rows, ...extra });
}
function withTotals(s) {
  const sum = (i) => s.rows.reduce((a, r) => a + r[i], 0);
  s.totals = { imp: sum(1), pv: sum(2), like: sum(3), comment: sum(4), sales: sum(5), articles: s.rows.length };
  return s;
}
export const articlesOf = (model) => model.arts.map((a) => ({ key: a.key, title: a.title, url: a.url, status: 'published', publishedAt: a.publishedAt, account: model.urlname }));

/** 本物の記録（日ごとの累計）から、にせの note のモデルを作る。data：Pen の形（stores.snapshots・stores.articles） */
export function modelFromRecords(data, urlname) {
  const arts0 = new Map((data.stores.articles || []).map((a) => [a.key, a]));
  const snaps = (data.stores.snapshots || []).slice().sort((a, b) => a.date.localeCompare(b.date));
  const days = snaps.map((s) => s.date);
  const NUMS = ['imp', 'pv', 'like', 'comment', 'sales'];
  const val = new Map(); // key → Map(date → vals)
  for (const s of snaps) {
    const ci = Object.fromEntries(s.cols.map((c, i) => [c, i]));
    for (const r of s.rows) { const k = r[ci.key]; if (!val.has(k)) val.set(k, new Map()); val.get(k).set(s.date, Object.fromEntries(NUMS.map((c) => [c, r[ci[c]] || 0]))); }
  }
  const jd = (iso) => new Date(new Date(iso).getTime() + 9 * 3600e3).toISOString().slice(0, 10);
  const arts = [...val.keys()].map((k) => { const a = arts0.get(k) || {}; const first = [...val.get(k).keys()].sort()[0]; return { key: k, pub: a.publishedAt ? jd(a.publishedAt) : first, title: a.title || k, url: a.url || `https://note.com/${urlname}/n/${k}`, publishedAt: a.publishedAt || `${addDays(first, -1)}T23:30:00.000Z` }; });
  const zero = () => ({ imp: 0, pv: 0, like: 0, comment: 0, sales: 0 });
  function cum(key, d) {
    const m = val.get(key); if (!m) return zero();
    let best = null; for (const x of m.keys()) if (x <= d && (!best || x > best)) best = x;
    return best ? { ...m.get(best) } : zero();
  }
  const sumRange = (key, from, to) => { const a = cum(key, to), b = cum(key, addDays(from, -1)); return Object.fromEntries(NUMS.map((c) => [c, a[c] - b[c]])); };
  return { first: days[0], last: days[days.length - 1], arts, days, NUMS, sumRange, cum, urlname, inc: null };
}
