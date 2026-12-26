// v1.2.0 のテスト：ひと目で見る（note のダッシュボードの全体の集計・どこから読まれたか・直近20本・マガジン）
//   node tests/run-120.mjs        （全部）
//   node tests/run-120.mjs unit   （計算だけ）／ ext
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, ok, summary, openExt } from './lib.mjs';
import { makeModel, installFakeNote, summaryAnswer, articlesOf, rightSnap, jstToday, addDays } from './fakenote.mjs';

const require = createRequire(import.meta.url);
const C = require(join(ROOT, 'src', 'quick-calc.js'));
const QC = require(join(ROOT, 'src', 'quick-collect.js'));
const ONLY = process.argv.slice(2);
const want = (n) => !ONLY.length || ONLY.includes(n);
const TODAY = jstToday();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ==================== 計算 ==================== */
async function unitTests() {
  console.log('■ どこから読まれたかのまとめ方');
  const B = (n) => C.refBucket(n);
  ok(B('note.com') === 'note内' && B('editor.note.com') === 'note内', 'note.com・editor.note.com → note内');
  ok(B('notification') === 'noteの通知' && B('no referrer') === '参照元不明' && B('X') === 'X' && B('t.co') === 'X', '通知・参照元不明・X（t.co も）');
  ok(['Google', 'www.bing.com', 'search.yahoo.co.jp', 'duckduckgo.com', 'www.google.co.jp'].every((n) => B(n) === '検索'), '検索（Google・Bing・Yahoo!・DuckDuckGo）');
  ok(B('other') === 'その他' && B('b.hatena.ne.jp') === 'その他' && B('followverse.jeanjeanjean.workers.dev') === 'その他' && B('evilnote.com') === 'その他', 'その他（はてな・Followverse・note.com に似た名前も）');

  console.log('■ 答えの形（normalize）と期間の形（shape）');
  const model = makeModel({ articles: 30 });
  const norm = (unit, from, to) => QC.normalize(summaryAnswer(model, { unit, date: `${from}T00:00:00.000Z`, endDate: to ? `${to}T00:00:00.000Z` : null }, { today: TODAY }));
  const vd = QC.VARS.day(TODAY), vw = QC.VARS.week(TODAY), vm = QC.VARS.month(TODAY);
  ok(vd.unit === 'LAST_28_DAYS' && vd.date === `${addDays(TODAY, -27)}T00:00:00.000Z` && vw.unit === 'CUSTOM' && vw.endDate === `${TODAY}T00:00:00.000Z` && vm.unit === 'LAST_365_DAYS', '3つの期間の聞き方（日本時間の日付）');
  const day = norm('LAST_28_DAYS', addDays(TODAY, -27)), week = norm('CUSTOM', addDays(TODAY, -89), TODAY), month = norm('LAST_365_DAYS', addDays(TODAY, -364));
  ok(day.points.length === 28 && day.gran === 'DAY' && week.points.length === 13 && week.gran === 'WEEK' && month.gran === 'MONTH', `点の数（日 ${day.points.length}・週 ${week.points.length}・月 ${month.points.length}）`);
  ok(day.ref && day.ref.labels.length === 28 && week.ref.labels.length === 90, 'どこから読まれたか：日ごとのラベル（週の期間でも90日分）');
  let bad = false; try { QC.normalize({ imp: { points: [{ startDate: 'x' }] } }); } catch (e) { bad = /SHAPE/.test(e.message); }
  ok(bad, '日付の形が違えば止める（SHAPE）');
  const snaps = []; for (let i = 0; i < 40; i++) { const d = addDays(TODAY, -i); if (i !== 10) snaps.push({ date: d, followerCount: 200 - i }); }
  const items = model.arts.map((a) => ({ publishedAt: a.publishedAt }));
  const sd = C.shape(day, 'day', { today: TODAY, snaps, items });
  ok(sd.labels.length === 28 && sd.partial[27] && !sd.partial[0], '日ごと：今日の点は途中');
  ok(Math.abs(sd.ctr[5] - sd.pv[5] / sd.imp[5]) < 1e-9 && (sd.pv[5] === 0 || Math.abs(sd.likeRate[5] - sd.like[5] / sd.pv[5]) < 1e-9), 'クリック率＝PV÷インプレッション、スキ率＝スキ÷PV');
  ok(sd.likeCum[27] === sd.like.reduce((a, b) => a + b, 0), '期間の中の累計');
  const refSum = C.REF_ORDER.reduce((a, b) => a + sd.ref[b][3], 0);
  ok(refSum === sd.pv[3] && sd.ref['note内'][3] > 0 && sd.ref['検索'][3] >= 0, `どこから読まれたかの合計＝その日のPV（${refSum}・${sd.pv[3]}）`);
  ok(sd.followGain[27] === 1 && sd.followGain.filter((g) => g == null).length >= 1, `フォロワー：記録の差（1日 +1）・記録の無い日は空き`);
  const sw = C.shape(week, 'week', { today: TODAY, snaps, items });
  ok(sw.labels.length === 13 && sw.partial[0] && sw.partial[12] && /週$/.test(sw.labels[0]), '週ごと：いちばん古い週と今週は途中');
  ok(C.REF_ORDER.reduce((a, b) => a + sw.ref[b][6], 0) === sw.pv[6], '週ごと：日ごとの流入元を週にまとめる');
  const sm = C.shape(month, 'month', { today: TODAY, snaps, items });
  ok(sm.labels.length === 12 && sm.points[0].s.endsWith('-01') && /月$/.test(sm.labels[11]) && sm.partial[11], `月ごと：途中から始まる月を外して12か月・今月は途中（${sm.labels[0]}〜${sm.labels[11]}）`);
  ok(C.REF_ORDER.reduce((a, b) => a + sm.ref[b][11], 0) === sm.pv[11], '月ごと：「2026/12」のラベルを月に合わせる');
  ok(sm.posts.reduce((a, b) => a + b, 0) <= items.length && sd.posts.every((x) => x >= 0), '投稿数（公開日は日本時間）');
  const yr = C.refSeries({ points: [{ s: '2025-12-30', e: '2025-12-31' }, { s: '2026-01-01', e: '2026-01-02' }], ref: { labels: ['12/30', '12/31', '1/1', '1/2'], series: [{ name: 'note.com', data: [1, 2, 3, 4] }] } }, 'week');
  ok(yr['note内'][0] === 3 && yr['note内'][1] === 7, '年をまたいでも日付を合わせる');

  console.log('■ いまの数字（1.2.1：選んでいる期間と連動）・直近20本');
  const sumIn = (r, k) => { let t = 0; for (const a of model.arts) t += model.sumRange(a.key, r.s, r.e)[k]; return t; };
  ok(['day', 'week', 'month'].every((kd) => JSON.stringify(C.rangeOf(kd, TODAY)) === JSON.stringify(QC.rangeOf(kd, TODAY))), '期間の決め方は集める側と画面の側で同じ');
  const rd = C.rangeOf('day', TODAY), rw = C.rangeOf('week', TODAY), rm = C.rangeOf('month', TODAY);
  ok(rd.s === addDays(TODAY, -27) && rw.s === addDays(TODAY, -89) && rm.s.endsWith('-01') && rm.s > addDays(TODAY, -365) && rm.e === TODAY, `期間（日 ${rd.s}〜・週 ${rw.s}〜・月 ${rm.s}〜）`);
  const pd = C.prevOf(rd);
  ok(pd.e === addDays(rd.s, -1) && pd.s === addDays(rd.s, -28), '前の同じ長さ（28日）');
  const prev = {}; for (const [kd, r] of [['day', rd], ['week', rw], ['month', rm]]) { const p = C.prevOf(r); prev[kd] = { ...p, imp: sumIn(p, 'imp'), pv: sumIn(p, 'pv'), like: sumIn(p, 'like'), comment: sumIn(p, 'comment') }; }
  const q0 = { today: TODAY, day, week, month, prev };
  const kd = C.kpis(q0, 'day', snaps, TODAY);
  ok(kd.pv.cur === day.pv.reduce((a, b) => a + b, 0) && kd.pv.prev === prev.day.pv && kd.label.cur === '直近28日' && kd.label.prev === '前の28日', `日ごと：28日の合計と前の28日（${kd.pv.cur}・${kd.pv.prev}）`);
  const kw = C.kpis(q0, 'week', snaps, TODAY), km = C.kpis(q0, 'month', snaps, TODAY);
  ok(kw.pv.cur === week.pv.reduce((a, b) => a + b, 0) && kw.pv.prev === prev.week.pv && kw.label.cur === '直近13週', `週ごと：13週の合計と前の13週（${kw.pv.cur}・${kw.pv.prev}）`);
  ok(km.pv.cur === sm.pv.reduce((a, b) => a + b, 0) && km.pv.prev === prev.month.pv && km.range.s === rm.s && /直近12か月/.test(km.label.cur), `月ごと：12か月の合計と前の同じ期間（${km.pv.cur}・${km.pv.prev}）`);
  ok(kd.followerNow === 200 && kd.follower.cur === 28 && kd.follower.prev === null, `フォロワー：今の数と28日の増え方・前の28日の始まりの前の記録が無ければ –（${kd.follower.cur}・${kd.follower.prev}）`);
  ok(C.kpis({ ...q0, prev: { day: { ...prev.day, s: '2000-01-01' } } }, 'day', snaps, TODAY).pv.prev === null && C.kpis({ ...q0, prev: undefined }, 'day', snaps, TODAY).pv.prev === null, '前の期間の合計が無い・期間が違えば –（null）');
  const kShort = C.kpis(q0, 'day', snaps.filter((x) => x.date >= addDays(TODAY, -5)), TODAY);
  ok(kShort.follower.cur === 5 && kShort.follower.since === addDays(TODAY, -5) && kShort.follower.prev === null, `使い始めて日が浅いときは、期間の中のいちばん古い記録から（+${kShort.follower.cur}・${kShort.follower.since} から）`);
  ok(C.kpis(q0, 'day', [], TODAY).follower.cur === null && C.kpis(q0, 'day', [], TODAY).followerNow === null, '記録が無ければフォロワーは –');
  const t = C.notesTable([{ imp: 100, pv: 10 }, { imp: 200, pv: 10 }, { imp: 0, pv: 0 }, { imp: 50, pv: 10 }]);
  ok(t.maxImp === 200 && Math.abs(t.maxCtr - 0.2) < 1e-9 && Math.abs(t.medianCtr - 0.1) < 1e-9 && t.rows[2].ctr === null, '直近20本：満杯の値・クリック率の中央値（インプレッション0は数えない）');
  ok(C.ownedBy({ urlname: 'Fake' }, 'fake') && !C.ownedBy({ urlname: 'other' }, 'fake') && !C.ownedBy(null, 'fake'), 'アカウントが違う記録は使わない');

  console.log('■ 読み方（collect）：問い合わせの数・流入元を断られたとき');
  const calls = [];
  const gql = async (q, v) => { calls.push({ q, v }); if (/dashboardMetricChart/.test(q)) { const d = summaryAnswer(model, v, { today: TODAY }); return d; } if (/PenQuickPrev/.test(q)) return { day: { metrics: { pageViewCount: 7 } }, week: { metrics: {} }, month: { metrics: {} } }; return { c: { edges: [] } }; };
  const got = await QC.collect({ gql, today: TODAY });
  ok(calls.length === 5 && calls.filter((c) => /dashboardMetricChart/.test(c.q)).length === 3 && calls.filter((c) => c.v.first === 20).length === 1 && calls.filter((c) => /PenQuickPrev/.test(c.q)).length === 1, `問い合わせは5回（集計3回・直近20本1回・前の期間の合計1回。${calls.length}回）`);
  const cp = calls.find((c) => /PenQuickPrev/.test(c.q));
  ok(cp.v.d1 === `${C.prevOf(C.rangeOf('day', TODAY)).s}T00:00:00.000Z` && cp.v.e3 === `${C.prevOf(C.rangeOf('month', TODAY)).e}T00:00:00.000Z`, '前の期間の聞き方（3つの期間の前の同じ長さ）');
  ok(got.day.points.length === 28 && got.notes.length === 0 && got.today === TODAY && !got.noRef, '形');
  ok(got.prev.day.pv === 7 && got.prev.day.s === C.prevOf(C.rangeOf('day', TODAY)).s && got.prev.week.pv === 0, '前の期間の合計を記録する');
  const gotF = await QC.collect({ gql: async (q, v) => { if (/PenQuickPrev/.test(q)) throw new Error('boom'); return gql(q, v); }, today: TODAY });
  ok(gotF.day.points.length === 28 && JSON.stringify(gotF.prev) === '{}' && /boom/.test(gotF.prevError), '前の期間が読めなくても、ほかの数字は記録する');
  ok(!JSON.stringify(got).includes('legend'), '流入元の合計（legend）は記録しない（点だけ）');
  const calls2 = [];
  const gqlNoRef = async (q, v) => { calls2.push(q); if (/dashboardNoteReferrersChart/.test(q)) throw new Error('GraphQL エラー: HTTP 200 Cannot query field "dashboardNoteReferrersChart"'); if (/dashboardMetricChart/.test(q)) { const d = summaryAnswer(model, v, { today: TODAY }); delete d.ref; return d; } return { c: { edges: [] } }; };
  const got2 = await QC.collect({ gql: gqlNoRef, today: TODAY });
  ok(got2.noRef && got2.day.ref === null && got2.month.points.length > 0 && calls2.length === 6, `流入元を断られたら外して聞き直す（以後は聞かない。${calls2.length}回）`);
}

