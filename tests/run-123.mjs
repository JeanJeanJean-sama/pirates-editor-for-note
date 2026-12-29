// v1.2.3 のテスト：記事verse my pick（Followverse）に、自分の記事の一覧を渡す（article-export.js・relation-handoff.js）
//   node tests/run-123.mjs        （全部）
//   node tests/run-123.mjs unit   （計算だけ）／ file ／ ext
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { ROOT, ok, summary, openExt } from './lib.mjs';
import { makeModel, installFakeNote, articlesOf, rightSnap, jstToday, addDays } from './fakenote.mjs';

const require = createRequire(import.meta.url);
const A = require(join(ROOT, 'src', 'article-export.js'));
const H = require(join(ROOT, 'src', 'relation-handoff.js'));
const ONLY = process.argv.slice(2);
const want = (n) => !ONLY.length || ONLY.includes(n);
const TODAY = jstToday();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const IMG = (i) => `https://assets.st-note.com/production/uploads/images/${i}/eyecatch.png`;

/* ==================== 計算 ==================== */
function unitTests() {
  console.log('■ 中身を作る（build）');
  const me = { id: 1001, urlname: 'fake', nickname: 'にせのアカウント' };
  const myIcon = { urlname: 'Fake', img: 'https://assets.st-note.com/production/uploads/images/1/profile_me.png' };
  const item = (i, extra = {}) => ({ key: `n${String(i).padStart(12, '0')}`, title: `記事 ${i}`, url: `https://note.com/fake/n/n${String(i).padStart(12, '0')}`, status: 'published', publishedAt: `2026-12-${String(1 + (i % 27)).padStart(2, '0')}T01:00:00.000Z`, imp: 9, pv: 5, like: i, comment: 1, sales: 300, ...extra });
  const items = Array.from({ length: 10 }, (_, i) => item(i + 1));
  items[0].eyecatch = IMG(1);
  items[1].eyecatch = 'https://evil.example/x.png';
  items.push(item(90, { status: 'draft' }), item(91, { status: 'DELETED' }), item(92, { status: 'private' }), item(93, { status: 'unpublished' }));
  const snap = { date: TODAY, account: 'fake', listComplete: true, items };
  const bodies = [
    { noteKey: items[2].key, price: 300, isLimited: true, hashtags: ['AI', '#note', 'AI', ' '], eyecatch: IMG(3), html: '<p>本文は渡さない</p>' },
    { noteKey: items[3].key, price: 0, isLimited: false, hashtags: [], eyecatch: 'javascript:alert(1)', html: 'x' },
    { noteKey: items[4].key, price: 0, isLimited: true, hashtags: ['限定'] },
    { noteKey: 'nother0000001', price: 500, hashtags: ['ほかの記事'] },
  ];
  const now = new Date('2026-12-27T12:00:00.000Z');
  let r = A.build({ me, myIcon, snapshot: snap, bodies, today: TODAY, now });
  ok(r.ok && r.data.kind === 'followverse-articles' && r.data.v === 1 && r.data.app === "Pirates' Editor for note", '種類・版・アプリの名前');
  ok(r.data.exportedAt === '2026-12-27T21:00:00+09:00', `作った日時は日本時間の書き方（${r.data.exportedAt}）`);
  ok(JSON.stringify(r.data.me) === JSON.stringify({ id: 1001, urlname: 'fake', name: 'にせのアカウント', icon: myIcon.img }), '自分（id・note ID・名前・アイコン）');
  ok(r.data.articles.length === 10 && !r.data.articles.some((a) => /^n0+9[0-3]$/.test(a.key)), `公開中の記事だけ（下書き・削除・非公開・公開をやめた記事は入れない。${r.data.articles.length}本）`);
  ok(r.data.articles.every((a, i, l) => !i || Date.parse(l[i - 1].publishAt) >= Date.parse(a.publishAt)), '新しい順');
  const by = (k) => r.data.articles.find((a) => a.key === k);
  ok(by(items[0].key).publishAt === '2026-12-02T10:00:00+09:00' && by(items[0].key).title === '記事 1' && by(items[0].key).likeCount === 1, `公開日（日本時間）・題名・スキの数（${by(items[0].key).publishAt}）`);
  ok(by(items[0].key).eyecatch === IMG(1) && !('eyecatch' in by(items[1].key)), '見出し画像は https://assets.st-note.com/ のものだけ');
  ok(by(items[2].key).eyecatch === IMG(3) && !('eyecatch' in by(items[3].key)), '毎日の記録に画像が無ければ、本文の記録の画像（これも assets だけ）');
  ok(by(items[2].key).paid === true && JSON.stringify(by(items[2].key).tags) === '["AI","note"]', '本文を記録した記事：有料・ハッシュタグ（# を外し、重ね・空は消す）');
  ok(by(items[3].key).paid === false && JSON.stringify(by(items[3].key).tags) === '[]' && by(items[4].key).paid === true, '無料・タグなし／値段0円でも有料の線があれば有料（本文の記録の画面と同じ）');
  ok(!('paid' in by(items[0].key)) && !('tags' in by(items[0].key)), '本文を記録していない記事は、有料・ハッシュタグを項目ごと省く');
  const s = JSON.stringify(r.data);
  ok(!/"(pv|imp|sales|comment|url|status|html)"/.test(s) && !/本文は渡さない|ほかの記事|nother/.test(s), 'ビュー・売上・コメント数・本文・ほかの記事は入れない');
  ok(!('magazines' in r.data), 'マガジンは入れない（記事ごとのマガジンを持っていない）');
  ok(r.data.complete === true && r.info.reasons.length === 0, 'そろっていれば complete: true');
  ok(A.invalid(r.data) === '', '渡してよい形（invalid）');

  console.log('■ complete（分からなければ false）');
  const c = (snapX, b = bodies) => A.build({ me, myIcon, snapshot: snapX, bodies: b, today: TODAY, now });
  ok(c({ ...snap, listComplete: undefined }).data.complete === false && c({ ...snap, listComplete: undefined }).info.reasons.join() === 'list', '一覧を最後まで読めた印が無い（前の版の記録）→ false');
  ok(c({ ...snap, date: addDays(TODAY, -1) }).data.complete === true, '最新の記録が昨日 → true');
  ok(c({ ...snap, date: addDays(TODAY, -2) }).data.complete === false, '最新の記録が2日前 → false');
  ok(c({ ...snap, items: [...items, item(50, { title: '' })] }).data.complete === false, '題名の無い記事がある → false（その記事は入れない）');
  ok(c({ ...snap, items: [...items, item(51, { publishedAt: '' })] }).data.articles.length === 10, '公開日の無い記事は入れない');
  ok(c({ ...snap, items: [...items, { ...items[0] }] }).data.articles.length === 10, '同じ記事は1回だけ');
  r = c({ ...snap, items: [...items, item(60, { publishedAt: '2026-12-28T01:00:00.000Z' }), item(61, { status: 'LIMITED' }), item(62, { status: 'reserved' }), item(63, { status: 'SCHEDULED' })] });
  ok(r.data.articles.length === 10 && r.data.complete === true, `限定公開・予約投稿だと分かる記事（公開日が今より後・状態の文字）は外す。complete はそのまま（${r.data.articles.length}本）`);
  const many = Array.from({ length: 1200 }, (_, i) => item(i + 1, { publishedAt: new Date(Date.UTC(2020, 0, 1) + i * 864e5).toISOString() }));
  r = c({ ...snap, items: many }, []);
  ok(r.data.articles.length === 1000 && r.data.complete === false && r.info.reasons.includes('max') && r.data.articles[0].key === many[1199].key, `1,000本まで（新しい順。${r.data.articles.length}本・complete ${r.data.complete}）`);
  const big = Array.from({ length: 900 }, (_, i) => item(i + 1, { title: 'あ'.repeat(300), eyecatch: IMG(`${i}/${'x'.repeat(2000)}`) }));
  r = c({ ...snap, items: big }, []);
  const size = Buffer.byteLength(JSON.stringify(r.data));
  ok(size <= A.MAX_BYTES && r.data.complete === false && r.info.reasons.includes('size') && r.data.articles.length > 100, `全体で2MBまで（古い記事から外す。${r.data.articles.length}本・${Math.round(size / 1024)}KB）`);

  console.log('■ 作れないとき');
  ok(A.build({ me: { urlname: 'fake' }, snapshot: snap, today: TODAY }).error === 'id', '数字の番号（me.id）が無い → 作らない');
  ok(A.build({ me: null, snapshot: snap, today: TODAY }).error === 'me', '自分が分からない → 作らない');
  ok(A.build({ me, snapshot: null, today: TODAY }).error === 'none', '記録が無い → 作らない');
  ok(A.build({ me, snapshot: { ...snap, account: 'other' }, today: TODAY }).error === 'account', '最新の記録が別のアカウント → 作らない');
  ok(A.build({ me, myIcon: { urlname: 'other', img: myIcon.img }, snapshot: snap, today: TODAY }).data.me.icon === undefined, '別のアカウントのアイコンは入れない');
  ok(A.build({ me, myIcon: { urlname: 'fake', img: 'https://evil.example/i.png' }, snapshot: snap, today: TODAY }).data.me.icon === undefined, 'assets 以外のアイコンは入れない');
  ok(A.build({ me, snapshot: { ...snap, items: [] }, today: TODAY }).data.articles.length === 0, '公開中の記事が0本でも作れる（空の一覧）');

  console.log('■ 形の確かめ（invalid）');
  const d = A.build({ me, snapshot: snap, today: TODAY, now }).data;
  ok(A.invalid({ ...d, kind: 'followverse-relations' }) === 'kind' && A.invalid(null) === 'kind', '種類が違う');
  ok(A.invalid({ ...d, me: { urlname: 'fake' } }) === 'me', 'me.id が無い');
  ok(A.invalid({ ...d, articles: [{ key: 'x', title: 't', publishAt: 'p' }] }) === 'article', '記事のキーの形が違う');
  ok(A.invalid({ ...d, people: [] }) === 'key:people', 'ほかの項目（people など）は入れさせない');

  console.log('■ 受け渡しの種類（relation-handoff.js）');
  const t = H.makeToken();
  ok(H.openUrl('abc', t, H.URL_FV, 'articles') === `https://followverse.jeanjeanjean.workers.dev/mypick/#pen-articles=abc.${t}`, '記事verse my pick を開くアドレス');
  ok(H.openUrl('abc', t) === `https://followverse.jeanjeanjean.workers.dev/#pen-handoff=abc.${t}`, '今までの「Followverse で開く」のアドレスは変わらない');
  ok(H.kindOfType('PEN_ARTICLES_GET') === 'articles' && H.kindOfType('PEN_RELATIONS_GET') === 'relations' && H.kindOfType('PEN_X') === '' && H.kindOfType(undefined) === '', '頼みの type → 種類');
  ok(H.KINDS.articles.kv !== H.KINDS.relations.kv, '置き場所を分ける');
}

