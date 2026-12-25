// v0.7.1 のテスト
//   ①0.7.0 の不具合の直し：毎日の記録と確定を CUSTOM に・10/1 からの誤った記録を直す（にせの note.com で）
//   node tests/run-071.mjs [fix|web]   … 名前を付けると、その分だけ（1.0.0 で特典の bf は外した）
import { openExt, ok, summary, ROOT, chromium } from './lib.mjs';
import { makeModel, installFakeNote, rightSnap, wrongSnap, articlesOf, addDays, jstToday, answer, modelFromRecords } from './fakenote.mjs';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execSync } from 'node:child_process';
import http from 'node:http';

const ONLY = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const want = (n) => !ONLY.length || ONLY.includes(n);
const TMP = join(tmpdir(), 'pen-test-071'); mkdirSync(TMP, { recursive: true });
const TODAY = jstToday();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/**
 * 0.8.0 で直した：10/1 からの誤った記録の日。10/1〜10/10 と、to までの直近10日（重ならない分）。
 * テストを流す日が 10/1 から離れても、①一度に直す上限（30日）を超えない ②10/1〜10/10 で不具合（マイナス）を再現できる、ようにするため
 */
const FIX_END = '2026-10-10';
/** 期間の動きで見る期間の終わり（10/1〜この日）。10月のうちは今日まで、11月からは 10/10 まで */
const FIX_END_OF_TEST = () => (TODAY <= '2026-10-31' ? TODAY : FIX_END);
function wrongDaysTo(to, inclusive = true) {
  const last = inclusive ? to : addDays(to, -1), out = [];
  for (let d = '2026-10-01'; d <= last && d <= FIX_END; d = addDays(d, 1)) out.push(d);
  const from = addDays(last, -9);
  for (let d = from > FIX_END ? from : addDays(FIX_END, 1); d <= last; d = addDays(d, 1)) out.push(d);
  return out;
}

/** 拡張機能を開き、にせの note を入れ、画面（dash）を開く */
async function setup(model, fakeOpts = {}) {
  const { ctx, url } = await openExt();
  const fake = await installFakeNote(ctx, model, fakeOpts);
  const dash = await ctx.newPage();
  const errs = []; dash.on('pageerror', (e) => errs.push(e.message));
  await dash.goto(url); await dash.waitForSelector('#tabsNav');
  return { ctx, url, fake, dash, errs };
}
/** 画面の中で記録を入れる */
const seed = (dash, snaps, arts, kv = {}) => dash.evaluate(async ({ snaps, arts, kv }) => {
  await NDB.putMany('snapshots', snaps); await NDB.putMany('articles', arts);
  for (const [k, v] of Object.entries(kv)) await NDB.kvSet(k, v);
}, { snaps, arts, kv });
const baseKv = (u) => ({ settings: { introDone: true, startGuideOff: true, perkCheck: false, checkComments: false, recordMyComments: false, saveBodies: false }, recordAccount: { urlname: u, nickname: 'にせのアカウント', from: 'first', setAt: 1 }, me: { urlname: u, nickname: 'にせのアカウント' }, fmt2: { done: true } });

/** note.com を開いて、Pen の記録が終わるまで待つ（RUN_DONE の後、ログが増えなくなるまで） */
async function openNote(ctx, dash, until, ms = 60000) {
  const note = await ctx.newPage();
  if (process.env.BFDBG) note.on('console', (m) => { if (m.text().includes('BFDBG')) console.log('   ', Date.now() % 100000, m.text()); });
  await note.goto('https://note.com/');
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { await sleep(500); if (await dash.evaluate(until)) break; }
  await sleep(1500);
  return note;
}
const getSnap = (dash, d) => dash.evaluate(async (d) => { const s = await NDB.get('snapshots', d); if (!s) return null; const arts = new Map((await NDB.getAll('articles')).map((a) => [a.key, a])); return { ...s, items: PenData.calc.hydrate(s, (k) => arts.get(k)) }; }, d);
const logs = (dash) => dash.evaluate(() => NDB.kvGet('logs', []).then((l) => l.map((x) => x.message)));
/** 月ごとの期間の動きの PV（画面の数字。マイナスは −） */
async function monthPv(dash, end = FIX_END_OF_TEST()) {
  await dash.evaluate(async (end) => { const st = await NDB.kvGet('settings', {}); await NDB.kvSet('settings', { ...st, growthPeriod: { kind: 'custom', start: '2026-10-01', end } }); }, end);
  await dash.reload(); await dash.waitForSelector('#tabsNav'); await dash.click('.tabs button[data-tab="overview"]'); await dash.waitForSelector("#periodBody .period-kpis", { timeout: 8000 }).catch(async (e) => { await dash.screenshot({ path: join(TMP, "monthpv.png"), fullPage: true }); console.log("     （期間の動きが出ない）", await dash.evaluate(async () => [await NDB.count("snapshots"), JSON.stringify(await NDB.kvGet("settings", {})), (await NDB.getAllKeys("snapshots")).join()]), (await dash.textContent("#tab-overview")).slice(0, 300)); throw e; }); await sleep(600);
  const t = await dash.textContent('#periodBody .period-kpis .kpi:nth-child(2) .value');
  return Number(t.replace(/[−ー]/g, '-').replace(/[^\d-]/g, ''));
}
const endOf = (g) => String(g.vars.endDate || g.vars.date || '');
const gaps = (gql) => gql.slice(1).map((g, i) => g.at - gql[i].at);