/* ==================== 拡張機能（にせの note） ==================== */
const MAGS = [
  { key: 'm1', name: 'ゆるい論考', followerCount: 4, noteCount: 111, user: { urlname: 'fake' } },
  { key: 'm2', name: '感想', followerCount: 1, noteCount: 29, user: { urlname: 'fake' } },
  { key: 'm3', name: 'みんなのマガジン', followerCount: 29, noteCount: 1470, user: { urlname: 'someone' } },
  ...Array.from({ length: 7 }, (_, i) => ({ key: `mx${i}`, name: `マガジン${i} <b>x</b>`, followerCount: 0, noteCount: i, user: { urlname: 'fake' } })),
];
const baseKv = (u, s = {}) => ({ settings: { introDone: true, startGuideOff: true, perkCheck: false, checkComments: false, recordMyComments: false, saveBodies: false, finalizePrev: false, ...s }, recordAccount: { urlname: u, nickname: 'にせのアカウント', from: 'first', setAt: 1 }, me: { urlname: u, nickname: 'にせのアカウント' }, fmt2: { done: true } });
async function setup(model, fakeOpts = {}, kv = {}, snaps = []) {
  const { ctx, url } = await openExt(fakeOpts.viewport ? { viewport: fakeOpts.viewport } : {});
  const fake = await installFakeNote(ctx, model, { magazines: MAGS, followers: 150, ...fakeOpts });
  const dash = await ctx.newPage();
  const errs = []; dash.on('pageerror', (e) => errs.push(e.message));
  await dash.goto(url); await dash.waitForSelector('#tabsNav');
  await dash.evaluate(async ({ snaps, arts, kv }) => { await NDB.putMany('snapshots', snaps); await NDB.putMany('articles', arts); for (const [k, v] of Object.entries(kv)) await NDB.kvSet(k, v); }, { snaps, arts: articlesOf(model), kv: { ...baseKv(model.urlname), ...kv } });
  return { ctx, url, fake, dash, errs };
}
async function openNote(ctx, dash, until, ms = 30000) {
  const note = await ctx.newPage();
  await note.goto('https://note.com/');
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { await sleep(400); if (await dash.evaluate(until)) break; }
  await sleep(1200);
  return note;
}
const done = `(async () => !!(await NDB.get('snapshots', '${TODAY}')) && !!(await NDB.kvGet('magazines', null)))()`;
const kv = (dash, k) => dash.evaluate((k) => NDB.kvGet(k, null), k);