/* ==================== ファイル ==================== */
function fileTests() {
  console.log('■ 版・権限・Web版');
  const man = JSON.parse(read('manifest.json'));
  ok(man.version === '1.2.3', `版の番号 ${man.version}`);
  ok(JSON.stringify(man.permissions) === '["unlimitedStorage"]' && JSON.stringify(man.host_permissions) === '["https://note.com/*"]', '権限は増えていない');
  ok(JSON.stringify(man.externally_connectable) === JSON.stringify({ matches: ['https://followverse.jeanjeanjean.workers.dev/*'] }), 'externally_connectable は変えない（/mypick/ も入っている）');
  ok(/importScripts\([^)]*'article-export\.js'/.test(read('src/background.js')), 'background.js が article-export.js を読む');
  ok(read('src/dashboard.html').includes('<script src="article-export.js"></script>'), '画面が article-export.js を読む');
  const idx = readFileSync(join(ROOT, 'docs', 'index.html'), 'utf8');
  ok(!idx.includes('article-export') && !readdirSync(join(ROOT, 'docs', 'app')).includes('article-export.js'), 'Web版には入れない');
  ok(/記事verse my pick/.test(read('PRIVACY.md')) && /サーバー/.test(read('PRIVACY.md').split('記事verse my pick').slice(1).join('')), 'PRIVACY に、Followverse のサーバーに保存されることを書く');
  ok(/1\.2\.3/.test(read('README.md')) && /記事verse my pick/.test(read('README.md')), 'README（版・記事verse my pick）');
}