/* ---------- ①-1 その日の記録が CUSTOM になる（10月の期間の動きがマイナスにならない） ---------- */
async function fixLive() {
  console.log('■ ①-1 毎日の記録を CUSTOM で（9/30 まで正しい記録がある状態で、10月に記録）');
  const model = makeModel({ articles: 150 });
  const { ctx, fake, dash, errs } = await setup(model);
  const days = []; for (let d = '2026-09-25'; d <= '2026-09-30'; d = addDays(d, 1)) days.push(d);
  await seed(dash, days.map((d) => rightSnap(model, d, { final: true, finalizedAt: `${d}T20:00:00Z`, finalSource: 'note-day-end' })), articlesOf(model), baseKv('fake'));
  await openNote(ctx, dash, async () => !!(await NDB.get("snapshots", new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10))));
  const snap = await getSnap(dash, TODAY);
  const want = rightSnap(model, TODAY);
  ok(!!snap, `note.com を開くと今日（${TODAY}）の記録ができる`);
  ok(snap && snap.totals.pv === want.totals.pv && snap.totals.imp === want.totals.imp && snap.totals.articles === want.totals.articles, `今日の累計が CUSTOM の値（PV ${snap && snap.totals.pv} ＝ ${want.totals.pv}、インプレッション ${snap && snap.totals.imp} ＝ ${want.totals.imp}）`);
  ok(snap && snap.via === 'custom', '今日の記録に印 via: "custom"');
  const listQ = fake.log.gql.filter((g) => g.vars.unit && g.kind === 'list' && g.vars.first !== 20); // 1.2.0：ひと目の画面の集計・直近20本は数えない
  ok(listQ.length && listQ.every((g) => g.vars.unit === 'CUSTOM' && g.vars.date === '2014-04-01T00:00:00.000Z' && /T00:00:00\.000Z$/.test(endOf(g))), `問い合わせは CUSTOM（2014/4/1〜その日）だけ（${[...new Set(listQ.map((g) => g.vars.unit))].join(',')}）`);
  const todayQ = listQ.filter((g) => endOf(g).startsWith(TODAY));
  ok(todayQ.length === Math.ceil(model.arts.length / 100), `問い合わせの数が今までと同じ（記録1回で 記事数÷100＝${Math.ceil(model.arts.length / 100)}回。${todayQ.length}回）`);
  const pv = await monthPv(dash, TODAY);
  const sep30 = rightSnap(model, '2026-09-30');
  ok(pv > 0 && pv === want.totals.pv - sep30.totals.pv, `10月の期間の動きの PV がプラスで、CUSTOM の差と一致（${pv} ＝ ${want.totals.pv - sep30.totals.pv}）`);
  // 記事の表：8/31 以降に公開した記事の累計が CUSTOM の値
  const lateArt = model.arts.filter((a) => a.pub >= '2026-09-01' && a.pub <= '2026-09-28').pop();
  const it = snap && snap.items.find((i) => i.key === lateArt.key);
  const c = model.cum(lateArt.key, TODAY);
  ok(it && it.pv === c.pv && it.imp === c.imp, `9月に公開した記事（${lateArt.pub}）の累計が CUSTOM の値（PV ${it && it.pv} ＝ ${c.pv}）`);
  ok(gaps(fake.log.gql).every((g) => g >= 990), `問い合わせの間隔が1秒以上（いちばん短い ${Math.min(...gaps(fake.log.gql))}ms）`);
  const s930 = await getSnap(dash, '2026-09-30');
  ok(s930.totals.pv === sep30.totals.pv && s930.finalSource === 'note-day-end' && !s930.refixedAt, '9/30 以前の記録は直さない');
  ok(errs.length === 0, `画面にエラーなし ${errs.join(' / ')}`);
  await ctx.close();
}

