// v1.0.0 のテスト
//   A 特典「過去の記録を埋める」を外した・β の印を外した・記事カードの「インプレッション」・魔王軍の称号の一覧
//   B セキュリティ（リンクは https:// だけ・Web版の CSP・「#pen=…」の中身の確かめ）
//   C ログインの印の取り直し　D ログインしていない人　E おかしな答えの確かめ　F 古い日の確定
//   node tests/run-100.mjs            （全部）
//   node tests/run-100.mjs unit       （計算・ファイルだけ）／ ext ／ web
import { readFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import vm from 'node:vm';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { chromium, ROOT, ok, summary, openExt } from './lib.mjs';
import { makeModel, installFakeNote, rightSnap, articlesOf, addDays, jstToday } from './fakenote.mjs';

const ONLY = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const want = (n) => !ONLY.length || ONLY.includes(n);
const OUT = join(ROOT, 'tests', 'out'); mkdirSync(OUT, { recursive: true });
const TODAY = jstToday();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');

/* ==================== 計算・ファイル ==================== */
function unitTests() {
  console.log('■ 版・権限・特典を外したこと');
  const man = JSON.parse(read('manifest.json'));
  ok(/^1\.\d+\.\d+$/.test(man.version), `版の番号 ${man.version}`);
  ok(JSON.stringify(man.permissions) === '["unlimitedStorage"]' && JSON.stringify(man.host_permissions) === '["https://note.com/*"]', '権限は増えていない（unlimitedStorage と https://note.com/* だけ）');
  ok(!/β|beta/i.test(man.description || '') && !/β|beta/i.test(man.name), 'manifest の名前・説明に β が無い');
  ok(!existsSync(join(ROOT, 'src', 'backfill.js')) && !existsSync(join(ROOT, 'src', 'backfill-ui.js')), 'src/backfill.js・backfill-ui.js が無い');
  const src = readdirSync(join(ROOT, 'src')).filter((f) => /\.(js|html|css)$/.test(f)).map((f) => [f, read(`src/${f}`)]);
  ok(src.every(([, t]) => !/BACKFILL_|runBackfill|backfillCard|backfill-ui|PenBackfill|refreshLogin/.test(t)), '特典の処理・メッセージ・欄がソースに残っていない');
  ok(!/backfill/i.test(read('tools/build-web.mjs')), 'tools/build-web.mjs の除外の行が無い');
  const content = read('src/content.js');
  ok(!/FINAL_SAFE_DAYS|minDate:/.test(content), 'F：古い日（28日より前）を確定しない制限を外した（拡張機能）');
  ok(!/minD\b|-28\)/.test(read('web/collector.js')), 'F：古い日の制限を外した（ブックマークレット）');
  ok(!/10分ほど/.test(content) && /30分/.test(content), 'ログインの印の期限の説明は30分');
  const readme = read('README.md'), privacy = read('PRIVACY.md');
  ok(!/— β版/.test(readme.split('\n')[0]) && /v1\.\d+\.\d+/.test(readme.split('\n')[0]), `README の見出しが 1.0.0・β の印なし（${readme.split('\n')[0]}）`);
  ok(!/pen-beta/.test(readme), 'README に pen-beta の ZIP の案内が無い');
  ok(!/## ストア公開記念の特典/.test(readme) && !/過去の記録を埋める \|/.test(readme), 'README の機能の一覧・特典の節に「過去の記録を埋める」が無い');
  ok(!/過去の記録を埋める」（ストア公開記念/.test(privacy), 'PRIVACY に特典の文が無い');
  ok(/graphql\/auth/.test(privacy) && /graphql\/auth/.test(readme), 'PRIVACY・README に印の取り直し（POST /api/v3/graphql/auth）を書いた');

  console.log('■ B リンクは https:// だけ');
  for (const f of ['dashboard.js', 'views.js', 'periods.js', 'calendar.js', 'search.js', 'cardtrend.js']) ok(!/href="\$\{esc\(/.test(read(`src/${f}`).split('\n').filter((l) => !l.startsWith('const hrefAttr')).join('\n')), `${f}：href="\${esc(…)}" が残っていない`);
  const dj = read('src/dashboard.js');
  const lines = ['esc', 'safeUrl', 'hrefAttr'].map((n) => dj.split('\n').find((l) => l.startsWith(`const ${n} =`))).join('\n');
  const L = vm.runInNewContext(`${lines}; ({ safeUrl, hrefAttr })`);
  ok(L.safeUrl('https://note.com/a/n/n1') === 'https://note.com/a/n/n1' && L.safeUrl('HTTPS://note.com/x') === 'HTTPS://note.com/x', 'https:// はそのまま');
  ok(['javascript:alert(1)', ' javascript:alert(1)', 'JaVaScRiPt:x', 'data:text/html,x', 'http://note.com/', '//evil.example/', 'vbscript:x', '', null, undefined].every((u) => L.safeUrl(u) === '' && L.hrefAttr(u) === ''), 'javascript:・data:・http:・//… はリンクにしない');
  ok(L.hrefAttr('https://note.com/a?b="c"&d') === 'href="https://note.com/a?b=&quot;c&quot;&amp;d"', '引用符・& は書き換える');

  console.log('■ B 「#pen=…」の中身の確かめ（webapp.js checkPayload）');
  const wj = read('web/webapp.js');
  const part = wj.slice(wj.indexOf('const PAYLOAD_MAX_CHARS'), wj.indexOf('async function importFromHash'));
  const W = vm.runInNewContext(`${part}; ({ checkPayload })`);
  const good = () => ({ app: 'pen-web', v: 1, cid: 'abc', via: 'custom', me: { urlname: 'fake_1', nickname: 'にせ', followerCount: 3 },
    snapshot: { date: '2026-12-01', capturedAt: '2026-12-01T00:00:00.000Z', statUpdatedAt: null, followerCount: 3, totals: { imp: 1, pv: 1, like: 0, comment: 0, sales: 0, articles: 1 }, items: [{ key: 'n0123abc', title: 't', url: 'https://note.com/fake_1/n/n0123abc', status: 'published', publishedAt: '2026-11-01T00:00:00.000Z', imp: 1, pv: 1, like: 0, comment: 0, sales: 0 }], via: 'custom' },
    unreplied: [{ noteKey: 'n0123abc', title: 't', url: 'https://note.com/fake_1/n/n0123abc', checkedCommentCount: 0, checkedAt: 1, pending: [] }], myComments: [], threads: [{ noteKey: 'n0123abc', items: [] }], lookAt: 1,
    finals: [{ date: '2026-11-30', statUpdatedAt: null, cols: ['key', 'imp', 'pv', 'like', 'comment', 'sales'], rows: [['n0123abc', 1, 1, 0, 0, 0]], arts: [] }], perk: null, logs: [{ level: 'info', message: 'x' }] });
  ok(W.checkPayload(good()) === '', 'ブックマークレットの形はそのまま取り込む');
  const bad = [
    ['app が違う', (d) => { d.app = 'other'; }],
    ['知らない版', (d) => { d.v = 9; }],
    ['アカウントの名前の形', (d) => { d.me.urlname = 'a b<script>'; }],
    ['日付の形', (d) => { d.snapshot.date = '12/01'; }],
    ['記事の数字が文字', (d) => { d.snapshot.items[0].pv = '100'; }],
    ['記事の数字がマイナス', (d) => { d.snapshot.items[0].like = -1; }],
    ['記事のリンクが javascript:', (d) => { d.snapshot.items[0].url = 'javascript:alert(1)'; }],
    ['未返信のリンクが http:', (d) => { d.unreplied[0].url = 'http://evil.example/'; }],
    ['自分のコメントのリンクが data:', (d) => { d.myComments = [{ id: 'x', noteUrl: 'data:text/html,x' }]; }],
    ['__proto__ の項目', (d) => { d.snapshot = JSON.parse(JSON.stringify(d.snapshot).replace('{"date"', '{"__proto__":{"x":1},"date"')); }],
    ['確定の行の長さ', (d) => { d.finals[0].rows[0].pop(); }],
    ['動作ログの種類', (d) => { d.logs = [{ level: 'evil', message: 'x' }]; }],
    ['長すぎる文字', (d) => { d.snapshot.items[0].title = 'x'.repeat(30000); }],
    ['配列でない', (d) => { d.unreplied = { a: 1 }; }],
  ];
  for (const [name, f] of bad) { const d = good(); f(d); const why = W.checkPayload(d); ok(why !== '', `取り込まない：${name}（${why}）`); }

  console.log('■ C ログインの印の中身（期限・ログインしていない人用）');
  const tokFn = content.slice(content.indexOf('  function tokenInfo(token) {'), content.indexOf('  const isGuestToken'));
  const T = vm.runInNewContext(`${tokFn}; ({ tokenInfo })`, { atob: (s) => Buffer.from(s, 'base64').toString('binary') });
  const b64 = (x) => Buffer.from(JSON.stringify(x)).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const jwt = (p) => `${b64({ alg: 'HS256' })}.${b64(p)}.sig`;
  const i1 = T.tokenInfo(jwt({ exp: 1800000000 }));
  ok(i1.exp === 1800000000000 && i1.guest === false, '期限（exp）を読む');
  ok(T.tokenInfo(jwt({ exp: 1800000000, gu: true })).guest === true, 'ログインしていない人用（gu）を読む');
  const i3 = T.tokenInfo('tok-0');
  ok(i3.exp === null && i3.guest === false, '形の違う印は「期限が分からない」（取り直さない）');
  ok(/x-requested-with/.test(content) && /'\/api\/v3\/graphql\/auth'/.test(content) && /method: 'POST', credentials: 'include'/.test(content), '印の取り直しは note の画面と同じ窓口（POST /api/v3/graphql/auth）');
  ok((content.match(/method: 'POST'/g) || []).length === 2, `content.js が note に送る POST は、ダッシュボードの問い合わせと印の取り直しだけ（${(content.match(/method: 'POST'/g) || []).length}か所）`);

  console.log('■ E おかしな答えの確かめ（store.js oddReason）');
  const S = vm.runInNewContext(`${read('src/store.js')}; PenStore`, { NDB: {}, PenData: {}, console });
  const snap = (date, n, pv = 10, extra = {}) => ({ date, account: 'fake', items: Array.from({ length: n }, (_, i) => ({ key: `k${i}`, pv: typeof pv === 'function' ? pv(i) : pv })), ...extra });
  ok(S.ODD.ratio === 0.1 && S.ODD.min === 5, '決まり：1割以上かつ5本以上');
  ok(S.oddReason(snap('d1', 100), snap('d2', 90)) !== '', '100本 → 90本（10本・1割）：おかしい');
  ok(S.oddReason(snap('d1', 100), snap('d2', 96)) === '', '100本 → 96本（4本）：記録する（数本消しただけ）');
  ok(S.oddReason(snap('d1', 200), snap('d2', 185)) === '', '200本 → 185本（15本・1割未満）：記録する');
  ok(S.oddReason(snap('d1', 30), snap('d2', 25)) !== '', '30本 → 25本（5本・1割以上）：おかしい');
  ok(S.oddReason(snap('d1', 30), snap('d2', 26)) === '', '30本 → 26本（4本）：記録する');
  ok(S.oddReason(snap('d1', 20, 10), snap('d2', 20, (i) => (i === 3 ? 9 : 10))) !== '', '両方にある記事の PV の合計が減った：おかしい');
  ok(S.oddReason(snap('d1', 20, (i) => (i === 19 ? 5000 : 10)), snap('d2', 19, 10)) === '', 'PV の多い記事を消した（合計は減る）：記録する');
  ok(S.oddReason(snap('d1', 20, 10), snap('d2', 21, 11)) === '', '増えた：記録する');
  ok(S.oddReason(snap('d1', 100, 50), snap('d2', 10, 1, { account: 'other' })) === '', '別のアカウントの記録とは比べない');
  ok(S.oddReason(null, snap('d2', 1)) === '', '前の記録が無い：記録する');
  const compact = { date: 'd1', account: 'fake', cols: ['key', 'imp', 'pv', 'like', 'comment', 'sales'], rows: Array.from({ length: 20 }, (_, i) => [`k${i}`, 0, 10, 0, 0, 0]) };
  ok(S.oddReason(compact, snap('d2', 20, 9)) !== '' && S.oddReason(compact, snap('d2', 20, 10)) === '', '新しい形（cols・rows）の前の記録とも比べられる');
}

/* ==================== 拡張機能（にせの note） ==================== */
const baseKv = (u) => ({ settings: { introDone: true, startGuideOff: true, perkCheck: false, checkComments: false, recordMyComments: false, saveBodies: false }, recordAccount: { urlname: u, nickname: 'にせのアカウント', from: 'first', setAt: 1 }, me: { urlname: u, nickname: 'にせのアカウント' }, fmt2: { done: true } });
const seed = (dash, snaps, arts, kv = {}) => dash.evaluate(async ({ snaps, arts, kv }) => {
  await NDB.putMany('snapshots', snaps); await NDB.putMany('articles', arts);
  for (const [k, v] of Object.entries(kv)) await NDB.kvSet(k, v);
}, { snaps, arts, kv });
const logsOf = (dash) => dash.evaluate(() => NDB.kvGet('logs', []));
async function setup(model, fakeOpts = {}, seedFn) {
  const { ctx, url } = await openExt();
  const fake = await installFakeNote(ctx, model, fakeOpts);
  const dash = await ctx.newPage();
  const errs = []; dash.on('pageerror', (e) => errs.push(e.message));
  await dash.goto(url); await dash.waitForSelector('#tabsNav');
  if (seedFn) await seedFn(dash); else await seed(dash, [], articlesOf(model), baseKv(model.urlname));
  return { ctx, url, fake, dash, errs };
}
/** note.com を開いて、記録が終わるまで待つ */
async function openNote(ctx, dash, until, ms = 30000, path = '/') {
  const note = await ctx.newPage();
  await note.goto(`https://note.com${path}`);
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { await sleep(400); if (await dash.evaluate(until)) break; }
  await sleep(1500);
  return note;
}
const hasToday = (d) => `(async () => !!(await NDB.get('snapshots', '${d}')))()`;

async function extTokenTests() {
  console.log('■ C ログインの印の取り直し（拡張機能）');
  const model = makeModel({ articles: 12 });
  // 1. 期限まで30分ある印：取り直さない
  {
    const { ctx, fake, dash } = await setup(model, { jwt: true });
    await openNote(ctx, dash, hasToday(TODAY));
    ok(!!(await dash.evaluate((d) => NDB.get('snapshots', d), TODAY)), '期限まで30分ある印：記録できる');
    ok(fake.log.auth === 0 && fake.log.posts.length === 0, `期限まで30分ある印：取り直さない（note への POST ${fake.log.posts.length}回）`);
    await ctx.close();
  }
  // 2. 期限まで1分の印：問い合わせの前に取り直す
  {
    const { ctx, fake, dash } = await setup(model, { jwt: true, jwtTtlMs: 60e3, pageCookie: false });
    await openNote(ctx, dash, hasToday(TODAY));
    const g = fake.log.gql.filter((x) => x.vars.unit);
    ok(fake.log.auth === 1 && g.length && g.every((x) => !x.stale), `期限まで2分を切った印：先に1回だけ取り直して、新しい印で問い合わせる（取り直し ${fake.log.auth}回）`);
    ok(!!(await dash.evaluate((d) => NDB.get('snapshots', d), TODAY)), '期限まで2分を切った印：記録できる');
    const kvText = JSON.stringify(await dash.evaluate(async () => { const o = {}; for (const k of await NDB.getAllKeys('kv')) o[k] = await NDB.kvGet(k); return o; }));
    ok(!kvText.includes(fake.token()) && !kvText.includes('.sig'), '印の値は記録にも動作ログにも出ない');
    await ctx.close();
  }
  // 3. 古い印で 0件が返る：1回だけ取り直して読み直す
  {
    const { ctx, fake, dash } = await setup(model, { jwt: true, pageCookie: false });
    await fake.expire(); // note の側だけ新しい印にする（ブラウザの印は古いまま）
    await openNote(ctx, dash, hasToday(TODAY));
    const s = await dash.evaluate((d) => NDB.get('snapshots', d), TODAY);
    ok(fake.log.auth === 1 && s && s.totals.articles === 12, `一覧が0件：1回だけ取り直して記録（取り直し ${fake.log.auth}回・${s && s.totals.articles}記事）`);
    ok(!(await logsOf(dash)).some((l) => l.level === 'error'), '一覧が0件→取り直し：エラーの動作ログなし');
    await ctx.close();
  }
  // 4. 古い印で断られる（401）：1回だけ取り直してやり直す
  {
    const { ctx, fake, dash } = await setup(model, { jwt: true, pageCookie: false, rejectStale: true });
    await fake.expire();
    await openNote(ctx, dash, hasToday(TODAY));
    ok(fake.log.auth === 1 && !!(await dash.evaluate((d) => NDB.get('snapshots', d), TODAY)), `ダッシュボードに断られた（401）：1回だけ取り直して記録（取り直し ${fake.log.auth}回）`);
    await ctx.close();
  }
  // 5. 取り直しても 0件：記録しない（取り直しは1回だけ）
  {
    const empty = makeModel({ articles: 0 });
    const { ctx, fake, dash } = await setup(empty, { jwt: true });
    // 1.2.0：ひと目の画面の数字を読んだログが先に出るので、それ以外のログを待つ
    await openNote(ctx, dash, `(async () => (await NDB.kvGet('logs', [])).some((l) => !/ひと目の画面/.test(l.message)))()`);
    const l = await logsOf(dash);
    ok(fake.log.auth === 1 && !(await dash.evaluate((d) => NDB.get('snapshots', d), TODAY)), `取り直しても0件：記録しない（取り直し ${fake.log.auth}回）`);
    ok(l.some((x) => x.message.includes('取り直しても0件')), '取り直しても0件：動作ログに理由');
    await ctx.close();
  }

  console.log('■ D ログインしていない人が note を開いたとき');
  {
    const { ctx, fake, dash } = await setup(model, { loggedOut: true });
    const note = await openNote(ctx, dash, 'false', 4000);
    for (const p of ['/fake/n/n000000000001', '/search?q=x']) { await note.goto(`https://note.com${p}`); await sleep(4500); }
    const l = await logsOf(dash);
    ok(l.length === 0, `ログインしていない人用の印：動作ログに何も書かない（${l.map((x) => x.message).join(' / ')}）`);
    ok(!fake.log.paths.includes('/api/v2/current_user') && fake.log.auth === 0 && fake.log.gql.length === 0, 'ログインしていない人用の印：note に問い合わせない（current_user・印の取り直し・ダッシュボード）');
    await ctx.close();
  }
  {
    const { ctx, fake, dash } = await setup(model, { userGone: true });
    const note = await openNote(ctx, dash, 'false', 5000);
    await note.goto('https://note.com/fake/n/n000000000001'); await sleep(4500);
    const l = await logsOf(dash);
    ok(fake.log.paths.includes('/api/v2/current_user') && !l.some((x) => x.level === 'error'), `current_user が 401：エラーにせず静かに終わる（${l.map((x) => x.message).join(' / ')}）`);
    await ctx.close();
  }
}

async function extOddTests() {
  console.log('■ E 毎日の記録の「おかしな答え」');
  const model = makeModel({ articles: 12 });
  const y = addDays(TODAY, -1);
  const kv = { ...baseKv('fake'), settings: { ...baseKv('fake').settings, finalizePrev: false } };
  // 記事数が大きく減った（20本 → 12本）
  {
    const prev = rightSnap(model, y, { final: true, finalSource: 'note-custom', via: 'custom' });
    for (let i = 0; i < 8; i++) prev.rows.push([`nx${i}`, 1, 1, 0, 0, 0]);
    const { ctx, dash } = await setup(model, {}, (d) => seed(d, [prev], articlesOf(model), kv));
    await openNote(ctx, dash, `(async () => (await NDB.kvGet('logs', [])).length > 0)()`);
    const l = await logsOf(dash);
    ok(!(await dash.evaluate((d) => NDB.get('snapshots', d), TODAY)), '記事数が大きく減った（19本 → 12本）：今日は記録しない');
    ok(l.some((x) => x.level === 'warn' && x.message.includes('記事数') && x.message.includes('もう一度聞きます')), `動作ログに理由（${l.map((x) => x.message).join(' / ').slice(0, 160)}）`);
    const odd = await dash.evaluate(() => NDB.kvGet('oddSnap', null));
    ok(odd && odd.count === 1, '「おかしな答え」の印を覚える');
    // 3日続いたら記録する
    await dash.evaluate(() => NDB.kvGet('oddSnap', null).then((o) => NDB.kvSet('oddSnap', { ...o, firstAt: Date.now() - 4 * 864e5 })));
    await dash.evaluate(() => NDB.kvSet('accountSeen', null));
    await openNote(ctx, dash, hasToday(TODAY));
    const l2 = await logsOf(dash);
    ok(!!(await dash.evaluate((d) => NDB.get('snapshots', d), TODAY)) && l2.some((x) => x.message.includes('3日続いた')), '同じようにおかしい答えが3日続いたら、noteの数字が変わったとみなして記録する');
    ok(!(await dash.evaluate(() => NDB.kvGet('oddSnap', null))), '記録したら印を消す');
    await ctx.close();
  }
  // PV が減った
  {
    const prev = rightSnap(model, y, { final: true, finalSource: 'note-custom', via: 'custom' });
    prev.rows = prev.rows.map((r) => [r[0], r[1], r[2] + 50, r[3], r[4], r[5]]);
    const { ctx, dash } = await setup(model, {}, (d) => seed(d, [prev], articlesOf(model), kv));
    await openNote(ctx, dash, `(async () => (await NDB.kvGet('logs', [])).length > 0)()`);
    const l = await logsOf(dash);
    ok(!(await dash.evaluate((d) => NDB.get('snapshots', d), TODAY)) && l.some((x) => x.message.includes('PV の合計')), '両方にある記事の PV の合計が減った：記録しない');
    await ctx.close();
  }
  // ふつうの答え・数本消した
  {
    const prev = rightSnap(model, y, { final: true, finalSource: 'note-custom', via: 'custom' });
    for (let i = 0; i < 3; i++) prev.rows.push([`nx${i}`, 9, 9, 0, 0, 0]);
    const { ctx, dash } = await setup(model, {}, (d) => seed(d, [prev], articlesOf(model), kv));
    await openNote(ctx, dash, hasToday(TODAY));
    ok(!!(await dash.evaluate((d) => NDB.get('snapshots', d), TODAY)), '3本消した・PV は増えた：記録する');
    await ctx.close();
  }

  console.log('■ F 古い日の確定（28日より前の日も）');
  {
    const old = addDays(TODAY, -40), mid = addDays(TODAY, -3);
    const wrong = (d) => { const s = rightSnap(model, d, { via: 'custom' }); s.rows = s.rows.map((r) => [r[0], r[1], Math.max(0, r[2] - 1), r[3], r[4], r[5]]); delete s.final; return s; };
    const { ctx, dash } = await setup(model, {}, (d) => seed(d, [wrong(old), wrong(mid)], articlesOf(model), baseKv('fake')));
    await openNote(ctx, dash, `(async () => { const s = await NDB.get('snapshots', '${old}'); return !!(s && s.final); })()`, 40000);
    const r = await dash.evaluate((ds) => Promise.all(ds.map((d) => NDB.get('snapshots', d))), [old, mid]);
    ok(r[0] && r[0].final && r[0].finalSource === 'note-custom' && r[0].totals.pv === rightSnap(model, old).totals.pv, `40日前（${old}）の記録も確定する（PV ${r[0] && r[0].totals.pv}）`);
    ok(r[1] && r[1].final, `3日前（${mid}）の記録も確定する`);
    await ctx.close();
  }
}

async function extUiTests() {
  console.log('■ A 特典の片付け・画面');
  const model = makeModel({ articles: 12 });
  const { ctx, url, dash, errs } = await setup(model, {}, async (d) => {
    const filled = rightSnap(model, addDays(TODAY, -20), { final: true, finalSource: 'note-custom', source: 'backfill', backfilledAt: 'N', followerCount: null });
    await seed(d, [filled, rightSnap(model, addDays(TODAY, -1), { final: true, finalSource: 'note-custom', via: 'custom' })], articlesOf(model), { ...baseKv('fake'), backfill: { status: 'running', queue: ['2026-01-01'] }, 'bf:arts': { a: 1 }, 'bf:day:2026-01-01': { rows: [] }, 'bf:day:2026-01-02': { rows: [] }, backfillDone: { at: 1, days: 3 } });
  });
  const sw = ctx.serviceWorkers()[0];
  await sw.evaluate(() => cleanupBackfill());
  const keys = await dash.evaluate(() => NDB.getAllKeys('kv'));
  ok(!keys.some((k) => k === 'backfill' || String(k).startsWith('bf:')), '取っている途中の一時の記録（backfill・bf:arts・bf:day:）を片付ける');
  ok(keys.includes('backfillDone'), '埋めた印（backfillDone）は残す（復元の前の注意に使う）');
  const f = await dash.evaluate((d) => NDB.get('snapshots', d), addDays(TODAY, -20));
  ok(f && f.source === 'backfill' && f.backfilledAt === 'N' && f.final, '埋めた記録（source "backfill"・backfilledAt）はそのまま');
  ok(read('src/background.js').includes('onInstalled.addListener(() => { refreshBadge(); cleanupBackfill(); })'), '更新したとき・起動したときに片付ける');
  await dash.reload(); await dash.waitForSelector('#tabsNav'); await dash.click('.tabs button[data-tab="data"]'); await sleep(600);
  ok(!(await dash.$('#backfillCard')) && !(await dash.textContent('#tab-data')).includes('過去の記録を埋める'), '設定に「過去の記録を埋める」の欄が無い');
  // 埋めた日のグラフ（期間の動き）が今までどおり出る
  await dash.click('.tabs button[data-tab="overview"]'); await sleep(800);
  ok(await dash.isVisible('#periodBody'), '埋めた日を含む記録で、概要が出る');

  console.log('■ B 画面のリンク（拡張機能）');
  await dash.evaluate(async () => {
    const arts = await NDB.getAll('articles');
    arts[0].url = 'javascript:alert(1)'; arts[1].url = 'http://example.com/'; arts[2].url = 'data:text/html,x';
    await NDB.putMany('articles', arts);
    await NDB.putMany('unreplied', [{ noteKey: arts[0].key, title: '危ないリンク', url: 'javascript:alert(2)', checkedCommentCount: 1, checkedAt: Date.now(), pending: [{ commentKey: 'c1', by: 'x', byUrlname: 'x', createdAt: new Date().toISOString(), excerpt: 'こんにちは' }] }]);
  });
  await dash.reload(); await dash.waitForSelector('#tabsNav');
  const badHref = async () => dash.$$eval('a[href]', (as) => as.map((a) => a.getAttribute('href')).filter((h) => !/^(https:\/\/|mailto:|#|blob:|install\.html|privacy\.html|\.\/|chrome-extension:)/i.test(h) && h !== ''));
  const bad = [];
  for (const t of ['overview', 'articles', 'comments', 'calendar', 'data']) { await dash.click(`.tabs button[data-tab="${t}"]`); await sleep(700); bad.push(...(await badHref())); }
  ok(bad.length === 0, `どのタブにも https:// 以外のリンクが無い（${bad.slice(0, 5).join(' , ')}）`);
  await dash.click('.tabs button[data-tab="articles"]'); await sleep(500);
  const t0 = await dash.$$eval('.acard .atitle', (as) => as.map((a) => [a.textContent, a.hasAttribute('href')]));
  ok(t0.some(([, h]) => !h) && t0.some(([, h]) => h), '記事の題名：https:// でないものはリンクにせず文字だけ');

  console.log('■ A 記事カードの「インプレッション」が折り返さない');
  for (const vp of [{ width: 1200, height: 900 }, { width: 375, height: 800 }]) {
    await dash.setViewportSize(vp); await sleep(300);
    await dash.click('[data-stage="entry"]'); await sleep(600);
    const m = await dash.$eval('.acard .mlabel.long', (e) => ({ h: e.getBoundingClientRect().height, lh: parseFloat(getComputedStyle(e).lineHeight) || parseFloat(getComputedStyle(e).fontSize) * 1.2, t: e.textContent, sw: e.scrollWidth, cw: e.clientWidth }));
    ok(m.t === 'インプレッション' && m.h <= m.lh * 1.3 && m.sw <= m.cw + 1, `「インプレッション」が1行に収まる（幅 ${vp.width}：高さ ${m.h.toFixed(1)}・行 ${m.lh.toFixed(1)}・中身 ${m.sw}/${m.cw}）`);
    await dash.screenshot({ path: join(OUT, `v100-card-${vp.width}.png`) });
    const ow = await dash.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
    ok(ow[0] <= ow[1], `横にはみ出さない（幅 ${vp.width}）`);
  }
  await dash.setViewportSize({ width: 1200, height: 900 });
  await dash.click('[data-stage="response"]'); await sleep(300);
  const respW = await dash.$eval('.acard .mrow', (e) => getComputedStyle(e).gridTemplateColumns);
  ok(respW.startsWith('64px'), `反応（PV→スキ）のカードは今までどおり（${respW}）`);

  console.log('■ A 魔王軍の着せ替えの「特別な称号」の一覧');
  await dash.evaluate(async () => { await NDB.kvSet('perk', { urlname: 'fake', following: true, checkedAt: Date.now(), demon: true, demonAt: Date.now(), likedKeys: [], commentedKeys: [], quotedKeys: [] }); await NDB.kvSet('profile', { theme: 'standard' }); });
  await dash.goto(url); await dash.waitForSelector('#tabsNav'); await dash.click('.tabs button[data-tab="crew"]'); await sleep(600);
  const u1 = await dash.textContent('#unlockList');
  ok(u1.includes('ジァン=サマー海賊団') && u1.includes('元帥'), 'ほかの着せ替え：ジァン=サマー海賊団の称号の行が出る');
  await dash.click('[data-theme-pick="demon"]'); await sleep(600);
  const u2 = await dash.textContent('#unlockList');
  ok(!u2.includes('ジァン=サマー海賊団') && !u2.includes('宝の目利き') && u2.includes('魔王') && u2.includes('元帥'), '魔王軍の着せ替え：ジァン=サマー海賊団の称号の行を出さない（魔王・元帥・β版の行は出す）');
  ok(errs.length === 0, `画面にエラーなし ${errs.join(' / ')}`);
  await ctx.close();
}

/* ==================== Web版 ==================== */
async function webTests() {
  console.log('■ Web版：CSP・「#pen=…」の確かめ・ブックマークレットの印の取り直し');
  const PORT = 8770, APP = `http://localhost:${PORT}/`;
  execSync('node tools/build-web.mjs', { cwd: ROOT, env: { ...process.env, PEN_APP_URL: APP }, stdio: 'ignore' });
  const DOCS = join(ROOT, 'docs');
  const idx = readFileSync(join(DOCS, 'index.html'), 'utf8'), ins = readFileSync(join(DOCS, 'install.html'), 'utf8'), prv = readFileSync(join(DOCS, 'privacy.html'), 'utf8');
  ok(/<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self';/.test(idx) && idx.indexOf('Content-Security-Policy') < idx.indexOf('<script'), 'index.html：CSP（スクリプトはこのサイトのファイルだけ）がスクリプトより前');
  ok(/connect-src 'self' https:\/\/note\.com/.test(idx) && /object-src 'none'/.test(idx) && /base-uri 'none'/.test(idx), 'index.html：通信はこのサイトと note.com だけ・object・base は無し');
  const inl = ins.match(/<script>([\s\S]*?)<\/script>/)[1];
  ok(ins.includes(`'sha256-${createHash('sha256').update(inl).digest('base64')}'`), 'install.html：埋め込みのスクリプトは指紋（sha256）で許す');
  ok(/script-src 'none'/.test(prv), 'privacy.html：スクリプトなし');
  ok(!/backfill/i.test(idx) && !readdirSync(join(DOCS, 'app')).some((f) => /backfill/.test(f)), 'Web版に「過去の記録を埋める」が無い');
  const srv = http.createServer((q, s) => {
    let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html';
    const f = join(DOCS, p); if (!existsSync(f)) { s.writeHead(404); return s.end(); }
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' }[p.match(/\.[a-z]+$/)?.[0]] || 'application/octet-stream';
    s.writeHead(200, { 'content-type': type + '; charset=utf-8', 'access-control-allow-origin': '*' }); s.end(readFileSync(f));
  }).listen(PORT);
  const br = await chromium.launch({ headless: true });
  try {
    // CSP の下で画面が動く
    {
      const ctx = await br.newContext({ serviceWorkers: 'block' });
      const page = await ctx.newPage(); const errs = [], csp = [];
      page.on('pageerror', (e) => errs.push(e.message));
      page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) csp.push(m.text()); });
      for (const p of ['index.html', 'install.html', 'privacy.html']) { await page.goto(APP + p); await sleep(900); }
      await page.goto(APP + 'index.html'); await page.waitForSelector('#tabsNav');
      for (const t of ['overview', 'articles', 'comments', 'calendar', 'crew', 'data']) { await page.click(`.tabs button[data-tab="${t}"]`); await sleep(300); }
      ok(csp.length === 0 && errs.length === 0, `CSP の下で3つのページが動く（CSP の違反 ${csp.length}件 ${csp.slice(0, 2).join(' / ')}・エラー ${errs.join(' / ')}）`);
      // 埋め込みのスクリプトは動かない
      const blocked = await page.evaluate(() => new Promise((res) => { window.__x = 0; const s = document.createElement('script'); s.textContent = 'window.__x = 1'; document.body.appendChild(s); setTimeout(() => res(window.__x === 0), 200); }));
      ok(blocked, 'CSP：あとから入れた埋め込みのスクリプトは動かない');
      // 「#pen=…」の確かめ
      const enc = (obj) => page.evaluate(async (o) => { const s = new Blob([JSON.stringify(o)]).stream().pipeThrough(new CompressionStream('gzip')); const b = new Uint8Array(await new Response(s).arrayBuffer()); let bin = ''; for (const x of b) bin += String.fromCharCode(x); return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }, obj);
      const payload = (url) => ({ app: 'pen-web', v: 1, via: 'custom', me: { urlname: 'fake', nickname: 'にせ', followerCount: 1 }, snapshot: { date: TODAY, capturedAt: new Date().toISOString(), statUpdatedAt: null, followerCount: 1, totals: { imp: 1, pv: 1, like: 0, comment: 0, sales: 0, articles: 1 }, items: [{ key: 'n0000aaa', title: '記事', url, status: 'published', publishedAt: '2026-11-01T00:00:00.000Z', imp: 1, pv: 1, like: 0, comment: 0, sales: 0 }], via: 'custom' }, unreplied: [], myComments: [], threads: [], finals: [], logs: [] });
      await page.goto(`${APP}index.html#pen=${await enc(payload('javascript:alert(1)'))}`); await sleep(1500);
      const n0 = await page.evaluate(() => NDB.count('snapshots'));
      const toast0 = await page.textContent('#penToast').catch(() => '');
      ok(n0 === 0 && toast0.includes('何も取り込んでいません'), `中身が違う「#pen=…」は何も取り込まない（${toast0.slice(0, 60)}）`);
      ok(!(await page.evaluate(() => location.hash)), '受け取ったデータを URL に残さない');
      await page.goto(`${APP}index.html#pen=${await enc(payload('https://note.com/fake/n/n0000aaa'))}`); await sleep(1500);
      ok(await page.evaluate(() => NDB.count('snapshots')) === 1, 'ブックマークレットの形の「#pen=…」は取り込む');
      await ctx.close();
    }
    // ブックマークレット：期限の近い印を取り直し、ログインしていない人には案内だけ
    const file = readFileSync(join(DOCS, 'bookmarklet.txt'), 'utf8').match(/collector-[0-9a-f]+\.js/)[0];
    const code = readFileSync(join(DOCS, file), 'utf8');
    {
      const ctx = await br.newContext({ serviceWorkers: 'block' });
      const model = makeModel({ articles: 8 });
      const fake = await installFakeNote(ctx, model, { jwt: true, jwtTtlMs: 60e3, pageCookie: false });
      const note = await ctx.newPage(); await note.goto('https://note.com/');
      const nav = note.waitForURL(new RegExp(`localhost:${PORT}`), { timeout: 60000 });
      await note.evaluate(code);
      await nav.catch(async () => console.log('     （Web版に移らない）', await note.textContent('#pen-web-collector').catch(() => '?')));
      await note.waitForSelector('#tabsNav'); await sleep(2000);
      const g = fake.log.gql.filter((x) => x.vars.unit);
      ok(fake.log.auth === 1 && g.length && g.every((x) => !x.stale), `ブックマークレット：期限の近い印を先に1回だけ取り直す（取り直し ${fake.log.auth}回・問い合わせ ${g.length}回）`);
      ok(await note.evaluate((d) => NDB.get('snapshots', d).then((s) => s && s.totals.articles), TODAY) === 8, 'ブックマークレット：記録できる');
      ok(file !== 'collector-5fc715a4051a.js', `ブックマークレットの本体が新しくなった（${file}）`);
      await ctx.close();
    }
    {
      const ctx = await br.newContext({ serviceWorkers: 'block' });
      const fake = await installFakeNote(ctx, makeModel({ articles: 3 }), { loggedOut: true });
      const note = await ctx.newPage(); await note.goto('https://note.com/');
      await note.evaluate(code); await sleep(2500);
      const t = await note.textContent('#pen-web-collector');
      ok(t.includes('noteにログインしてから') && !t.includes('❌') && fake.log.gql.length === 0, `ブックマークレット：ログインしていない人には案内だけ（${t.replace(/\s+/g, ' ').slice(0, 60)}）`);
      await ctx.close();
    }
  } finally {
    await br.close(); srv.close();
    execSync('node tools/build-web.mjs', { cwd: ROOT, stdio: 'ignore' }); // 本番のURLで作り直す
  }
  for (const f of ['collector-fa21973b3c83.js', 'collector-4e479263e122.js', 'collector-5fc715a4051a.js']) ok(existsSync(join(ROOT, 'web', 'collectors', f)), `古い本体（${f}）は消さない`);
}

if (want('unit')) unitTests();
if (want('ext')) { await extTokenTests(); await extOddTests(); await extUiTests(); }
if (want('web')) await webTests();
summary();