/* ==================== 拡張機能 ==================== */
const baseKv = (u) => ({ settings: { introDone: true, startGuideOff: true, perkCheck: false, checkComments: false, recordMyComments: false, saveBodies: false, finalizePrev: false, quickRecord: false }, recordAccount: { urlname: u, nickname: 'にせのアカウント', from: 'first', setAt: 1 }, me: { urlname: u, nickname: 'にせのアカウント' }, fmt2: { done: true } });

async function extTests() {
  console.log('■ 拡張機能：記録・⬇ ダウンロード');
  const model = makeModel({ articles: 25 });
  model.arts.forEach((a, i) => { if (i % 3 === 0) a.thumb = `${IMG(i)}?width=600`; });
  const snaps = []; for (let i = 1; i <= 3; i++) snaps.push(rightSnap(model, addDays(TODAY, -i), { final: true }));
  const { ctx, url } = await openExt();
  const fake = await installFakeNote(ctx, model, {});
  const dash = await ctx.newPage();
  const errs = []; dash.on('pageerror', (e) => errs.push(e.message));
  await dash.goto(url); await dash.waitForSelector('#tabsNav');
  await dash.evaluate(async ({ snaps, arts, kv }) => { await NDB.putMany('snapshots', snaps); await NDB.putMany('articles', arts); for (const [k, v] of Object.entries(kv)) await NDB.kvSet(k, v); }, { snaps, arts: articlesOf(model), kv: baseKv(model.urlname) });
  await dash.goto(`${url}#follow`); await dash.reload(); await dash.waitForSelector('#mypickCard');
  const toast = () => dash.evaluate(() => [...document.querySelectorAll('.toast, #toast, [role="status"]')].map((x) => x.textContent).join(' '));
  let dls = 0; dash.on('download', () => dls++);
  await dash.click('[data-action="mypick-download"]'); await sleep(600);
  ok(dls === 0 && /数字の番号/.test(await toast()), `数字の番号（me.id）がまだ無ければ作らない（${(await toast()).slice(0, 40)}）`);

  // note を開いて記録（毎日の記録に「最後まで読めた」印がつく・me.id も分かる）
  const note = await ctx.newPage();
  await note.goto('https://note.com/');
  for (let i = 0; i < 60; i++) { await sleep(500); if (await dash.evaluate((d) => NDB.get('snapshots', d).then((s) => !!s), TODAY)) break; }
  await sleep(1500);
  const snap = await dash.evaluate((d) => NDB.get('snapshots', d), TODAY);
  ok(snap && snap.listComplete === true && snap.via === 'custom', `毎日の記録に、一覧を最後まで読めた印（listComplete ${snap && snap.listComplete}）`);
  ok(fake.log.posts.every((p) => p === '/api/v3/graphql/auth'), 'note への書き込みなし');
  // 本文の記録（2本）とアイコン
  await dash.evaluate(async ({ k1, k2 }) => {
    await NDB.putMany('bodies', [
      { noteKey: k1, title: 't', price: 500, isLimited: true, hashtags: ['AI', '旅'], html: '<p>本文は渡さない</p>', fetchedAt: new Date().toISOString() },
      { noteKey: k2, title: 't', price: 0, isLimited: false, hashtags: [], html: '<p>本文</p>', fetchedAt: new Date().toISOString() },
    ]);
    await NDB.kvSet('myIcon', { urlname: 'fake', img: 'https://assets.st-note.com/production/uploads/images/1/profile_me.png' });
  }, { k1: model.arts[24].key, k2: model.arts[23].key });
  await dash.reload(); await dash.waitForSelector('#mypickCard');
  const download = async () => { const [d] = await Promise.all([dash.waitForEvent('download'), dash.click('[data-action="mypick-download"]')]); return { name: d.suggestedFilename(), j: JSON.parse(readFileSync(await d.path(), 'utf8')) }; };
  const { name, j } = await download();
  ok(/^pen-articles-\d{4}-\d{2}-\d{2}\.json$/.test(name), `ファイルの名前 ${name}`);
  ok(j.kind === 'followverse-articles' && j.v === 1 && j.me.id === 1001 && j.me.urlname === 'fake' && j.me.name === 'にせのアカウント' && /^https:\/\/assets\.st-note\.com\//.test(j.me.icon), '種類・自分（id・note ID・名前・アイコン）');
  ok(j.complete === true && j.articles.length === 25, `公開中の全記事・complete: true（${j.articles.length}本）`);
  const newest = model.arts.slice().sort((a, b) => b.pub.localeCompare(a.pub) || b.key.localeCompare(a.key));
  ok(j.articles[0].key === newest[0].key && j.articles.every((a, i, l) => !i || l[i - 1].publishAt >= a.publishAt), '新しい順');
  const a0 = j.articles.find((a) => a.key === model.arts[0].key);
  ok(a0.title === model.arts[0].title && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+09:00$/.test(a0.publishAt) && Date.parse(a0.publishAt) === Date.parse(model.arts[0].publishedAt), `題名・公開日（${a0.publishAt}）`);
  ok(j.articles.every((a) => { const m = model.arts.find((x) => x.key === a.key); return a.likeCount === model.cum(a.key, TODAY).like; }), 'スキの数は今日の記録の数');
  ok(j.articles.filter((a) => a.eyecatch).length === model.arts.filter((a) => a.thumb).length && j.articles.every((a) => !a.eyecatch || (a.eyecatch.startsWith('https://assets.st-note.com/') && !a.eyecatch.includes('?'))), `見出し画像（${j.articles.filter((a) => a.eyecatch).length}本・大きさの指定は外す）`);
  const b1 = j.articles.find((a) => a.key === model.arts[24].key), b2 = j.articles.find((a) => a.key === model.arts[23].key);
  ok(b1.paid === true && JSON.stringify(b1.tags) === '["AI","旅"]' && b2.paid === false && JSON.stringify(b2.tags) === '[]' && j.articles.filter((a) => 'paid' in a).length === 2, '有料・ハッシュタグは本文を記録した記事だけ');
  ok(!/本文は渡さない|"pv"|"sales"|"imp"|"people"|"likers"/.test(JSON.stringify(j)), '本文・ビュー・売上・人は入れない');
  ok(/25本/.test(await toast()), `お知らせ（${(await toast()).slice(0, 60)}）`);

  console.log('■ my pick を作る（ワンクリックで渡す）');
  const fvHtml = `<!doctype html><meta charset="utf-8"><title>にせの Followverse</title><script>
    window.ask = (ext, token, type = 'PEN_ARTICLES_GET') => new Promise((res) => { try { chrome.runtime.sendMessage(ext, { type, token }, (r) => res(r || { ok: false, error: String(chrome.runtime.lastError && chrome.runtime.lastError.message) })); } catch (e) { res({ ok: false, error: 'throw:' + e.message }); } });
    const m = location.hash.match(/^#pen-articles=([a-p]{32})\\.([0-9a-f]{32})$/);
    window.handoff = m ? { ext: m[1], token: m[2] } : null;
    window.first = m ? window.ask(m[1], m[2]) : Promise.resolve(null);
  </script>`;
  await ctx.route(/^https:\/\/(followverse\.jeanjeanjean\.workers\.dev|evil\.example)\/.*/, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: fvHtml }));
  const [fv] = await Promise.all([ctx.waitForEvent('page'), dash.click('[data-action="mypick-handoff"]')]);
  await fv.waitForLoadState().catch(() => {});
  const [extId, pend] = await dash.evaluate(async () => [chrome.runtime.id, await NDB.kvGet('fvArticles', null)]);
  const fvUrl = H.openUrl(extId, pend.token, H.URL_FV, 'articles');
  ok(pend && /^[0-9a-f]{32}$/.test(pend.token) && (fv.url() === fvUrl || fv.url().startsWith('chrome-error://')) && fvUrl.includes('/mypick/#pen-articles='), `記事verse my pick のページが開く（${fvUrl.replace(/=.*/, '=…')}）`);
  ok(!(await dash.evaluate(() => NDB.kvGet('fvHandoff', null))), '「Followverse で開く」の置き場所は使わない');
  await fv.goto(fvUrl);
  const got = await fv.evaluate(() => window.first);
  ok(got && got.ok && got.data.kind === 'followverse-articles' && got.data.articles.length === 25, `中身を受け取れる（${got && got.ok ? got.data.articles.length + '本' : JSON.stringify(got)}）`);
  const strip = (x) => JSON.stringify({ ...x, exportedAt: '' });
  ok(strip(got.data) === strip(j), '⬇ ダウンロードと同じ中身');
  const again = await fv.evaluate(() => window.ask(window.handoff.ext, window.handoff.token));
  ok(again && !again.ok && again.error === 'none' && !(await dash.evaluate(() => NDB.kvGet('fvArticles', null))), `2回目は渡さない・用意を消す（${again && again.error}）`);

  console.log('■ 2つの受け渡しを混ぜない');
  const offer = (type, data) => dash.evaluate(([t, d]) => chrome.runtime.sendMessage({ type: t, payload: { data: d } }), [type, data]);
  const oa = await offer('FV_ARTICLES_OFFER', got.data);
  const orl = await offer('FV_OFFER', { kind: 'followverse-relations', people: [] });
  const ta = oa.token, tr = orl.token;
  ok(oa.ok && orl.ok && ta !== tr && oa.url.includes('/mypick/#pen-articles=') && orl.url.includes('/#pen-handoff='), '合言葉もアドレスも別');
  const x1 = await fv.evaluate(([e, t]) => window.ask(e, t, 'PEN_ARTICLES_GET'), [extId, tr]);
  const x2 = await fv.evaluate(([e, t]) => window.ask(e, t, 'PEN_RELATIONS_GET'), [extId, ta]);
  ok(x1.error === 'token' && x2.error === 'token', `片方の合言葉では、もう片方の中身を渡さない（${x1.error}・${x2.error}）`);
  const x3 = await fv.evaluate(([e, t]) => window.ask(e, t, 'PEN_OTHER_GET'), [extId, ta]);
  ok(x3.error === 'type', '知らない頼みは type');
  const y1 = await fv.evaluate(([e, t]) => window.ask(e, t, 'PEN_ARTICLES_GET'), [extId, ta]);
  const y2 = await fv.evaluate(([e, t]) => window.ask(e, t, 'PEN_RELATIONS_GET'), [extId, tr]);
  ok(y1.ok && y1.data.kind === 'followverse-articles' && y2.ok && y2.data.kind === 'followverse-relations', 'それぞれの合言葉で、それぞれの中身');
  // 期限切れ・ほかのサイト・形の違う中身
  const o4 = await offer('FV_ARTICLES_OFFER', got.data);
  await dash.evaluate(async () => { const h = await NDB.kvGet('fvArticles', null); await NDB.kvSet('fvArticles', { ...h, at: Date.now() - 3 * 60e3 }); });
  const late = await fv.evaluate(([e, t]) => window.ask(e, t), [extId, o4.token]);
  ok(late.error === 'expired' && !(await dash.evaluate(() => NDB.kvGet('fvArticles', null))), '2分を過ぎたら渡さず、用意を消す');
  const o5 = await offer('FV_ARTICLES_OFFER', got.data);
  const evil = await ctx.newPage();
  await evil.goto('https://evil.example/' + o5.url.slice(o5.url.indexOf('#')));
  const ev = await evil.evaluate(() => window.first);
  ok(!ev || !ev.ok, `ほかのサイトからは受け取れない（${ev && ev.error}）`);
  ok(await dash.evaluate(() => NDB.kvGet('fvArticles', null).then((h) => !!h)), 'ほかのサイトから頼まれても、用意は残る');
  await evil.close();
  const bad = await offer('FV_ARTICLES_OFFER', { ...got.data, people: [{ urlname: 'x' }] });
  const bad2 = await offer('FV_ARTICLES_OFFER', { ...got.data, kind: 'followverse-relations' });
  ok(!bad.ok && !bad2.ok, `形の違う中身は置かない（${bad.error}）`);
  const logs = await dash.evaluate(() => NDB.kvGet('logs', []));
  ok(logs.some((l) => /記事verse my pick に、自分の記事の一覧を渡しました（25本）/.test(l.message || '')), '渡したことを動作ログに書く');
  const kvKeys = await dash.evaluate(async () => Object.keys(JSON.parse(await (await PenBackup.blob({})).blob.text()).kv || {}));
  ok(!kvKeys.includes('fvArticles'), '渡す用意はバックアップに入れない');

  console.log('■ そろっているか分からないとき');
  await dash.evaluate(async (d) => { const s = await NDB.get('snapshots', d); delete s.listComplete; await NDB.put('snapshots', s); }, TODAY);
  await dash.reload(); await dash.waitForSelector('#mypickCard');
  const { j: j2 } = await download();
  ok(j2.complete === false && j2.articles.length === 25 && /分かりません/.test(await toast()), `一覧を最後まで読めた印が無い → complete: false・お知らせ（${(await toast()).slice(-60)}）`);
  await (await dash.$('#mypickCard')).screenshot({ path: join(ROOT, 'tests', 'out', 'mypick-card.png') }).catch(() => {});
  ok(!errs.length, `画面のエラーなし ${errs.join(' / ')}`);
  await ctx.close();
}

(async () => {
  if (want('unit')) unitTests();
  if (want('file')) fileTests();
  if (want('ext')) await extTests();
  summary();
})();
