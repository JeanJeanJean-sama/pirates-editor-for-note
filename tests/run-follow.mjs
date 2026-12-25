// つながり（フォロー・フォロワー。試作）のテスト
//   node tests/run-follow.mjs        （全部）
//   node tests/run-follow.mjs unit   （計算だけ）／ ui
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, ok, summary, openExt, seedSmall } from './lib.mjs';
import { makeModel, installFakeNote } from './fakenote.mjs';

const require = createRequire(import.meta.url);
const OUT = join(ROOT, 'tests', 'out');
mkdirSync(OUT, { recursive: true });
const C = require(join(ROOT, 'src', 'follow-calc.js'));
const only = process.argv[2];

/** にせの人（id は数字） */
const user = (i) => ({ id: 1000 + i, key: `k${i}`, name: `人${i}`, nickname: `人${i}`, urlname: `user${i}`, profile: '自己紹介は記録しない', userProfileImagePath: i % 4 ? `https://assets.st-note.com/x/${i}.png` : 'javascript:alert(1)', withdrawal: false, followingCount: 10 + i, followerCount: (i * 37) % 900, hasPublishedNote: i % 5 !== 0 });
const side = (list, complete = true) => ({ list, total: list.length, complete });
const range = (a, b) => Array.from({ length: b - a }, (_, k) => user(a + k));

function unitTests() {
  console.log('■ 計算');
  // 1回目：比べる相手が無いので増減なし
  let r = C.merge(null, { urlname: 'me', date: '2026-12-01', at: '2026-12-01T01:00:00Z', followers: side(range(0, 30)), followings: side(range(20, 40)) }, {});
  ok(r.events.length === 0 && r.follow.baseline === '2026-12-01', '1回目は増減を出さない（比べ始めた日＝1回目の日）');
  ok(r.follow.followers.length === 30 && r.follow.followings.length === 20, '一覧の人数');
  const c = C.counts(r.follow);
  ok(c.mutual === 10 && c.follower === 20 && c.following === 10, `相互・片方だけの人数（${JSON.stringify(c)}）`);
  ok(r.daily.mutual === 10 && r.daily.followers === 30, '日ごとの人数');
  ok(!('profile' in r.people['1000']), '自己紹介の文は記録しない');
  ok(r.people['1000'].img === '' && r.people['1001'].img.startsWith('https://'), '画像のURLは https:// だけ');
  let people = r.people, prev = r.follow, log = [];
  // 2回目：フォロワー 0〜2 が外れ、30〜32 が増えた。自分は 40 をフォロー・20 を外した
  r = C.merge(prev, { urlname: 'me', date: '2026-12-02', at: '2026-12-02T01:00:00Z', followers: side([...range(3, 30), ...range(30, 33)]), followings: side([...range(21, 40), user(40)]) }, people);
  const by = (t) => r.events.filter((e) => e.type === t).map((e) => e.person).sort();
  ok(by('followed').join() === '1030,1031,1032', `フォローしてくれた（${by('followed')}）`);
  ok(by('unfollowed').join() === '1000,1001,1002', `フォローを外された（${by('unfollowed')}）`);
  ok(by('follow').join() === '1040' && by('unfollow').join() === '1020', '自分がフォローした・外した');
  ok(r.follow.baseline === '2026-12-01', '比べ始めた日は変わらない');
  ok(r.people['1000'] && r.people['1000'].lastSeen === '2026-12-01', '外れた人の情報も残す（最後に見た日）');
  log = C.addLog(log, r.events);
  ok(C.addLog(log, r.events).length === log.length, '同じ増減は2回入れない');
  people = r.people; prev = r.follow;
  // 3回目：フォロワーの一覧が途中までしか読めなかった → フォロワーの増減は出さない（フォローは出す）
  r = C.merge(prev, { urlname: 'me', date: '2026-12-03', at: '2026-12-03T01:00:00Z', followers: side(range(3, 20), false), followings: side([...range(21, 40)]) }, people);
  ok(!r.events.some((e) => e.type === 'followed' || e.type === 'unfollowed'), '全部そろわない一覧とは比べない');
  ok(r.events.filter((e) => e.type === 'unfollow').length === 1, 'そろっている方（フォロー）は比べる');
  people = r.people; prev = r.follow;
  // 4回目：前がそろっていない → まだ比べない
  r = C.merge(prev, { urlname: 'me', date: '2026-12-04', at: '2026-12-04T01:00:00Z', followers: side(range(3, 33)), followings: side(range(21, 40)) }, people);
  ok(!r.events.some((e) => e.type === 'followed' || e.type === 'unfollowed'), '前の一覧がそろっていなかったときも比べない');
  // 別のアカウント：比べない・比べ始めた日も新しく
  r = C.merge(prev, { urlname: 'other', date: '2026-12-05', at: '2026-12-05T01:00:00Z', followers: side(range(0, 5)), followings: side([]) }, people);
  ok(r.events.length === 0 && r.follow.baseline === '2026-12-05', '別のアカウントの一覧とは比べない');
  // 大文字・小文字の違いは同じアカウント
  r = C.merge({ ...prev, urlname: 'Me' }, { urlname: 'me', date: '2026-12-05', at: 'x', followers: side(range(3, 33)), followings: side(range(21, 40)) }, people);
  ok(r.follow.baseline === '2026-12-01', 'アカウント名の大文字・小文字は区別しない');
  // 同じ人が2回出ても1人（ページの境目のずれ）
  r = C.merge(null, { urlname: 'me', date: '2026-12-01', at: 'x', followers: side([user(1), user(2), user(1)]), followings: side([]) }, {});
  ok(r.follow.followers.length === 2, '同じ人は1人として数える');
  // バックアップの合わせ方（newer）
  global.NDB = {}; global.PenData = {}; global.self = global;
  const B = require(join(ROOT, 'src', 'backup.js'));
  ok(B.mergeKv('newer', { at: '2026-12-02' }, { at: '2026-12-01' }).at === '2026-12-02', 'バックアップの一覧が古ければ、今の一覧を残す');
  ok(B.mergeKv('newer', { at: '2026-12-01' }, { at: '2026-12-02' }).at === '2026-12-02', 'バックアップの一覧が新しければ、それを使う');
  ok(B.mergeKv('newer', null, { at: '1' }).at === '1', '今が空ならバックアップの一覧');
  ok(['follow', 'followPeople', 'followLog', 'followDaily'].every((k) => B.KV.some((x) => x.key === k)), 'バックアップに入れる項目');
}