/* ---------- ①-2 誤った 10/1・今日の記録の入ったバックアップを復元 → note を開くと直る ---------- */
async function fixRestore() {
  console.log('■ ①-2 誤った 10/1（確定済み）と今日の記録の入ったバックアップを復元 → note を開くと直る');
  const model = makeModel({ articles: 150 });
  const { ctx, fake, dash, errs } = await setup(model);
  const snaps = [];
  for (let d = '2026-09-27'; d <= '2026-09-30'; d = addDays(d, 1)) snaps.push(rightSnap(model, d, { final: true, finalizedAt: `${d}T20:00:00Z`, finalSource: 'note-day-end', followerCount: 90 }));
  const wrongDays = wrongDaysTo(TODAY, true);
  for (const d of wrongDays) snaps.push(wrongSnap(model, d, d < TODAY ? { final: true, finalizedAt: `${addDays(d, 1)}T06:42:00Z`, finalSource: 'note-day-end', followerCount: 123, capturedAt: `${d}T03:00:00.000Z` } : { followerCount: 124, capturedAt: `${d}T01:00:00.000Z` }));
  await seed(dash, snaps, articlesOf(model), baseKv('fake'));
  // バックアップ → 全部消す → 復元（画面の復元と同じ）
  const bak = await dash.evaluate(async () => { const b = await PenBackup.blob({ appVersion: penVersion() }); return b.blob.text(); });
  await dash.evaluate(async () => { for (const st of NDB.STORES) await NDB.clear(st); await NDB.kvSet('settings', { introDone: true, startGuideOff: true }); });
  await dash.reload(); await dash.waitForSelector('#tabsNav');
  const f = join(TMP, 'wrong-backup.json'); writeFileSync(f, bak);
  await dash.click('.tabs button[data-tab="data"]');
  await dash.setInputFiles('#importFile', f);
  await dash.waitForSelector('.ask-ov:not(#introPop) .pop'); await dash.click('.ask-ov:not(#introPop) .btn.primary'); await sleep(1500);
  const before = await getSnap(dash, '2026-10-01');
  ok(before && before.finalSource === 'note-day-end' && before.totals.pv === wrongSnap(model, '2026-10-01').totals.pv, '復元した 10/1 は誤った値（ALL・確定済み）');
  const pvBefore = await monthPv(dash);
  if (wrongDays.length >= 2 || TODAY > '2026-10-01') ok(pvBefore < 0, `直す前：10月の期間の動きの PV がマイナス（不具合の再現：${pvBefore}）`);
  // note を開く
  await dash.evaluate(async () => { const st = await NDB.kvGet('settings', {}); await NDB.kvSet('settings', { ...st, growthPeriod: { kind: '7' } }); });
  const n0 = fake.log.gql.length;
  await openNote(ctx, dash, async () => { const s = await NDB.get('snapshots', '2026-10-01'); const t = await NDB.get('snapshots', new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10)); return s && s.finalSource === 'note-custom' && t && t.via === 'custom'; });
  for (const d of wrongDays) {
    const s = await getSnap(dash, d), r = rightSnap(model, d);
    const isToday = d === TODAY;
    ok(s.totals.pv === r.totals.pv && s.totals.imp === r.totals.imp && s.totals.like === r.totals.like && s.totals.comment === r.totals.comment && s.totals.sales === r.totals.sales, `${d}${isToday ? '（今日）' : ''}：累計が CUSTOM の値に直った（PV ${s.totals.pv} ＝ ${r.totals.pv}）`);
    ok(isToday ? s.via === 'custom' : (s.final && s.finalSource === 'note-custom' && !!s.refixedAt), `${d}：印が付いた（${isToday ? 'via: custom' : 'finalSource: note-custom'}）`);
    if (!isToday) ok(s.followerCount === 123 && s.capturedAt === `${d}T03:00:00.000Z`, `${d}：フォロワー数・記録した時刻は残る`);
  }
  const s930 = await getSnap(dash, '2026-09-30');
  ok(s930.totals.pv === rightSnap(model, '2026-09-30').totals.pv && s930.finalSource === 'note-day-end' && s930.followerCount === 90, '9/30 以前の記録は直さない');
  const L = await logs(dash);
  const fixLog = L.filter((m) => m.includes('10月からの記録を、noteの正しい累計で直しました'));
  ok(fixLog.length === 1 && fixLog[0].includes(`${wrongDays.length}日分`), `ログに1回「10月からの記録を、noteの正しい累計で直しました（${wrongDays.length}日分）」（${fixLog.join(' / ')}）`);
  const q1 = fake.log.gql.slice(n0).filter((g) => g.vars.unit && g.kind === 'list' && g.vars.first !== 20);
  ok(q1.length === wrongDays.length * Math.ceil(model.arts.length / 100), `直すための問い合わせは 日数×記事数÷100（${q1.length}回）`);
  const pvAfter = await monthPv(dash);
  ok(pvAfter > 0 && pvAfter === rightSnap(model, FIX_END_OF_TEST()).totals.pv - rightSnap(model, '2026-09-30').totals.pv, `直した後：10月の期間の動きの PV がプラスで CUSTOM の差と一致（${pvAfter}）`);
  // 2回目は直さない（問い合わせが増えない）
  const n1 = fake.log.gql.length;
  await dash.evaluate(async () => { await NDB.kvSet('lock', null); });
  const note2 = await ctx.newPage(); await note2.goto('https://note.com/'); await sleep(6000);
  const q2 = fake.log.gql.slice(n1).filter((g) => g.vars.unit);
  ok(q2.length === 0, `2回目に開いても直さない（数字の問い合わせ ${q2.length}回）`);
  ok((await logs(dash)).filter((m) => m.includes('10月からの記録を')).length === 1, '直したログは1回だけ');
  ok(gaps(fake.log.gql).every((g) => g >= 990), `問い合わせの間隔が1秒以上（いちばん短い ${Math.min(...gaps(fake.log.gql))}ms）`);
  ok(errs.length === 0, `画面にエラーなし ${errs.join(' / ')}`);
  await ctx.close();
}