async function extTests() {
  console.log('■ 拡張機能：読む順番・記録');
  const model = makeModel({ articles: 25 });
  const snaps = []; for (let i = 1; i <= 20; i++) snaps.push(rightSnap(model, addDays(TODAY, -i), { followerCount: 150 - i, final: true }));
  {
    const { ctx, fake, dash, errs } = await setup(model, {}, {}, snaps);
    const note = await openNote(ctx, dash, done);
    const g = fake.log.gql;
    const firstQuick = g.findIndex((x) => x.kind === 'quick'), firstCustom = g.findIndex((x) => x.kind === 'list' && x.vars.unit === 'CUSTOM');
    ok(firstQuick >= 0 && firstCustom > firstQuick, `ひと目の数字を毎日の記録より先に読む（${firstQuick}・${firstCustom}）`);
    ok(fake.log.quick === 3 && g.filter((x) => x.kind === 'list' && x.vars.unit === 'LAST_28_DAYS' && x.vars.first === 20).length === 1, `集計3回と直近20本1回（${fake.log.quick}）`);
    const ts = g.map((x) => x.at); let minGap = Infinity; for (let i = 1; i < ts.length; i++) minGap = Math.min(minGap, ts[i] - ts[i - 1]);
    ok(minGap >= 990, `問い合わせは1秒以上あける（いちばん短い間 ${minGap}ミリ秒）`);
    const q = await kv(dash, 'quick'), m = await kv(dash, 'magazines');
    ok(q && q.urlname === 'fake' && q.day.points.length === 28 && q.notes.length === 20 && q.today === TODAY, `記録 quick（${q && q.notes.length}本）`);
    ok(m && m.list.length === 10 && fake.log.mags === 2 && m.list.find((x) => x.key === 'm3').mine === false && m.date === TODAY, `記録 magazines（${m && m.list.length}誌・${fake.log.mags}ページ）`);
    ok(fake.log.posts.every((p) => p === '/api/v3/graphql/auth'), 'note への書き込みなし');
    const logs = await kv(dash, 'logs');
    ok(logs.some((l) => /ひと目の画面の数字を読みました/.test(l.message)) && logs.some((l) => /マガジンのフォロワー数を読みました（10誌）/.test(l.message)), '動作ログ');
    // 2回目：3時間以内なら読まない
    const before = fake.log.quick, mb = fake.log.mags;
    await note.goto('https://note.com/fake/n/n000000000001'); await sleep(5000);
    ok(fake.log.quick === before && fake.log.mags === mb, '3時間以内・同じ日はもう一度読まない（マガジンは1日1回）');
    await dash.evaluate(() => NDB.kvGet('quick').then((q) => NDB.kvSet('quick', { ...q, at: new Date(Date.now() - 4 * 3600e3).toISOString() })));
    await note.goto('https://note.com/fake/n/n000000000002'); await sleep(9000);
    ok(fake.log.quick === before + 3, '3時間たてば読み直す');

    console.log('■ 画面（概要の上半分）');
    await dash.reload(); await dash.waitForSelector('#quickBox:not([hidden])');
    await sleep(600);
    const info = await dash.evaluate(() => ({
      cards: document.querySelectorAll('#quickBox .q-card').length, svgs: document.querySelectorAll('#quickBox .q-card svg').length,
      kpis: [...document.querySelectorAll('#quickBox .q-kpi')].map((x) => x.textContent), rows: document.querySelectorAll('#quickNotesCard tbody tr').length,
      mags: document.querySelectorAll('#quickMagCard tbody tr').length, magText: document.querySelector('#quickMagCard').textContent,
      before: !!(document.querySelector('#quickBox').compareDocumentPosition(document.querySelector('#totalsBox')) & Node.DOCUMENT_POSITION_FOLLOWING),
      pressed: document.querySelector('[data-qperiod][aria-pressed="true"]').dataset.qperiod,
      firstMag: document.querySelector('#quickMagCard tbody tr td').textContent, injected: !!document.querySelector('#quickMagCard b x, #quickMagCard tbody b:not(:only-child) + b'),
      ticks: document.querySelectorAll('#quickBox .q-card:first-child .q-tick').length,
    }));
    ok(info.cards === 8 && info.svgs === 8, `2列のグラフのカード8枚（${info.cards}）`);
    ok(info.kpis.length === 4 && /150人/.test(info.kpis[0]) && /直近28日 \+20（記録を始めた \d+\/\d+ から）/.test(info.kpis[0]) && /ページビュー（直近28日）/.test(info.kpis[1]) && /前の28日 [0-9,]+/.test(info.kpis[1]), `いまの数字は選んでいる期間（${info.kpis[0].slice(0, 40)}／${info.kpis[1].slice(0, 40)}）`);
    const qk = await kv(dash, 'quick');
    const pvShown = Number((/（直近28日）([0-9,]+)/.exec(info.kpis[1]) || [])[1].replace(/,/g, ''));
    ok(pvShown === qk.day.pv.reduce((a, b) => a + b, 0) && new RegExp(`前の28日 ${qk.prev.day.pv.toLocaleString('en-US')}`).test(info.kpis[1]), `ページビュー：28日の合計と前の28日の合計（${pvShown}・${qk.prev.day.pv}）`);
    ok(info.rows === 20 && info.mags === 10 && /みんなのマガジン/.test(info.firstMag) && /参加しているマガジン（@someone）/.test(info.magText), '直近20本の表・マガジンの表（フォロワーの多い順・参加しているマガジンの印）');
    ok(/マガジン0 <b>x<\/b>/.test(info.magText), 'マガジンの名前の記号はそのまま文字で出す（HTMLにならない）');
    ok(info.before && info.pressed === 'day', '概要の上（累計の前）・初めは日ごと');
    await dash.click('[data-qperiod="week"]'); await sleep(300);
    const wk = await dash.evaluate(() => ({ badge: document.querySelector('#quickBox .q-badge').textContent, n: document.querySelector('#quickBox .q-card svg').querySelectorAll('.q-hit').length, sub: document.querySelector('.q-sub').textContent }));
    ok(wk.badge === '週ごと' && wk.n === 13 && /13週/.test(wk.sub), `週ごとに切り替え（${wk.n}区切り）`);
    const wkK = await dash.evaluate(() => [...document.querySelectorAll('#quickBox .q-kpi')].map((x) => x.textContent));
    ok(/ページビュー（直近13週）/.test(wkK[1]) && /前の13週/.test(wkK[1]) && /直近13週/.test(wkK[0]), 'いまの数字も週ごとに変わる');
    await dash.click('[data-qperiod="month"]'); await sleep(800);
    const mo = await dash.evaluate(() => ({ n: document.querySelector('#quickBox .q-card svg').querySelectorAll('.q-hit').length, set: null }));
    ok(mo.n === 12, `月ごと（${mo.n}か月）`);
    const moK = await dash.evaluate(() => [...document.querySelectorAll('#quickBox .q-kpi')].map((x) => x.textContent));
    ok(/ページビュー（直近12か月（\d+月〜））/.test(moK[1]) && /前の同じ期間/.test(moK[1]), `いまの数字も月ごとに変わる（${moK[1].slice(0, 40)}）`);
    const st = await kv(dash, 'settings');
    ok(st.quickPeriod === 'month', '選んだ期間を覚える');
    await dash.reload(); await dash.waitForSelector('#quickBox:not([hidden])'); await sleep(500);
    ok(await dash.evaluate(() => document.querySelector('[data-qperiod][aria-pressed="true"]').dataset.qperiod === 'month'), '開き直しても同じ期間');
    // 表示する機能でOFF
    await dash.evaluate(async () => { const s = await NDB.kvGet('settings'); await NDB.kvSet('settings', { ...s, features: { ...(s.features || {}), quick: false } }); });
    await dash.reload(); await dash.waitForSelector('#tabsNav'); await sleep(600);
    ok(await dash.evaluate(() => { const b = document.querySelector('#quickBox'); return b.hidden || getComputedStyle(b).display === 'none'; }), '表示する機能でOFFにすると隠れる');
    ok(!errs.length, `画面のエラーなし ${errs.join(' / ')}`);
    await ctx.close();
  }

  console.log('■ 設定でOFF・流入元を断られる・読めない・別のアカウント');
  {
    const { ctx, fake, dash } = await setup(model, {}, { settings: { ...baseKv('fake').settings, quickRecord: false } });
    await openNote(ctx, dash, `(async () => !!(await NDB.get('snapshots', '${TODAY}')))()`);
    await sleep(1500);
    ok(!fake.log.quick && !fake.log.mags && !(await kv(dash, 'quick')), '設定でOFFなら読まない（集計もマガジンも）');
    await dash.reload(); await dash.waitForSelector('#quickBox:not([hidden])');
    ok(await dash.evaluate(() => /OFFなので/.test(document.querySelector('#quickBox').textContent)), 'OFFのときの案内');
    // 「今すぐ読み込む」
    await dash.click('[data-action="quick-run"]');
    const t0 = Date.now(); while (Date.now() - t0 < 20000 && !(await kv(dash, 'quick'))) await sleep(400);
    ok(!!(await kv(dash, 'quick')) && !(await kv(dash, 'quickForce')), '「今すぐ読み込む」はOFFでも1回だけ読む');
    await sleep(6000);
    ok(await dash.evaluate(() => document.querySelectorAll('#quickBox .q-card').length === 8), '読み込んだら画面が自動で新しくなる');
    await ctx.close();
  }
  {
    const { ctx, fake, dash } = await setup(model, { noRef: true });
    await openNote(ctx, dash, done);
    const q = await kv(dash, 'quick');
    ok(q && q.noRef && q.day.ref === null && q.month.points.length > 0 && fake.log.refused === 1, `流入元を断られたら、それを外して読む（断られたのは${fake.log.refused}回）`);
    await dash.reload(); await dash.waitForSelector('#quickBox:not([hidden])'); await sleep(400);
    ok(await dash.evaluate(() => /どこから読まれたかの数字を読めませんでした/.test(document.querySelector('#quickBox').textContent) && document.querySelectorAll('#quickBox .q-card').length === 8), '画面は「読めませんでした」で、ほかのグラフは出す');
    await ctx.close();
  }
  {
    const { ctx, dash } = await setup(model, { quickFail: true });
    await openNote(ctx, dash, `(async () => !!(await NDB.get('snapshots', '${TODAY}')))()`, 45000);
    const logs = await kv(dash, 'logs');
    ok(!!(await dash.evaluate((d) => NDB.get('snapshots', d), TODAY)) && logs.some((l) => l.level === 'warn' && /ひと目の画面の数字を読めませんでした/.test(l.message)), '集計が読めなくても毎日の記録は続ける（注意のログだけ）');
    await ctx.close();
  }
  {
    const { ctx, dash } = await setup(model, {}, { quick: { v: 1, urlname: 'other', at: new Date().toISOString(), today: TODAY, day: { points: [] }, notes: [] } });
    await dash.reload(); await dash.waitForSelector('#quickBox:not([hidden])');
    ok(await dash.evaluate(() => /まだ読んでいません/.test(document.querySelector('#quickBox').textContent)), '別のアカウントの記録は出さない');
    const r = await dash.evaluate(() => new Promise((res) => chrome.runtime.sendMessage({ type: 'SAVE_QUICK', payload: { quick: { urlname: 'other', at: 'x' } } }, res)));
    ok(r && r.ok === false && (await kv(dash, 'quick')).urlname === 'other', '別のアカウントの数字は記録しない（SAVE_QUICK）');
    await ctx.close();
  }

  console.log('■ スマホ幅・暗い画面');
  {
    const { ctx, dash, errs } = await setup(model, { viewport: { width: 375, height: 800 } }, {}, snaps);
    await openNote(ctx, dash, done);
    await dash.reload(); await dash.waitForSelector('#quickBox:not([hidden])'); await sleep(500);
    const m = await dash.evaluate(() => ({ over: document.documentElement.scrollWidth - document.documentElement.clientWidth, cols: getComputedStyle(document.querySelector('.q-grid')).gridTemplateColumns.split(' ').length }));
    ok(m.over <= 1 && m.cols === 1, `スマホ幅：横にはみ出さない・グラフは1列（${m.over}px・${m.cols}列）`);
    await dash.emulateMedia({ colorScheme: 'dark' }); await sleep(300);
    const c = await dash.evaluate(() => { const r = document.querySelector('.q-r-x.q-bar') || document.querySelector('.q-sw.q-r-x'); return getComputedStyle(r).getPropertyValue('--q').trim(); });
    ok(/e6e6e6/i.test(c), `暗い画面：X の色は明るい色（${c}）`);
    ok(!errs.length, `画面のエラーなし ${errs.join(' / ')}`);
    await ctx.close();
  }
}

(async () => {
  if (want('unit')) await unitTests();
  if (want('ext')) await extTests();
  summary();
})();