async function uiTests() {
  console.log('■ 拡張機能（にせの note）');
  const { ctx, url } = await openExt();
  const model = makeModel({ articles: 3, urlname: 'fake' });
  const fake = await installFakeNote(ctx, model, { urlname: 'fake' });
  // フォロー・フォロワーの一覧（1ページ12人）
  const lists = { followers: range(0, 40), followings: range(30, 55) };
  const reqs = [];
  await ctx.route(/https:\/\/note\.com\/api\/v2\/creators\/fake\/(followers|followings)\?page=\d+/, (route) => {
    const u = new URL(route.request().url());
    const sideName = u.pathname.split('/').pop(), page = Number(u.searchParams.get('page'));
    reqs.push({ at: Date.now(), side: sideName, page });
    const all = lists[sideName];
    const follows = all.slice((page - 1) * 12, page * 12);
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { follows, isLastPage: page * 12 >= all.length, totalCount: all.length } }) });
  });
  const page = await ctx.newPage();
  await page.goto(url);
  await seedSmall(page);
  await page.evaluate(async () => { await NDB.kvSet('settings', { ...(await NDB.kvGet('settings', {})), checkComments: false, recordMyComments: false, saveBodies: false, perkCheck: false }); });

  const note = await ctx.newPage();
  await note.goto('https://note.com/');
  await note.waitForTimeout(6000);
  ok(reqs.length === 0 && !(await page.evaluate(() => NDB.kvGet('follow', null))), 'はじめは OFF（設定を ON にするか「今すぐ記録する」を押すまで読まない）（1.1.0）');
  await page.evaluate(async () => { await NDB.kvSet('settings', { ...(await NDB.kvGet('settings', {})), followRecord: true }); });
  await note.goto('https://note.com/first');
  const waitFollow = async (date) => { for (let i = 0; i < 90; i++) { const f = await page.evaluate(() => NDB.kvGet('follow', null)); if (f && (!date || f.at !== date)) return f; await page.waitForTimeout(1000); } return null; };
  let f = await waitFollow();
  ok(!!f, 'noteを開くと一覧を記録する');
  ok(f && f.followers.length === 40 && f.followings.length === 25 && f.complete.followers && f.complete.followings, `人数と「全部そろった」（${f && f.followers.length}・${f && f.followings.length}）`);
  const pages = (s) => reqs.filter((r) => r.side === s).map((r) => r.page);
  ok(pages('followers').join() === '1,2,3,4' && pages('followings').join() === '1,2,3', `12人ごとにページを読む（${pages('followers')}／${pages('followings')}）`);
  const gaps = reqs.slice(1).map((r, i) => r.at - reqs[i].at);
  ok(gaps.every((g) => g >= 990), `問い合わせは1秒以上あける（いちばん短い ${Math.min(...gaps)}ms）`);
  const n0 = reqs.length;
  // 同じ日にもう一度開いても読まない
  await note.goto('https://note.com/somewhere');
  await note.waitForTimeout(6000);
  ok(reqs.length === n0, '1日1回（同じ日にページを移っても読まない）');

  // 増減：フォロワー 0,1 が外れ、40,41 が増えた。自分は 55 をフォローした
  lists.followers = [...range(40, 42), ...range(2, 40)];
  lists.followings = [...range(30, 55), user(55)];
  await page.evaluate(() => chrome.runtime.sendMessage({ type: 'RUN_FOLLOW' }));
  f = await waitFollow(f.at);
  const log = await page.evaluate(() => NDB.kvGet('followLog', []));
  const t = (x) => log.filter((e) => e.type === x).map((e) => e.person).sort().join();
  ok(t('followed') === '1040,1041' && t('unfollowed') === '1000,1001' && t('follow') === '1055', `「今すぐ記録する」で読み直し、増減を記録（${t('followed')}／${t('unfollowed')}／${t('follow')}）`);
  ok((await page.evaluate(() => NDB.kvGet('followForce', null))) === false, '「今すぐ」の印を戻す');

  // 別のアカウントでログイン中：記録しない
  fake.setAccount('someoneelse');
  await page.evaluate(async () => { await NDB.kvSet('accountSeen', null); await chrome.runtime.sendMessage({ type: 'RUN_FOLLOW' }); });
  await page.waitForTimeout(8000);
  const f2 = await page.evaluate(() => NDB.kvGet('follow', null));
  ok(f2.at === f.at, '別のアカウントでログイン中は記録しない');
  fake.setAccount('fake');

  // 画面
  await page.goto(`${url}#follow`);
  await page.reload(); // 同じ画面の「#」だけの移動では読み込み直さない
  await page.waitForTimeout(1500);
  const kpi = await page.$$eval('#followKpis .kpi .value', (els) => els.map((e) => e.textContent));
  ok(kpi.join() === '40,26,12,28,14', `人数のタイル（${kpi}）`);
  ok(await page.$eval('#followMap', (c) => c.hidden) && /上の「記録する」で/.test(await page.$eval('#followMapEmpty', (e) => e.textContent)), 'スキ・コメントの記録がまだなら、図の場所に案内を出す');
  const mine0 = await page.$$eval('#followLog tr[data-ev="follow"], #followLog tr[data-ev="unfollow"]', (t) => t.length);
  ok(mine0 > 0, `「すべて」には自分のフォローの増減も入る（${mine0}行）`);
  const evs = await page.$$eval('#followLog tr[data-ev]', (t) => t.map((x) => `${x.dataset.ev}:${x.textContent.replace(/\s+/g, ' ')}`));
  ok(evs.length === 4 + mine0 && evs.filter((x) => /^followed:.*フォローしてくれた/.test(x)).length === 2 && evs.some((x) => /人40/.test(x)) && evs.filter((x) => /^unfollowed:.*フォローが外れた/.test(x)).length === 2, `できごと：加わった人・外れた人を1人1行（${evs.length}行）`);
  await page.click('[data-flog="mine"]');
  ok((await page.$$eval('#followLog tr[data-ev]', (t) => t.map((x) => x.dataset.ev))).every((x) => x === 'follow' || x === 'unfollow'), '自分の動きは分けて出す');
  await page.click('[data-flog="all"]');
  await page.screenshot({ path: join(OUT, 'follow-tab.png'), fullPage: true });
  let items = await page.$$eval('#followList .fl-item', (els) => els.length);
  ok(items === 20 && /54人/.test(await page.$eval('#followListMeta', (e) => e.textContent)), '一覧ははじめ20件（全部で54人。外れた人は入れない）');
  const top2 = await page.$$eval('#followList .fl-item', (t) => t.slice(0, 3).map((x) => x.textContent));
  ok(top2.every((t) => /から/.test(t) && !/記録の前から/.test(t)), '最近つながった順：あとから加わった人が上');
  ok(top2.every((t) => /フォロワー \d+・フォロー (\d+|–)/.test(t)) && !/スキ/.test(top2[0]), 'フォロー数を出す。スキ・コメントの記録が無いうちは、回数を出さない');
  await page.click('#followMore');
  ok((await page.$$eval('#followList .fl-item', (els) => els.length)) === 54, '「もっと見る」で続き');
  await page.click('[data-fkind="gone"]');
  items = await page.$$eval('#followList .fl-item', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ')));
  ok(items.length === 2 && items.every((x) => /外れた人/.test(x)), `外れた人（${items.length}人）`);
  await page.click('[data-fkind="mutual"]');
  await page.fill('#followSearch', 'user35');
  items = await page.$$eval('#followList .fl-item', (els) => els.length);
  ok(items === 1, '探す');
  ok(!(await page.$$eval('#followList img', (els) => els.some((i) => !/^https:/.test(i.getAttribute('src'))))), '画像は https:// だけ');
  await page.fill('#followSearch', '');
  // 暗い画面・スマホの幅
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 390, height: 860 });
  await page.reload(); await page.waitForTimeout(1500);
  await page.screenshot({ path: join(OUT, 'follow-tab-mobile-dark.png'), fullPage: true });
  const icon = await page.evaluate(() => NDB.kvGet('myIcon', null));
  ok(icon && icon.urlname === 'fake' && /profile_me\.png$/.test(icon.img), '自分のアイコンのURLを記録する');
  // バックアップに入る
  const keys = await page.evaluate(async () => { const { blob } = await PenBackup.blob({}); const j = JSON.parse(await blob.text()); return Object.keys(j.kv || {}); });
  ok(['follow', 'followPeople', 'followLog', 'followDaily'].every((k) => keys.includes(k)), 'バックアップに入る');
  // OFF にすると読まない
  const n1 = reqs.length;
  await page.evaluate(async () => { await NDB.kvSet('settings', { ...(await NDB.kvGet('settings', {})), followRecord: false }); await NDB.kvSet('followForce', false); await NDB.kvSet('follow', { ...(await NDB.kvGet('follow', null)), date: '2000-01-01' }); }); // 別のアカウントのときに押した「今すぐ」は残っているので戻す
  await note.goto('https://note.com/another'); await note.waitForTimeout(6000);
  ok(reqs.length === n1, '設定でOFFにすると読まない');
  await ctx.close();
}

if (!only || only === 'unit') unitTests();
if (!only || only === 'ui') await uiTests();
summary();