/* ---------- ①-3 別のアカウントの日は直さない・権限 ---------- */
async function fixOther() {
  console.log('■ ①-3 別のアカウントの 10月の記録は直さない');
  const model = makeModel({ articles: 20 });
  const { ctx, fake, dash } = await setup(model);
  const snaps = [rightSnap(model, '2026-09-30', { final: true, finalSource: 'note-day-end' }), wrongSnap(model, '2026-10-01', { account: 'someoneelse', final: true, finalSource: 'note-day-end' })];
  await seed(dash, snaps, articlesOf(model), baseKv('fake'));
  await openNote(ctx, dash, async () => !!(await NDB.get('snapshots', new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10))));
  const s = await getSnap(dash, '2026-10-01');
  ok(s.finalSource === 'note-day-end' && s.account === 'someoneelse', '別のアカウントの記録は直さない');
  ok(!fake.log.gql.some((g) => endOf(g).startsWith('2026-10-01')) || TODAY === '2026-10-01', 'その日の問い合わせもしない');
  ok((await logs(dash)).some((m) => m.includes('2026-10-01 の記録は直しませんでした')), 'ログに「直しませんでした（別のアカウント）」');
  await ctx.close();
  const m = JSON.parse(readFileSync(join(ROOT, 'manifest.json'), 'utf8'));
  ok(JSON.stringify(m.permissions) === '["unlimitedStorage"]' && JSON.stringify(m.host_permissions) === '["https://note.com/*"]', '権限が増えていない');
}

/* ---------- ①-4 Web版（ブックマークレット）でも CUSTOM ---------- */
async function fixWeb() {
  console.log('■ ①-4 Web版（ブックマークレット）でも CUSTOM で記録し、10月からの誤った記録を直す');
  execSync('node tools/build-web.mjs', { cwd: ROOT, env: { ...process.env, PEN_APP_URL: 'http://localhost:8766/' }, stdio: 'ignore' });
  const DOCS = join(ROOT, 'docs');
  const srv = http.createServer((q, s) => {
    let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html';
    const f = join(DOCS, p); if (!existsSync(f)) { s.writeHead(404); return s.end(); }
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' }[p.match(/\.[a-z]+$/)?.[0]] || 'application/octet-stream';
    s.writeHead(200, { 'content-type': type + '; charset=utf-8', 'access-control-allow-origin': '*' }); s.end(readFileSync(f));
  }).listen(8766);
  const model = makeModel({ articles: 30 });
  const br = await chromium.launch({ headless: true });
  const ctx = await br.newContext({ serviceWorkers: 'block' });
  const fake = await installFakeNote(ctx, model);
  const app = await ctx.newPage();
  await app.goto('http://localhost:8766/index.html'); await app.waitForSelector('#tabsNav');
  // Web版は、ブックマークレット1回で新しい方から10日分を直す。直近10日（10/1 より後）だけを入れる（0.8.0：テストを流す日に左右されないように）
  const wrongDays = []; for (let d = addDays(TODAY, -10); d < TODAY; d = addDays(d, 1)) if (d >= '2026-10-01') wrongDays.push(d);
  await seed(app, [rightSnap(model, '2026-09-30', { final: true, finalSource: 'note-day-end' }), ...wrongDays.map((d) => wrongSnap(model, d, { final: true, finalSource: 'note-day-end', followerCount: 77 }))], articlesOf(model), baseKv('fake'));
  // ブックマークレットの本体を note.com のページで動かす（読み込むコードと同じ：本体のファイルを実行）
  const file = readFileSync(join(DOCS, 'bookmarklet.txt'), 'utf8').match(/collector-[0-9a-f]+\.js/)[0];
  const code = readFileSync(join(DOCS, file), 'utf8');
  const note = await ctx.newPage();
  await note.goto('https://note.com/');
  const nav = note.waitForURL(/localhost:8766/, { timeout: 90000 });
  note.on('pageerror', (e) => console.log('     （note のページのエラー）', e.message));
  await note.evaluate(code);
  await nav.catch(async (e) => { console.log('     （Web版に移らない）', await note.textContent('#pen-web-collector').catch(() => '?')); throw e; }); await note.waitForSelector('#tabsNav'); await sleep(2500);
  const q = fake.log.gql.filter((g) => g.vars.unit);
  ok(q.length && q.every((g) => g.vars.unit === 'CUSTOM' && g.vars.date === '2014-04-01T00:00:00.000Z'), `ブックマークレットの問い合わせは CUSTOM だけ（${q.length}回）`);
  const r = await note.evaluate(async (days) => { const out = {}; for (const d of days) out[d] = await NDB.get('snapshots', d); return out; }, [...wrongDays, TODAY]);
  ok(r[TODAY] && r[TODAY].via === 'custom' && r[TODAY].totals.pv === rightSnap(model, TODAY).totals.pv, `Web版：今日の記録が CUSTOM の値（PV ${r[TODAY] && r[TODAY].totals.pv}）`);
  for (const d of wrongDays) ok(r[d] && r[d].finalSource === 'note-custom' && r[d].totals.pv === rightSnap(model, d).totals.pv && r[d].followerCount === 77, `Web版：${d} が CUSTOM の値に直った・フォロワー数は残る`);
  ok(gaps(fake.log.gql).every((g) => g >= 990), 'Web版：問い合わせの間隔が1秒以上');
  ok(existsSync(join(ROOT, 'web', 'collectors', 'collector-fa21973b3c83.js')), '古い本体のファイル（collector-fa21973b3c83.js）が残っている');
  ok(file !== 'collector-fa21973b3c83.js', `新しい本体（${file}）`);
  await br.close(); srv.close();
  execSync('node tools/build-web.mjs', { cwd: ROOT, stdio: 'ignore' }); // 本番のURLで作り直す
}

/* ② 公開記念の特典「過去の記録を埋める」のテストは、1.0.0 で特典を外したので消した（写しは C:\projects\Pen\private\backfill-src\tests\run-071.mjs）。
 *    特典を外したことの確かめは tests/run-100.mjs */

if (want('fix')) { await fixLive(); await fixRestore(); await fixOther(); }
if (want('fix') || want('web')) await fixWeb();
summary();
