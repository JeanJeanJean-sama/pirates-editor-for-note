// v1.1.0 のテスト：関係性の記録（自分の記事にスキ・コメントをくれた人）と、Followverse に渡すファイル
//   node tests/run-110.mjs        （全部）
//   node tests/run-110.mjs unit   （計算だけ）／ ext
import { readFileSync, existsSync, readdirSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { ROOT, ok, summary, openExt } from './lib.mjs';
import { makeModel, installFakeNote, rightSnap, articlesOf, jstToday, addDays } from './fakenote.mjs';

const require = createRequire(import.meta.url);
const C = require(join(ROOT, 'src', 'relation-calc.js'));
const H = require(join(ROOT, 'src', 'relation-handoff.js'));
const ONLY = process.argv.slice(2);
const want = (n) => !ONLY.length || ONLY.includes(n);
const OUT = join(ROOT, 'tests', 'out'); mkdirSync(OUT, { recursive: true });
const TODAY = jstToday();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
/** note の書き方の日時（日本時間・+09:00）。n日前 */
const at = (n, h = 12) => `${addDays(TODAY, -n)}T${String(h).padStart(2, '0')}:00:00+09:00`;
/** スキの一覧の人（2026/12/19 に確かめた形） */
const likeUser = (i, extra = {}) => ({ id: 5000 + i, key: `key${i}`, nickname: `人${i}`, urlname: `user${i}`, profile: '自己紹介は記録しない', user_profile_image_url: `https://assets.st-note.com/production/uploads/images/${i}.png`, follower_count: i * 3, is_me: false, custom_domain: null, is_no_urlname_user: false, ...extra });
/** コメントの一覧の人（数字の id は無い） */
const comUser = (i, extra = {}) => ({ key: `key${i}`, urlname: `user${i}`, nickname: `人${i}`, profile_image_url: `https://assets.st-note.com/production/uploads/images/${i}.png`, ...extra });
const comment = (k, u, n, extra = {}) => ({ key: k, user: u, created_at: at(n), comment: { type: 'root', children: [{ type: 'element', children: [{ type: 'text', value: 'コメントの本文（記録しない）' }] }] }, reply_count: 0, is_root: true, ...extra });

/* ==================== 計算 ==================== */
function unitTests() {
  console.log('■ 読む記事を決める（plan）');
  const items = Array.from({ length: 60 }, (_, i) => ({ key: `n${String(i).padStart(12, '0')}`, status: 'published', publishedAt: `2026-0${1 + (i % 9)}-${String(1 + (i % 27)).padStart(2, '0')}T00:00:00Z`, like: i, comment: i % 3 }));
  items.push({ key: 'ndraft0000001', status: 'draft', publishedAt: '2026-12-01T00:00:00Z', like: 0, comment: 0 });
  let p = C.plan(items, {}, 'recent');
  ok(p.length === 50 && !p.some((x) => x.key === 'ndraft0000001'), `最近の50本（下書きは入れない。${p.length}本）`);
  const newest = C.publicItems(items).slice(0, 50).map((i) => i.key);
  ok(p.every((x) => newest.includes(x.key)), '公開日の新しい順に50本');
  ok(C.plan(items, {}, 'all').length === 60, 'すべて（60本）');
  const st = ['PUBLISHED', 'Published', 'published', '', undefined, 'OPEN', 'DRAFT', 'draft', 'DELETED', 'UNPUBLISHED', 'private'].map((s, i) => ({ key: `ns${i}`, status: s, publishedAt: '2026-01-01', like: 0, comment: 0 }));
  ok(C.plan(st, {}, 'all').map((x) => x.key).join() === 'ns0,ns1,ns2,ns3,ns4,ns5', `状態の書き方が大文字でも読む・下書き・削除・非公開は外す（2026/12/22。${C.plan(st, {}, 'all').map((x) => x.status)}）`);
  const arts = Object.fromEntries(items.map((i) => [i.key, { v: C.V, like: i.like, comment: i.comment, complete: true }]));
  ok(C.plan(items, arts, 'all').length === 0, '2回目：数が同じなら読まない');
  arts[items[3].key].like = 99; arts[items[4].key].complete = false; arts[items[5].key].comment = 9;
  p = C.plan(items, arts, 'all');
  ok(p.map((x) => x.key).sort().join() === [items[3].key, items[4].key, items[5].key].sort().join(), `スキ・コメントの数が違う記事と、最後まで読めなかった記事だけ（${p.length}本）`);

  const old = Object.fromEntries(items.map((i) => [i.key, { like: i.like, comment: i.comment, complete: true }]));
  const re = C.plan(items, old, 'all');
  ok(re.length === items.filter((i) => C.publicItems([i]).length && i.comment > 0).length && re.every((x) => x.comment > 0), `記録の形が古い記事（v なし）は、コメントのあるものだけ1回読み直す（${re.length}本）`);
  ok(C.plan(items, Object.fromEntries(Object.entries(old).map(([k, v]) => [k, { ...v, v: C.V }])), 'all').length === 0, '新しい形（v: 2）なら読み直さない');

  console.log('■ 人の形（person）');
  ok(C.person(likeUser(1)).nid === 5001 && C.person(likeUser(1)).img.startsWith('https://assets.st-note.com/'), 'スキの人：数字の id・アイコン');
  ok(!('profile' in C.person(likeUser(1))) && !('key' in C.person(likeUser(1))), '自己紹介は持たない');
  ok(C.person(likeUser(2, { user_profile_image_url: 'javascript:alert(1)' })).img === '', 'アイコンは https://assets.st-note.com/ だけ（javascript: は捨てる）');
  ok(C.person(likeUser(3, { user_profile_image_url: 'https://evil.example/x.png' })).img === '', 'ほかのサイトのアイコンも捨てる');
  ok(C.person({ urlname: '../x', nickname: 'x' }) === null && C.person(null) === null, 'note ID の形が違う人は捨てる');

  console.log('■ 記録に合わせる（mergeArticle）');
  let r = C.mergeArticle({}, { key: 'n1', like: 3, comment: 1, anon: 1, likers: [{ user: likeUser(1), at: at(1) }, { user: likeUser(2), at: at(40) }], commenters: [{ user: comUser(1), at: at(2) }], complete: true, readAt: `${TODAY}T03:00:00.000Z` });
  ok(r.article.likers.length === 2 && r.article.likers[0].id === 'user1' && r.article.anon === 1 && r.article.complete, '記事の記録');
  ok(r.people.user1.nid === 5001 && r.people.user1.firstSeen === TODAY, '人の記録（数字の id・はじめて見た日）');
  const ppl = r.people;
  r = C.mergeArticle(ppl, { key: 'n2', likers: [], commenters: [{ user: comUser(1, { nickname: '人1（名前を変えた）' }), at: at(0) }], complete: true, readAt: `${TODAY}T04:00:00.000Z` });
  ok(r.people.user1.nid === 5001 && r.people.user1.nickname === '人1（名前を変えた）', 'コメントの一覧（数字の id なし）で読んでも、数字の id は残し、名前は新しくする');

  console.log('■ ブロックした人（2026/12/22）');
  {
    const ppl0 = {};
    const g = C.mergeArticle(ppl0, { key: 'n9', likers: [{ user: likeUser(7), at: at(3) }, { user: likeUser(8), at: at(4) }], commenters: [{ user: comUser(7), at: at(2), blocked: true }, { user: comUser(8), at: at(1) }], complete: true, readAt: `${TODAY}T03:00:00.000Z` });
    ok(g.article.v === C.V && g.article.commenters.find((c) => c.id === 'user7').b === 1 && !('b' in g.article.commenters.find((c) => c.id === 'user8')), 'ブロックした人のコメントに印（b: 1）をつけて持つ');
    ok(g.people.user7.blocked === true && g.people.user7.blockedSeen === TODAY && g.people.user8.blocked === false, '人の記録に、ブロック中か・確かめた日');
    const arts9 = { n9: g.article }, ppl9 = g.people;
    const by = (mode) => Object.fromEntries(C.summarize(arts9, ppl9, { today: TODAY, blocked: mode }).map((r) => [r.id, r]));
    ok(!by('hide').user7 && by('hide').user8, '出さない（初め）：ブロックした人は表に出ない');
    ok(by('likes').user7 && by('likes').user7.likes.count === 1 && by('likes').user7.comments.count === 0 && by('likes').user7.blocked, 'スキだけ数える');
    ok(by('all').user7.likes.count === 1 && by('all').user7.comments.count === 1 && by('all').user7.blocked && !by('all').user8.blocked, '数える（ブロック中の印）');
    ok(!by(undefined).user7 && !by('へんな値').user7, '設定が無い・おかしいときは「出さない」');
    const bl = C.blockedList(arts9, ppl9, { today: TODAY });
    ok(bl.length === 1 && bl[0].id === 'user7' && bl[0].likes.count === 1 && bl[0].comments.count === 1 && bl[0].blockedSeen === TODAY, 'ブロックした人の一覧（スキ・コメントは全部数える）');
    const ex = (mode) => C.exportJson({ me: { urlname: 'me' }, relArticles: arts9, relPeople: ppl9, items: [], today: TODAY, blocked: mode });
    ok(ex('hide').blocked === 'hide' && !JSON.stringify(ex('hide').people).includes('user7') && !ex('hide').events.some((e) => e.who === 'user7'), 'ファイル（出さない）：人にもできごとにも入れない');
    ok(ex('hide').articles[0].likeCount === 2 && ex('hide').articles[0].commentCount === 2, 'ファイルの記事の数は note の数のまま');
    ok(ex('likes').events.filter((e) => e.who === 'user7').map((e) => e.t).join() === 'like', 'ファイル（スキだけ）');
    ok(ex('all').people.find((x) => x.urlname === 'user7').blocked === true && ex('all').events.filter((e) => e.who === 'user7').length === 2, 'ファイル（数える）：blocked: true の印');
    // ブロックを解除したあと読み直すと外れる
    const g2 = C.mergeArticle(ppl9, { key: 'n9', likers: [], commenters: [{ user: comUser(7), at: at(2) }], complete: true, readAt: `${TODAY}T05:00:00.000Z` });
    ok(g2.people.user7.blocked === false && C.blockedList({ n9: g2.article }, { ...ppl9, ...g2.people }, { today: TODAY }).length === 0, 'ブロックを解除して読み直すと、一覧から外れる');
  }

  console.log('■ ブロックした人を調べる（計算。2026/12/22）');
  {
    const NOW = Date.parse(`${TODAY}T03:00:00Z`);
    const ago = (d) => new Date(NOW - d * 864e5).toISOString();
    const follow = { urlname: 'me', followers: ['1', '2'], followings: ['2', '3'] };
    const followPeople = { 1: { urlname: 'Cur1' }, 2: { urlname: 'cur2' }, 3: { urlname: 'cur3' }, 4: { urlname: 'Old4', nickname: '前の人4' }, 5: { urlname: 'both5', nickname: '前の人5' }, 6: { urlname: 'me' } };
    const relPeople = { cur1: { urlname: 'Cur1' }, both5: { urlname: 'Both5' }, rel6: { urlname: 'rel6', nickname: 'スキの人6' }, rel7: { urlname: 'rel7', blocked: true, blockedSeen: TODAY }, me: { urlname: 'me' }, bad: { urlname: 'あ' } };
    const t = (o = {}) => C.blockTargets({ follow, followPeople, relPeople, blockCheck: {}, me: 'ME', now: NOW, ...o });
    const ids = t().map((x) => x.id);
    ok(ids.slice().sort().join() === 'both5,old4,rel6,rel7', `調べる人：前のフォロー・フォロワーとスキ・コメントの人（${ids}）`);
    ok(!ids.some((x) => /^cur/.test(x)) && !ids.includes('me'), '今のフォロー・フォロワーと自分は調べない（大文字・小文字の違いも同じ人）');
    ok(ids.filter((x) => x === 'both5').length === 1, '前のフォロワーで、スキ・コメントもくれた人は1回だけ');
    ok(ids[0] === 'rel7', 'コメントでブロックの印がある人を先に');
    ok(t().find((x) => x.id === 'old4').urlname === 'Old4' && t().find((x) => x.id === 'old4').nickname === '前の人4', '調べる人の note ID（書き方はそのまま）と名前');
    const bc = { old4: { urlname: 'Old4', blocked: false, checkedAt: ago(29) }, both5: { urlname: 'both5', blocked: true, checkedAt: ago(31) }, rel6: { urlname: 'rel6', missing: true, checkedAt: ago(2) } };
    ok(t({ blockCheck: bc }).map((x) => x.id).sort().join() === 'both5,rel7', '2回目：まだ調べていない人と、30日たった人だけ（読めなかった人も30日は調べない）');
    ok(t({ blockCheck: bc, all: true }).length === 4, '「全員を調べ直す」');
    ok(t({ follow: null }).map((x) => x.id).sort().join() === 'both5,cur1,rel6,rel7', 'つながりの記録が無いときは、スキ・コメントの人だけ（今のフォロワーかは分からない）');
    ok(C.blockMinutes(300) === 6 && C.blockMinutes(1) === 1, `時間の目安（300人で約${C.blockMinutes(300)}分）`);
    const e1 = C.blockEntry({ id: 'x', urlname: 'X', nickname: 'エックス' }, { blocked: true }, 'T'), e2 = C.blockEntry({ id: 'x', urlname: 'X' }, { missing: true }, 'T');
    ok(e1.blocked === true && e1.checkedAt === 'T' && e1.urlname === 'X' && e2.missing && !('blocked' in e2), '記録の形（blocked・checkedAt／読めなかった人は missing）');

    // 合わせ方：コメントの印と調べた結果の新しいほう
    const g = C.mergeArticle({}, { key: 'n9', likers: [{ user: likeUser(7), at: at(3) }, { user: likeUser(8), at: at(3) }], commenters: [{ user: comUser(7), at: at(2), blocked: true }, { user: comUser(8), at: at(1) }], complete: true, readAt: `${addDays(TODAY, -5)}T03:00:00.000Z` });
    const arts = { n9: g.article }, ppl = g.people;
    ok(C.blockedSet(arts, ppl, {}).has('user7'), 'コメントの印だけ：ブロックした人');
    ok(!C.blockedSet(arts, ppl, { user7: { blocked: false, checkedAt: ago(1) } }).has('user7'), '後で調べて「していない」と分かった人は外す（コメントの印が古い）');
    ok(C.blockedSet(arts, ppl, { user7: { blocked: false, checkedAt: ago(9) } }).has('user7'), '調べたのがコメントより前なら、コメントの印を使う');
    ok(C.blockedSet(arts, ppl, { user8: { blocked: true, checkedAt: ago(1) } }).has('user8'), '調べてブロック中と分かった人（コメントでは印なし・古い）');
    ok(C.blockedSet(arts, ppl, { user7: { missing: true, checkedAt: ago(0) } }).has('user7'), '読めなかった人の記録は、ブロックかどうかを変えない');
    const bc2 = { user8: { urlname: 'user8', blocked: true, checkedAt: ago(1) }, old4: { urlname: 'Old4', nickname: '前の人4', blocked: true, checkedAt: ago(2) }, rel6: { urlname: 'rel6', blocked: false, checkedAt: ago(1) } };
    const bl = C.blockedList(arts, ppl, { today: TODAY, blockCheck: bc2 });
    const by = Object.fromEntries(bl.map((r) => [r.id, r]));
    ok(bl.length === 3 && by.user7 && by.user8 && by.old4, `一覧は「コメント」と「調べた」を合わせる（${bl.map((r) => r.id)}）`);
    ok(by.user7.via.join() === 'comment' && by.user8.via.join() === 'check' && by.old4.via.join() === 'check', 'どちらで分かったか');
    ok(by.user8.blockedSeen === addDays(TODAY, -1) && by.user7.blockedSeen === addDays(TODAY, -5), '確かめた日');
    ok(by.old4.p.urlname === 'Old4' && by.old4.likes.count === 0 && by.old4.comments.count === 0, 'スキ・コメントの無い前のフォロワーも出る（数は0）');
    ok(by.user8.likes.count === 1 && by.user8.comments.count === 1, '調べて分かった人のスキ・コメントの数');
    const sum = (mode) => Object.fromEntries(C.summarize(arts, ppl, { today: TODAY, blocked: mode, blockCheck: bc2 }).map((r) => [r.id, r]));
    ok(!sum('hide').user8 && sum('likes').user8.comments.count === 0 && sum('likes').user8.likes.count === 1 && sum('all').user8.blocked, '表での扱い（出さない・スキだけ・数える）は調べて分かった人にも効く');
    const ex = C.exportJson({ me: { urlname: 'me' }, relArticles: arts, relPeople: ppl, items: [], today: TODAY, blocked: 'hide', blockCheck: bc2 });
    ok(!ex.events.some((e) => e.who === 'user8') && !ex.people.some((p) => p.urlname === 'user8'), 'ファイルでの扱いも同じ（出さない）');
    ok(C.exportJson({ me: { urlname: 'me' }, relArticles: arts, relPeople: ppl, items: [], today: TODAY, blocked: 'all', blockCheck: bc2 }).people.find((p) => p.urlname === 'user8').blocked === true, 'ファイル（数える）：調べて分かった人にも blocked: true');
  }

  console.log('■ できごと・図（計算）');
  {
    const L = (id, n) => ({ id, at: at(n) });
    const arts = { n1: { likers: [L('newbie', 2), L('regular', 5), L('gone', 100), L('mut', 3)], commenters: [L('regular', 1), L('gone', 70)] }, n2: { likers: [L('regular', 40), L('gone', 90)], commenters: [] } };
    const ppl = Object.fromEntries(['newbie', 'regular', 'gone', 'mut'].map((x) => [x, { urlname: x, nickname: x }]));
    const follow = { urlname: 'me', date: TODAY, followers: ['1', '2', '3'], followings: ['1', '2'], complete: { followers: true, followings: true } };
    const fp = { 1: { urlname: 'Mut' }, 2: { urlname: 'quiet1' }, 3: { urlname: 'regular' }, 4: { urlname: 'left4', nickname: '外れた4' } };
    const rows = C.withRel(C.summarize(arts, ppl, { today: TODAY }), C.followMap(follow, fp, []));
    const r = rows.find((x) => x.id === 'regular');
    ok(r.total === 3 && r.first === at(40) && r.last === at(1) && r.rel === 'follower', 'はじめて・最後は、スキとコメントを合わせて見る');
    const D = (n) => addDays(TODAY, -n);
    const daily = { [D(9)]: { followers: 10 }, [D(8)]: { followers: 11 }, [D(2)]: { followers: 10 } };
    const log = [{ date: D(8), type: 'followed', person: '3' }, { date: D(2), type: 'unfollowed', person: '4' }];
    const tl = C.timeline({ rows, followLog: log, followPeople: fp, followDaily: daily });
    ok(tl.length === 6 && tl.every((e, i) => !i || tl[i - 1].date >= e.date), `できごとは新しい順（${tl.length}件）`);
    ok(tl.find((e) => e.id === 'left4').since === D(8) && tl.find((e) => e.type === 'followed').since === '', '記録の間があいたときだけ「◯〜◯の間」');
    ok(tl.find((e) => e.id === 'gone').date === D(100) && tl.find((e) => e.id === 'gone').type === 'firstLike', '記録を始める前の「はじめて来た」も出る');
    ok(!C.timeline({ rows: [], followLog: log, followPeople: fp, followDaily: daily, hidden: new Set(['left4']) }).some((e) => e.id === 'left4'), 'ブロックした人（出さない）は、できごとにも出さない');
    const b1 = C.followBins({ followLog: log, followDaily: daily, from: D(27), to: TODAY });
    ok(b1.length === 10 && b1.reduce((a, b) => a + b.plus, 0) === 1 && b1.reduce((a, b) => a + b.minus, 0) === 1 && b1[0].followers === 10 && b1[3].followers === null, 'グラフ：31日までは1日ごと（記録の無い日は空）');
    const b2 = C.followBins({ followLog: log, followDaily: { [D(60)]: { followers: 5 }, ...daily }, from: '', to: TODAY });
    ok(b2.length === 9 && b2.every((b) => addDays(b.from, 6) === b.to) && b2.at(-1).to === TODAY, `グラフ：長い期間は7日ごと（${b2.length}本）`);
    const many = Array.from({ length: 300 }, (_, i) => ({ id: `u${i}`, total: 300 - i, last: '' }));
    for (const narrow of [false, true]) for (const n of [1, 7, 19, 300]) {
      const m = C.rings(many.slice(0, n), narrow), N = m.nodes;
      const far = N.every((p, i) => N.every((q, k) => k <= i || Math.hypot(p.x - q.x, p.y - q.y) > p.r + q.r) && Math.hypot(p.x - m.w / 2, p.y - (m.h / 2 - 6)) > p.r + m.self);
      ok(N.length === Math.min(n, narrow ? 18 : 40) && far && N.every((p) => p.x - p.r >= 0 && p.x + p.r <= m.w && p.y - p.r >= 0 && p.y + p.r + 16 <= m.h), `図：${n}人（${narrow ? 'スマホ' : 'パソコン'}）→ ${N.length}人。重ならず、はみ出さない`);
    }
    ok(C.rings(many, false).nodes.slice(0, 6).every((p) => p.ring === 0) && C.rings(many, false).nodes[0].row.id === 'u0', '回数の多い人が内側');
  }

  console.log('■ 自分がスキ・コメントした人（計算）');
  {
    const O = require(join(ROOT, 'src', 'relation-out.js'));
    const NOW = Date.now(), ago = (d) => new Date(NOW - d * 864e5).toISOString();
    const rec = O.likesRecord({ urlname: 'me', at: 'T', got: { complete: true, items: [{ key: 'na', urlname: 'Aoi', nickname: 'あおい', img: 'javascript:x', cc: 2 }, { key: 'nb', urlname: 'aoi', cc: 0 }, { key: 'nc', urlname: 'ME', cc: 9 }, { key: 'bad/key', urlname: 'x' }, { key: 'nd', urlname: 'bun', cc: 4 }] } });
    ok(Object.keys(rec.likes.items).join() === 'na,nb,nd' && rec.likes.items.na.who === 'aoi' && rec.people.aoi.img === '', 'スキの記録：自分の記事・形の違うものは入れない。アイコンは note のものだけ');
    const my = [{ noteKey: 'nz', author: 'zoe' }, { noteKey: 'na', author: 'aoi', commentKey: 'k1' }, { noteKey: 'nq', author: 'zoe', commentKey: 'k9' }, { noteKey: 'nm', author: 'me' }];
    const plan = (comments) => O.commentPlan({ likes: rec.likes, comments, myComments: my, me: 'me', now: NOW }).map((x) => x.key).join();
    ok(plan({}) === 'na,nd,nz,nq', 'コメントを探す記事：コメントのあるスキした記事と、Pen が知っている記事（自分の記事は除く）');
    ok(plan({ na: { cc: 2 }, nd: { cc: 3 }, nz: { checkedAt: ago(29) }, nq: { checkedAt: ago(31) } }) === 'nd,nq', '2回目：コメントの数が変わった記事と、30日たった記事だけ');
    const comments = { na: { who: 'aoi', list: [{ k: 'k1' }, { k: 'k2' }] }, nd: { who: 'bun', list: [] } };
    const t = O.totals({ likes: rec.likes, comments, myComments: my, me: 'me' });
    ok(t.get('aoi').likes === 2 && t.get('aoi').comments === 2 && t.get('bun').likes === 1 && t.get('bun').comments === 0 && t.get('zoe').comments === 1 && !t.has('me'), '人ごとの数（同じコメントは1回だけ）');
    const rows = [{ id: 'aoi', p: {}, likes: { count: 5 }, comments: { count: 0 }, total: 5, last: 'x' }];
    const all = O.addOut({ rows, likes: rec.likes, comments, myComments: my, outPeople: rec.people, followPeople: {}, fm: new Map([['bun', { following: true, follower: false }]]), hidden: new Set(['zoe']), me: 'me' });
    ok(all.length === 2 && all[0].out.likes === 2 && !all[0].outOnly && all[1].id === 'bun' && all[1].outOnly && all[1].rel === 'following' && all[1].likes.count === 0, '表：自分からだけの人も行にする・ブロックした人（含めない）は出さない');
    const jx = { v: 1, people: [{ urlname: 'Aoi', likes: { count: 5 } }], events: [1] };
    const jo = O.addToExport(jx, { likes: rec.likes, comments, myComments: my, outPeople: { ...rec.people, bun: { urlname: 'Bun', nickname: 'ぶん', img: 'http://x' } }, followPeople: {}, fm: new Map([['bun', { following: true, follower: false, since: '', nid: 7 }]]), hidden: new Set(['zoe']), me: 'me' });
    ok(jo.people.length === 2 && jo.people[0].out.likes === 2 && jo.people[0].out.comments === 2 && jo.people[0].likes.count === 5 && jo.people[1].urlname === 'Bun' && jo.people[1].id === 7 && jo.people[1].out.likes === 1 && jo.people[1].likes.count === 0 && !jo.people[1].icon && jo.events.length === 1 && jo.out.comments === true, 'ファイル：people に out を足す・自分からだけの人も入る・ブロックした人（含めない）は入れない');
    ok(!('out' in jx.people[0]) && O.addToExport(jx, { likes: null }) === jx, 'ファイル：記録が無ければ元のまま');
    const had = { na: { cc: 2, list: [{ k: 'k1' }] }, nd: { cc: 4, list: [] }, nz: { checkedAt: ago(1), list: [{ k: 'z' }], m: 1 }, nq: { checkedAt: ago(1), list: [{ k: 'k9' }] } };
    const plan2 = (share) => O.commentPlan({ likes: rec.likes, comments: had, myComments: my, me: 'me', now: NOW, share }).map((x) => x.key).join();
    ok(plan2(true) === 'na,nq' && plan2(false) === '', 'コメントのタブにまだ無い分は、見つかった記事だけ1回読み直す（設定がオフなら読まない）');
    const mr = O.myRecords({ key: 'na', who: 'aoi', author: 'Aoi', like: { t: '題', u: 'https://note.com/Aoi/n/na' }, got: { list: [{ k: 'k1', at: 'A', info: { excerpt: 'こんにちは', replyCount: 2 } }, { k: 'k2', at: 'B' }] }, now: 'N' });
    ok(mr.length === 1 && mr[0].id === 'na#k1' && mr[0].noteTitle === '題' && mr[0].author === 'Aoi' && mr[0].excerpt === 'こんにちは' && mr[0].replyCount === 2, 'コメントのタブの記録の形（親コメントだけ）');
    ok(O.likesRecord({ urlname: 'me', at: 'T', got: { items: [{ key: 'n1', urlname: 'a', url: 'javascript:x', title: 't' }] } }).likes.items.n1.u === '', 'URL は https:// だけ');
    const f1 = { 1: { urlname: 'Aoi', nickname: '古い名前', img: 'i-old', lastSeen: '2026-12-01' } }, r1 = { aoi: { urlname: 'aoi', nickname: '新しい名前', img: '', lastSeen: '2026-12-20' } };
    C.syncNames(f1, r1, null);
    ok(f1[1].nickname === '新しい名前' && f1[1].img === 'i-old' && r1.aoi.nickname === '新しい名前' && r1.aoi.img === 'i-old', '名前とアイコンは、いちばん新しく見たものにそろえる');
    ok(O.minutes(400) === 9, '時間の目安（400本で約9分）');
  }

  console.log('■ 集計（summarize）');
  const relArticles = {
    na: { likers: [{ id: 'user1', at: at(1) }, { id: 'user2', at: at(40) }], commenters: [{ id: 'user1', at: at(3) }, { id: 'user1', at: at(2) }], anon: 2, complete: true },
    nb: { likers: [{ id: 'user1', at: at(35) }], commenters: [], anon: 0, complete: true },
  };
  const relPeople = { user1: { urlname: 'User1', nickname: '人1', nid: 5001 }, user2: { urlname: 'user2', nickname: '人2' } };
  const s = C.summarize(relArticles, relPeople, { today: TODAY });
  const u1 = s.find((x) => x.id === 'user1'), u2 = s.find((x) => x.id === 'user2');
  ok(u1.likes.count === 2 && u1.likes.articles === 2 && u1.likes.d30 === 1 && u1.likes.last === at(1) && u1.likes.first === at(35), `スキ：回数・何本・30日・最後・はじめて（${JSON.stringify({ ...u1.likes, arts: undefined })}）`);
  ok(u1.comments.count === 2 && u1.comments.articles === 1 && u1.comments.last === at(2), 'コメント：回数・何本・最後');
  ok(u2.likes.count === 1 && u2.likes.d30 === 0 && u2.comments.count === 0, '30日より前だけの人');
  const s2 = C.summarize(relArticles, relPeople, { today: TODAY, from: addDays(TODAY, -30) });
  ok(!s2.some((x) => x.id === 'user2') && s2.find((x) => x.id === 'user1').likes.count === 1, '期間で絞る');

  console.log('■ つながりとの合わせ方・Followverse に渡すファイル');
  const follow = { urlname: 'me', date: TODAY, baseline: addDays(TODAY, -100), followers: ['5001', '7000'], followings: ['5001'] };
  const followPeople = { 5001: { id: '5001', urlname: 'User1', firstSeen: addDays(TODAY, -100) }, 7000: { id: '7000', urlname: 'onlyfollower', firstSeen: addDays(TODAY, -5) } };
  const followLog = [{ id: 'x', date: addDays(TODAY, -5), type: 'followed', person: '7000' }];
  const fm = C.followMap(follow, followPeople, followLog);
  ok(fm.get('user1').follower && fm.get('user1').following && fm.get('onlyfollower').since === addDays(TODAY, -5), '相互・フォロワー・いつから');
  const j = C.exportJson({ me: { urlname: 'me' }, relArticles, relPeople, items: [{ key: 'na', publishedAt: '2026-01-02T00:00:00Z' }, { key: 'nb', publishedAt: '2026-02-02T00:00:00Z' }], follow, followPeople, followLog, today: TODAY, exportedAt: 'X' });
  ok(j.kind === 'followverse-relations' && j.v === 1 && j.app === "Pirates' Editor for note", 'ファイルの種類・版');
  ok(j.articles.length === 2 && j.articles.find((a) => a.key === 'na').likeCount === 4 && j.articles.find((a) => a.key === 'na').anonymousLikeCount === 2, '記事（スキの数は名前つき＋匿名）');
  const p1 = j.people.find((x) => x.urlname === 'User1');
  ok(p1.id === 5001 && p1.name === '人1' && p1.likes.count === 2 && p1.follow.following && p1.follow.follower, '人（数字の id・名前・数・つながり）');
  ok(j.events.filter((e) => e.t === 'like').length === 3 && j.events.filter((e) => e.t === 'comment').length === 2 && j.events.some((e) => e.t === 'followed' && e.who === 'onlyfollower' && e.via === 'pen-follow'), 'できごと（スキ・コメント・フォローの増減）');
  ok(j.events.every((e, i, a) => !i || String(a[i - 1].at) <= String(e.at)), 'できごとは古い順');
  const txt = JSON.stringify(j);
  ok(!/コメントの本文|自己紹介|profile|"body"/.test(txt), 'コメントの本文・自己紹介・記事の本文は入れない');
  const j30 = C.exportJson({ me: { urlname: 'me' }, relArticles, relPeople, items: [], today: TODAY, from: addDays(TODAY, -29), to: TODAY });
  ok(j30.events.length === 3 && j30.range.from === addDays(TODAY, -29) && !j30.people.some((x) => x.urlname === 'user2'), `期間（30日）で、できごと・人を絞る（${j30.events.length}件）`);
  // 1.2.0：me に表示名とアイコン（v は 1 のまま・項目を足すだけ）
  const ICON = 'https://assets.st-note.com/production/uploads/images/1/profile_me.png';
  const jm = C.exportJson({ me: { urlname: 'Me', id: 42, name: '自分の名前' }, myIcon: { urlname: 'me', img: ICON, at: 'x' }, relArticles, relPeople, items: [], today: TODAY });
  ok(jm.v === 1 && JSON.stringify(jm.me) === JSON.stringify({ id: 42, urlname: 'Me', name: '自分の名前', icon: ICON }), `me は { id, urlname, name, icon }（${JSON.stringify(jm.me)}）`);
  ok(!('icon' in C.meOf({ urlname: 'me', name: 'a' }, { urlname: 'other', img: ICON })), 'アイコンが別のアカウントのものなら入れない');
  ok(!('icon' in C.meOf({ urlname: 'me' }, { urlname: 'me', img: 'https://evil.example/a.png' })) && !('icon' in C.meOf({ urlname: 'me' }, { urlname: 'me', img: 'http://assets.st-note.com/a.png' })), 'アイコンが https://assets.st-note.com/ でなければ入れない');
  ok(JSON.stringify(C.meOf({ urlname: 'me' }, null)) === '{"urlname":"me"}' && !('name' in C.meOf({ urlname: 'me', name: '  ' }, null)), '名前・アイコンが無ければ項目ごと省く');

  // 2026/12/26：follows（フォロー・フォロワーの全員。スキ・コメントが0回の人も。v は 1 のまま）
  console.log('■ Followverse に渡すファイル：フォロー・フォロワーの全員（follows）');
  const fw = { urlname: 'me', date: addDays(TODAY, -1), baseline: addDays(TODAY, -100), followers: ['5001', '7000', '7100'], followings: ['5001', '7200', '9999'], complete: { followers: true, followings: true } };
  const fwp = {
    5001: { id: '5001', urlname: 'User1', nickname: '人1', img: 'https://assets.st-note.com/production/uploads/images/5001.png', firstSeen: addDays(TODAY, -100) },
    7000: { id: '7000', urlname: 'onlyfollower', nickname: 'フォロワーだけ', img: 'https://evil.example/7000.png', firstSeen: addDays(TODAY, -5) },
    7100: { id: '7100', urlname: 'blockedfan', nickname: 'ブロックした人', img: '', firstSeen: addDays(TODAY, -50) },
    7200: { id: '7200', urlname: 'iFollow', nickname: '', firstSeen: addDays(TODAY, -20) },
    8000: { id: '8000', urlname: 'gone', nickname: '前にフォロワー', firstSeen: addDays(TODAY, -90) }, // 今の一覧にいない人は入れない
    // 9999：一覧にいるが情報が無い人は入れない
  };
  const bc = { blockedfan: { urlname: 'blockedfan', nickname: 'ブロックした人', blocked: true, checkedAt: `${TODAY}T00:00:00Z` } };
  const fx = (extra = {}) => C.exportJson({ me: { urlname: 'me' }, relArticles, relPeople, items: [], follow: fw, followPeople: fwp, followLog: [], today: TODAY, blockCheck: bc, ...extra });
  const jf = fx({ blocked: 'hide' }), fp = (j, u) => j.follows.people.find((x) => x.urlname === u);
  ok(jf.v === 1 && jf.follows && jf.follows.date === addDays(TODAY, -1) && jf.follows.complete === true, `follows の日付（一覧を記録した日）・最後まで読めた（${jf.follows && jf.follows.date}）`);
  ok(JSON.stringify(fp(jf, 'User1')) === JSON.stringify({ id: 5001, urlname: 'User1', name: '人1', icon: fwp[5001].img, following: true, follower: true }), `相互の人は { id, urlname, name, icon, following, follower }（${JSON.stringify(fp(jf, 'User1'))}）`);
  ok(fp(jf, 'onlyfollower') && fp(jf, 'onlyfollower').follower && !fp(jf, 'onlyfollower').following && !jf.people.some((x) => x.urlname === 'onlyfollower'), 'スキ・コメントが0回のフォロワーも follows に入る（people には入らない）');
  ok(!('icon' in fp(jf, 'onlyfollower')) && !('icon' in fp(jf, 'iFollow')), 'アイコンは https://assets.st-note.com/ だけ。無い・ほかのアドレスは項目ごと省く');
  ok(fp(jf, 'iFollow').following && !fp(jf, 'iFollow').follower && fp(jf, 'iFollow').name === 'iFollow', '自分がフォローしているだけの人（名前が無ければ note ID）');
  ok(jf.follows.people.length === 3 && !fp(jf, 'gone') && !fp(jf, 'blockedfan'), `前のフォロワー・情報の無い人・ブロックした人（出さない）は入れない（${jf.follows.people.map((x) => x.urlname).join('・')}）`);
  const jfl = fx({ blocked: 'likes' }), jfa = fx({ blocked: 'all' });
  ok(fp(jfl, 'blockedfan') && fp(jfl, 'blockedfan').blocked === true && fp(jfa, 'blockedfan').blocked === true && !('blocked' in fp(jfa, 'User1')), 'ブロックした人：「スキだけ」「数える」では入れて blocked: true（people・できごとと同じ）');
  ok(fx({ follow: { ...fw, complete: { followers: true, followings: false } } }).follows.complete === false && fx({ follow: { ...fw, complete: undefined } }).follows.complete === false, 'どちらかが途中までなら complete: false');
  ok(!('follows' in fx({ follow: null })) && !('follows' in j30), 'つながりの記録が無ければ follows ごと省く');
  ok(!('follows' in fx({ follow: { ...fw, urlname: 'someone' } })) && 'follows' in fx({ me: { urlname: 'ME' } }), '別のアカウントの一覧なら省く（大文字・小文字は区別しない）');
  ok(!/firstSeen|followerCount|withdrawal|hasNote/.test(JSON.stringify(jf.follows)), 'フォロワー数などの記録は入れない');
}

/* ==================== Followverse へ渡す（計算） ==================== */
function handoffUnit() {
  console.log('■ Followverse へ渡す：相手と合言葉（relation-handoff.js）');
  ok(H.allowedOrigin('https://followverse.jeanjeanjean.workers.dev') && !H.allowedOrigin('http://localhost:8787') && !H.allowedOrigin('http://localhost'), '相手：Followverse のアドレスだけ（1.2.0 から localhost は外した）');
  ok(!H.allowedOrigin('https://followverse.jeanjeanjean.workers.dev.evil.example') && !H.allowedOrigin('http://followverse.jeanjeanjean.workers.dev') && !H.allowedOrigin('https://note.com') && !H.allowedOrigin('http://localhost.evil.example') && !H.allowedOrigin('') && !H.allowedOrigin(undefined), 'ほかのアドレスは断る（似た名前・http・note.com・空）');
  const t = H.makeToken();
  ok(/^[0-9a-f]{32}$/.test(t) && t !== H.makeToken(), '合言葉は毎回ちがう32文字');
  ok(H.openUrl('abc', t) === `https://followverse.jeanjeanjean.workers.dev/#pen-handoff=abc.${t}`, 'Followverse を開くアドレス');
  const pend = { token: t, at: 1000, data: {} };
  const o = 'https://followverse.jeanjeanjean.workers.dev';
  ok(H.check(pend, { origin: o, token: t, now: 1000 + H.TTL_MS }).ok, '2分以内・合言葉が合えば渡す');
  ok(H.check(pend, { origin: o, token: t, now: 1001 + H.TTL_MS }).error === 'expired', '2分を過ぎたら渡さない');
  ok(H.check(pend, { origin: o, token: 'x' + t.slice(1), now: 1000 }).error === 'token' && H.check(pend, { origin: o, token: undefined, now: 1000 }).error === 'token', '合言葉が違えば渡さない');
  ok(H.check(null, { origin: o, token: t }).error === 'none', '用意が無ければ渡さない');
  ok(H.check(pend, { origin: 'https://evil.example', token: t, now: 1000 }).error === 'origin', 'ほかのアドレスからは、合言葉が合っても渡さない');
}

/* ==================== 入れたばかり（毎日の記録がまだ無い） ==================== */
async function freshTests() {
  console.log('■ 入れたばかりで「記録する」を押す');
  const model = makeModel({ first: addDays(TODAY, -60), articles: 3 });
  const { ctx, url } = await openExt();
  await installFakeNote(ctx, model, { myLikes: [{ key: 'nx', urlname: 'someone', cc: 0 }] });
  await ctx.route(/\/api\/v3\/notes\/[^/]+\/(likes|note_comments)/, (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(/likes/.test(r.request().url()) ? { data: { likes: [{ id: 1, created_at: at(1), user: likeUser(1) }], extra_fields: { anonymous_like_count: 0 } }, is_last_page: true } : { data: [], next_page: null }) }));
  const page = await ctx.newPage();
  await page.goto(url); await page.waitForTimeout(800);
  await page.evaluate(() => NDB.kvSet('settings', { autoCollect: true, introDone: true, finalizePrev: false, checkComments: false, recordMyComments: false, saveBodies: false, perkCheck: false }));
  await page.goto(`${url}#follow`); await page.reload(); await page.waitForTimeout(1200);
  await page.evaluate(() => chrome.runtime.sendMessage({ type: 'LINKS_RUN', payload: { opts: { received: true, likes: true, range: 'recent' } } }));
  // 拡張機能が開いたタブには、にせのページの差し替えが間に合わないので、note のページを開き直す
  const note = await ctx.newPage(); await note.goto('https://note.com/');
  let v = null;
  for (let i = 0; i < 90; i++) { v = await page.evaluate(async () => ({ q: await NDB.kvGet('relQueue', null), o: await NDB.kvGet('outQueue', null), a: Object.keys(await NDB.kvGet('relArticles', {})).length, l: await NDB.kvGet('outLikes', null) })); if (!v.q && !v.o && v.l) break; await sleep(500); }
  ok(v.a === 3 && v.l && v.l.urlname === 'fake' && !v.q && !v.o, `毎日の記録 → もらった分 → 自分からの分が、1回で済む（${v.a}本）`);
  await ctx.close();
}

/* ==================== 記事の見出し画像（毎日の記録の一覧から） ==================== */
async function thumbTests() {
  console.log('■ 記事の見出し画像');
  const model = makeModel({ first: addDays(TODAY, -60), articles: 4 });
  const T = (n) => `https://assets.st-note.com/production/uploads/images/${n}/t.png`;
  model.arts[0].thumb = `${T(1)}?width=400&fit=bounds&quality=85`; model.arts[1].thumb = T(2); model.arts[2].thumb = 'javascript:alert(1)';
  const { ctx, url } = await openExt();
  const opt = {};
  const fake = await installFakeNote(ctx, model, opt);
  const page = await ctx.newPage();
  await page.goto(url); await page.waitForTimeout(800);
  await page.evaluate(() => NDB.kvSet('settings', { autoCollect: true, introDone: true, finalizePrev: false, checkComments: false, recordMyComments: false, saveBodies: false, perkCheck: false }));
  const note = await ctx.newPage(); await note.goto('https://note.com/');
  const arts = async () => Object.fromEntries((await page.evaluate(() => NDB.getAll('articles'))).map((a) => [a.key, a]));
  let a = {}; for (let i = 0; i < 40; i++) { a = await arts(); if (Object.keys(a).length === 4) break; await sleep(500); }
  const [k0, k1, k2, k3] = model.arts.map((x) => x.key);
  ok(a[k0] && a[k0].eyecatch === T(1) && a[k1].eyecatch === T(2), '本文を記録していない記事も、一覧から画像のURLを記録（大きさの指定は外す）');
  ok(a[k2].eyecatch === '' && a[k3].eyecatch === '', '画像の無い記事・https でないものは空');
  const snap = await page.evaluate(async () => (await NDB.getAll('snapshots')).at(-1));
  ok(!JSON.stringify(snap).includes('st-note'), '毎日の記録には入れない（記事の情報に1つだけ）');
  await ctx.route(/assets\.st-note\.com/, (r) => r.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="5"/>' }));
  await page.goto(`${url}#articles`); await page.reload(); await page.waitForTimeout(2000);
  const src = await page.$$eval('.athumb', (x) => x.map((e) => (e.querySelector('img') || {}).src || ''));
  ok(src.length === 4 && src.filter(Boolean).sort().join() === [T(1), T(2)].join(), `記事の一覧のカードに画像が出る（${src.filter(Boolean).length} / ${src.length}枚）`);
  // 前の版で今日の記録が済んでいて、画像がまだ無いとき：設定の「今すぐ記録する」で入る
  await page.evaluate(async () => { for (const x of await NDB.getAll('articles')) { delete x.eyecatch; await NDB.put('articles', x); } });
  ok(!Object.values(await arts()).some((x) => 'eyecatch' in x), '（用意：画像の無い前の版の記録）');
  await page.goto(`${url}#settings`); await page.reload(); await page.waitForTimeout(1200);
  await page.evaluate(() => document.querySelector('#runStatus').closest('p').querySelector('[data-action="run-now"]').click());
  for (let i = 0; i < 80; i++) { a = await arts(); if (a[k0].eyecatch) break; await sleep(500); }
  ok(a[k0].eyecatch === T(1) && a[k1].eyecatch === T(2), '今日の記録が済んでいても、「今すぐ記録する」で画像が入る');
  // note がこの項目をやめても、毎日の記録は続く
  opt.noThumb = true;
  await page.evaluate(async () => { for (const s of await NDB.getAll('snapshots')) await NDB.del('snapshots', s.date); await NDB.kvSet('oddSnap', null); });
  const g = fake.log.gql.length;
  await note.goto('https://note.com/again');
  let n = 0; for (let i = 0; i < 80; i++) { n = (await page.evaluate(() => NDB.getAll('snapshots'))).length; if (n) break; await sleep(500); }
  a = await arts();
  ok(n === 1 && fake.log.refused === 1 && fake.log.gql.length > g && a[k0].eyecatch === T(1), '画像の項目が断られたら、待たずに（1.2.0）画像なしで聞き直して記録する（前の画像は残る）');
  await ctx.close();
}

/* ==================== 拡張機能 ==================== */
async function extTests() {
  const model = makeModel({ first: addDays(TODAY, -60), articles: 8 });
  const { ctx, url } = await openExt();
  // 自分がスキした記事：user1 に101本（2ページになる）、outonly に1本、自分の記事に1本、退会した人に1本
  const myLikes = [...Array.from({ length: 101 }, (_, i) => ({ key: `nlike${i}`, urlname: 'User1', displayName: '人1', cc: i < 2 ? 3 : 0 })), { key: 'nonly', urlname: 'outonly', displayName: '自分からだけの人', url: 'https://assets.st-note.com/o.png', cc: 2 }, { key: 'nself', urlname: 'fake', cc: 5 }, { key: 'ngone', cc: 1 }];
  const fake = await installFakeNote(ctx, model, { myLikes });
  // にせのスキ・コメント（記事ごと）
  const keys = model.arts.map((a) => a.key);
  const likes = {}, roots = {}, replies = {};
  keys.forEach((k, i) => {
    likes[k] = Array.from({ length: 3 + i }, (_, n) => ({ id: 100 + n, created_at: at(n * 9 + i), user: likeUser(n) }));
    roots[k] = [];
  });
  likes[keys[0]].push({ id: 999, created_at: at(0), user: likeUser(0, { urlname: 'fake', nickname: '自分', is_me: true }) }); // 自分のスキは数えない
  likes[keys[1]][0].user = likeUser(0, { user_profile_image_url: 'javascript:alert(1)' });
  likes[keys[7]] = Array.from({ length: 30 }, (_, n) => ({ id: 300 + n, created_at: at(n), user: likeUser(20 + n) })); // 2ページになる
  roots[keys[0]] = [comment('c1', comUser(1), 3, { reply_count: 2, is_creator_replied: true }), comment('c2', comUser(5), 1, { is_blocked: true })];
  replies.c1 = [comment('r1', comUser(0, { urlname: 'fake' }), 2, { is_root: false }), comment('r2', comUser(2), 1, { is_root: false })];
  roots[keys[1]] = Array.from({ length: 12 }, (_, n) => comment(`d${n}`, comUser(10 + n), n)); // 親が2ページ
  const reqs = [];
  await ctx.route(/https:\/\/note\.com\/api\/v3\/notes\/.+/, (route) => {
    const u = new URL(route.request().url());
    const m = u.pathname.match(/^\/api\/v3\/notes\/([^/]+)\/(likes|note_comments)$/);
    if (!m) return route.fallback();
    const [, key, kind] = m, page = Number(u.searchParams.get('page') || 1), parent = u.searchParams.get('parent_key');
    reqs.push({ at: Date.now(), key, kind, page, parent });
    const json = (b) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(b) });
    if (kind === 'likes') {
      const all = likes[key] || [], per = 25, list = all.slice((page - 1) * per, page * per);
      return json({ data: { likes: list, extra_fields: { like_count: list.length, anonymous_like_count: key === keys[2] ? 4 : 0, is_liked_by_current_user: false } }, is_last_page: page * per >= all.length });
    }
    if (parent) { const all = replies[parent] || []; const list = all.slice((page - 1) * 10, page * 10); return json({ data: list, current_page: page, next_page: page * 10 < all.length ? page + 1 : null, total_count: all.length }); }
    const all = roots[key] || [], list = all.slice((page - 1) * 10, page * 10);
    return json({ data: list, current_page: page, next_page: page * 10 < all.length ? page + 1 : null, total_count: all.length });
  });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(url);
  const snap = rightSnap(model, TODAY);
  await page.evaluate(async ({ snap, arts }) => {
    await NDB.putMany('snapshots', [snap]);
    await NDB.putMany('articles', arts);
    await NDB.kvSet('me', { urlname: 'fake', nickname: 'にせのアカウント', updatedAt: Date.now() });
    await NDB.kvSet('recordAccount', { urlname: 'fake', nickname: 'にせのアカウント', from: 'first' });
    await NDB.kvSet('accountSeen', { urlname: 'fake', at: Date.now() });
    await NDB.kvSet('settings', { autoCollect: true, introDone: true, finalizePrev: false, checkComments: false, recordMyComments: false, saveBodies: false, perkCheck: false });
  }, { snap, arts: articlesOf(model).map((a) => ({ ...a, status: 'PUBLISHED' })) });

  console.log('■ はじめは読まない（ボタンを押したときだけ）');
  const note = await ctx.newPage();
  await note.goto('https://note.com/');
  await note.waitForTimeout(6000);
  ok(!reqs.length && !(await page.evaluate(() => NDB.kvGet('relArticles', null))), 'note を開いただけでは、スキ・コメントの一覧を読まない');
  ok((await page.evaluate(() => NDB.kvGet('settings', {}))).followRecord !== true, 'つながりの一覧の記録も、はじめは OFF');

  console.log('■ 今すぐ記録する（最近の50本）');
  const waitDone = async () => { for (let i = 0; i < 120; i++) { const [q, p] = await page.evaluate(() => Promise.all([NDB.kvGet('relQueue', null), NDB.kvGet('relProgress', null)])); if (!q && p && p.finished) return p; await sleep(1000); } return null; };
  const r1 = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'RUN_RELATION', payload: { range: 'recent' } }));
  ok(r1.ok && r1.count === 8, `読む予定 ${r1.count}本`);
  const p1 = await waitDone();
  ok(p1 && p1.total === 8 && !p1.failed, `読み終えた（${p1 && p1.total}本）`);
  let arts = await page.evaluate(() => NDB.kvGet('relArticles', {}));
  let people = await page.evaluate(() => NDB.kvGet('relPeople', {}));
  ok(Object.keys(arts).length === 8 && Object.values(arts).every((a) => a.complete), '8本とも最後まで読めた');
  ok(arts[keys[0]].likers.length === 3 && !arts[keys[0]].likers.some((x) => x.id === 'fake'), '自分のスキは数えない');
  ok(arts[keys[7]].likers.length === 30, `スキの一覧を is_last_page まで読む（2ページ・${arts[keys[7]].likers.length}人）`);
  ok(reqs.filter((r) => r.key === keys[7] && r.kind === 'likes').map((r) => r.page).join() === '1,2', 'スキの一覧のページ（1,2）');
  ok(arts[keys[2]].anon === 4, '匿名のスキの数');
  ok(arts[keys[0]].commenters.map((x) => x.id).sort().join() === 'user1,user2,user5', `コメント：返信も読む・自分は数えない（${arts[keys[0]].commenters.map((x) => x.id)}）`);
  ok(arts[keys[0]].commenters.find((x) => x.id === 'user5').b === 1 && people.user5.blocked === true, 'ブロックした人のコメントは印をつけて持つ');
  ok(arts[keys[1]].commenters.length === 12, '親コメントを next_page まで読む（12件）');
  ok(arts[keys[0]].like === snap.rows.find((r) => r[0] === keys[0])[3], '読んだときの毎日の記録のスキの数を持つ（次に読み直すかを決めるため）');
  ok(people.user0 && people.user0.img === '' || people.user0.img.startsWith('https://assets.st-note.com/'), 'アイコンは https://assets.st-note.com/ だけ');
  ok(people.user1.nid === 5001 && !JSON.stringify(people).includes('自己紹介') && !JSON.stringify(arts).includes('コメントの本文'), '数字の id は持つ・自己紹介とコメントの本文は記録しない');
  const gaps = reqs.slice(1).map((r, i) => r.at - reqs[i].at);
  ok(gaps.every((g) => g >= 1090), `問い合わせは1.1秒以上あける（いちばん短い ${Math.min(...gaps)}ms）`);
  const logs = await page.evaluate(() => NDB.kvGet('logs', []));
  ok(!logs.some((l) => l.level === 'error'), '動作ログにエラーなし');

  console.log('■ 2回目（増分）');
  let n0 = reqs.length;
  const r2 = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'RUN_RELATION', payload: { range: 'recent' } }));
  await sleep(3000);
  ok(r2.ok && r2.count === 0 && reqs.length === n0, '数が変わっていなければ、何も読まない');
  // 記事3：スキが1人取り消され、毎日の記録のスキの数も変わった
  likes[keys[3]] = likes[keys[3]].slice(1);
  const snap2 = { ...snap, rows: snap.rows.map((r) => (r[0] === keys[3] ? [r[0], r[1], r[2], r[3] - 1, r[4], r[5]] : r)) };
  await page.evaluate((s) => NDB.putMany('snapshots', [s]), snap2);
  const r3 = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'RUN_RELATION', payload: { range: 'recent' } }));
  await waitDone();
  arts = await page.evaluate(() => NDB.kvGet('relArticles', {}));
  ok(r3.count === 1 && new Set(reqs.slice(n0).map((r) => r.key)).size === 1 && reqs.slice(n0).every((r) => r.key === keys[3]), 'スキの数が変わった記事だけ読み直す');
  ok(arts[keys[3]].likers.length === likes[keys[3]].length && !arts[keys[3]].likers.some((x) => x.id === 'user0'), '読み直すと、その記事の一覧を置き換える（取り消しも反映）');

  console.log('■ やめる・続きから');
  await page.evaluate(() => NDB.kvSet('relArticles', {}));
  n0 = reqs.length;
  await page.evaluate(() => chrome.runtime.sendMessage({ type: 'RUN_RELATION', payload: { range: 'all' } }));
  for (let i = 0; i < 60; i++) { const q = await page.evaluate(() => NDB.kvGet('relQueue', null)); if (process.env.DEBUG) console.log(i, q && q.items.length, reqs.length - n0); if (q && q.total - q.items.length >= 2) break; await sleep(500); }
  await page.evaluate(() => chrome.runtime.sendMessage({ type: 'REL_STOP' }));
  await sleep(6000);
  const nStop = reqs.length;
  await sleep(4000);
  let q = await page.evaluate(() => NDB.kvGet('relQueue', null));
  ok(q && q.paused && q.items.length > 0 && q.items.length < 8 && reqs.length === nStop, `やめると止まる（残り ${q && q.items.length}本）`);
  const done1 = Object.keys(await page.evaluate(() => NDB.kvGet('relArticles', {}))).length;
  ok(done1 === 8 - q.items.length, `読み終えた記事は記録してある（${done1}本）`);
  // 画面に「続きから」
  await page.goto(`${url}#follow`); await page.reload(); await page.waitForTimeout(1500);
  ok(await page.$eval('#linksResume', (b) => !b.hidden) && await page.$eval('#linksStop', (b) => b.hidden), '画面に「続きから」が出る');
  await page.click('#linksResume');
  const p3 = await waitDone();
  arts = await page.evaluate(() => NDB.kvGet('relArticles', {}));
  ok(p3 && Object.keys(arts).length === 8, '続きから読んで、8本そろう');
  const readKeys = reqs.slice(n0).filter((r) => r.kind === 'likes' && r.page === 1).map((r) => r.key);
  ok(readKeys.length <= 9, `読んだ記事を最初から読み直さない（スキの一覧の1ページ目 ${readKeys.length}回）`);

  console.log('■ 別のアカウントでログイン中');
  await page.evaluate(() => NDB.kvSet('relArticles', {}));
  fake.setAccount('someoneelse');
  n0 = reqs.length;
  await page.evaluate(async () => { await NDB.kvSet('accountSeen', null); await chrome.runtime.sendMessage({ type: 'RUN_RELATION', payload: { range: 'recent' } }); });
  await sleep(8000);
  ok(reqs.length === n0, '別のアカウントでログイン中は読まない');
  fake.setAccount('fake');
  await page.evaluate(async () => { await NDB.kvSet('accountSeen', { urlname: 'fake', at: Date.now() }); await chrome.runtime.sendMessage({ type: 'RUN_RELATION', payload: { resume: true } }); });
  await waitDone();
  ok(Object.keys(await page.evaluate(() => NDB.kvGet('relArticles', {}))).length === 8, '正しいアカウントに戻ると、続きから読む');

  console.log('■ 画面');
  // つながりの記録（相互の人を1人）
  await page.evaluate(async () => {
    await NDB.kvSet('follow', { v: 1, urlname: 'fake', date: jstTodayStr(), at: new Date().toISOString(), followers: ['5001', '5002'], followings: ['5001'], totals: { followers: 2, followings: 1 }, complete: { followers: true, followings: true }, baseline: jstTodayStr() });
    await NDB.kvSet('followPeople', { 5001: { id: '5001', urlname: 'user1', nickname: '人1', firstSeen: jstTodayStr() }, 5002: { id: '5002', urlname: 'user2', nickname: '人2', firstSeen: jstTodayStr() } });
  });
  await page.goto(`${url}#follow`); await page.reload(); await page.waitForTimeout(1500);
  const nRows = await page.$$eval('#relBody tr', (t) => t.length);
  const allPeople = await page.evaluate(() => NDB.kvGet('relPeople', {}));
  const nPeople = Object.values(allPeople).filter((p) => !p.blocked).length; // 初めは、ブロックした人を表とファイルに出さない
  ok(nRows > 0 && nRows === Math.min(20, nPeople) && nPeople === Object.keys(allPeople).length - 1, `表の行（${nRows}人。ブロックした1人は出さない）`);
  const first = await page.$eval('#relBody tr', (t) => t.textContent.replace(/\s+/g, ' '));
  ok(/人0|人1|人2/.test(first), `スキの多い順（いちばん上：${first.slice(0, 40)}）`);
  ok(await page.$eval('#relBody', (b) => /相互/.test(b.textContent) && /フォロワー/.test(b.textContent)), '「つながり」の列（相互・フォロワー）');
  await page.selectOption('#relKind', 'mutual');
  ok((await page.$$eval('#relBody tr', (t) => t.map((x) => x.textContent))).every((x) => /人1/.test(x)), 'つながりで絞る（相互）');
  await page.selectOption('#relKind', 'all');
  await page.fill('#relSearch', 'user12');
  ok((await page.$$eval('#relBody tr', (t) => t.length)) === 1, '名前・IDで探す');
  await page.fill('#relSearch', '');
  await page.selectOption('#relSort', 'comment');
  ok(/人1|人2/.test(await page.$eval('#relBody tr', (t) => t.textContent)), 'コメントの多い順');
  ok(!(await page.$$eval('#relBody img', (els) => els.some((i) => !/^https:\/\/assets\.st-note\.com\//.test(i.getAttribute('src'))))), '画像は https://assets.st-note.com/ だけ');
  console.log('■ よく来てくれる人・できごと・一覧（画面）');
  {
    ok(!(await page.$('#followNowCard')), '「いま分かること」は無くなった');
    ok((await page.$$eval('#relTable thead th', (t) => t.map((x) => x.textContent))).join() === '名前,つながり,もらった,自分から,スキ,コメント,最後に来た日,スキ,コメント', '表の列（もらった・自分から）');
    ok(await page.$eval('#relCard h2', (h) => h.textContent) === 'スキ・コメントのやりとり', '題は「スキ・コメントのやりとり」');
    await page.selectOption('#relSort', 'last');
    const lastDays = await page.$$eval('#relBody tr', (t) => t.map((x) => x.children[4].textContent));
    ok(lastDays.every((d) => /^\d{4}\/\d+\/\d+$/.test(d)) && lastDays[0] === TODAY.split('-').map(Number).join('/'), `最近来た順（いちばん上 ${lastDays[0]}）`);
    await page.selectOption('#relSort', 'comment');
    await page.selectOption('#followSort', 'come');
    const come = await page.$$eval('#followList .fl-item', (t) => t.map((x) => x.textContent));
    ok(/スキ \d+・コメント \d+・最後に来た日 \d{4}\/\d+\/\d+/.test(come[0]), '一覧にスキ・コメントの回数と最後に来た日');
    await page.selectOption('#followMapSpan', '0');
    const nodes = await page.$$eval('#followMap [data-fnode]', (g) => g.map((x) => [x.dataset.fnode, x.getAttribute('href')]));
    ok(nodes.length === Math.min(40, nPeople) && nodes.every((n) => /^https:\/\/note\.com\/[A-Za-z0-9_]+$/.test(n[1])) && !nodes.some((n) => n[0] === 'user5'), `よく来てくれる人の図（${nodes.length}人・押すとnoteのページ・ブロックした人は出さない）`);
    ok((await page.$$eval('#followMap image', (g) => g.map((x) => x.getAttribute('href')))).every((h) => /^https:\/\/assets\.st-note\.com\//.test(h)), '図のアイコンも https://assets.st-note.com/ だけ');
    const meImg = await page.$eval('#followMe', (x) => x.getAttribute('href')).catch(() => '');
    ok(/profile_me\.png$/.test(meImg), '真ん中に自分のアイコン');
    ok(await page.evaluate(() => !!(document.querySelector('#followDaily').compareDocumentPosition(document.querySelector('#followLogKind')) & 4) && !!(document.querySelector('#followLogKind').compareDocumentPosition(document.querySelector('#followLogTable')) & 4)), 'できごと：グラフ → 選ぶボタン → 表の順');
    await page.hover('#followMap [data-fnode]');
    ok(await page.$eval('#tooltip', (t) => !t.hidden && /スキ \d+・コメント \d+/.test(t.textContent)), '指すと名前と回数');
    const evN = () => page.$$eval('#followLog tr[data-ev]', (t) => t.length);
    await page.selectOption('#followLogSpan', '0');
    ok((await evN()) === 20 && await page.isVisible('#followLogMore'), 'できごとは20件と「もっと見る」');
    await page.click('#followLogMore');
    ok((await evN()) === Math.min(70, nPeople), `「もっと見る」で続き（${await evN()}件。記録を始める前の「はじめて来た」）`);
    const month = await page.$eval('#followLogMonths option:last-child', (o) => o.value);
    await page.selectOption('#followLogSpan', month);
    ok((await evN()) > 0 && (await page.$$eval('#followLog tr', (t, m) => t.every((x) => x.dataset.ev && x.children[1].textContent.startsWith(m)), month.replace(/-0?/, '/'))) && !(await page.$('#followLog .fl-month')), `月を選ぶ（${month}）`);
    await page.selectOption('#followLogSpan', '0');
    await page.fill('#followLogSearch', 'user12');
    ok((await evN()) === 1, 'できごとを名前・IDで探す');
    await page.fill('#followLogSearch', '');
    await page.selectOption('#followLogSpan', '28');
    const cards = ['linksCard', 'followHeadCard', 'followMapCard', 'followLogCard', 'followListCard', 'relCard', 'relBlockedCard', 'relExportCard'];
    ok(await page.evaluate((c) => c.every((x) => document.querySelector(`#${x} .fold-btn`)), cards), '8つの項目すべてに「たたむ」');
    await page.click('[data-fold="followMapCard"]');
    await page.waitForTimeout(400);
    ok(!(await page.isVisible('#followMapWrap')) && !(await page.isVisible('#relBlockedTable')), 'たたむと隠れる（ブロックした人は、はじめからたたんである）');
    await page.reload(); await page.waitForTimeout(1500);
    ok(!(await page.isVisible('#followMapWrap')), '開き直しても、たたんだまま');
    await page.click('[data-fold="followMapCard"]');
    await page.waitForTimeout(400);
    ok(await page.isVisible('#followMapWrap'), 'ひらく');
  }
  console.log('■ 自分がスキ・コメントした人（画面・にせの note）');
  {
    roots.nlike0 = [comment('m1', comUser(0, { urlname: 'fake' }), 5, { reply_count: 2 }), comment('m2', comUser(3), 4)];
    replies.m1 = [comment('m3', comUser(1), 4, { is_root: false }), comment('m4', comUser(0, { urlname: 'fake' }), 3, { is_root: false })];
    roots.nonly = [comment('m5', comUser(0, { urlname: 'fake' }), 2)];
    await page.evaluate(() => NDB.put('myComments', { id: 'nknown#mk', noteKey: 'nknown', author: 'user2', commentKey: 'mk', createdAt: '2026-01-01T00:00:00Z', activity: [] }));
    roots.nknown = [comment('mk', comUser(0, { urlname: 'fake' }), 9)];
    await page.evaluate(async () => { await NDB.kvSet('settings', { ...(await NDB.kvGet('settings', {})), recordMyComments: true }); });
    await page.reload(); await page.waitForTimeout(1500);
    ok(await page.$eval('#relBody tr', (t) => t.children[5].textContent + t.children[6].textContent) === '––', '記録する前は「–」');
    const waitOut = async (cond) => { for (let i = 0; i < 80; i++) { const [q, pr] = await page.evaluate(() => Promise.all([NDB.kvGet('outQueue', null), NDB.kvGet('outProgress', null)])); if (cond(q, pr)) return { q, pr }; await sleep(300); } return {}; };
    ok((await page.$$('#tab-follow [data-action$="-run"]')).length === 2, '記録するボタンは「記録する」の1つだけ（ほかは「ブロックした人を調べる」）');
    const setPick = async (w) => { for (const k of ['comments', 'likes', 'received', 'follow']) { const b = await page.$(`#linksPick-${k}`); if (!(await b.isDisabled()) && (await b.isChecked()) !== !!w[k]) { await b.click(); await page.waitForTimeout(200); } } };
    await setPick({});
    ok(await page.isDisabled('#linksRun') && /選んでください/.test(await page.$eval('#linksEst', (x) => x.textContent)), '何も選んでいなければ押せない');
    await setPick({ likes: true });
    ok(/はじめて読む分（自分からのスキ）/.test(await page.$eval('#linksEst', (x) => x.textContent)), '時間の目安（はじめて読むものは、そう出す）');
    const g0 = fake.log.gql.length, r0 = reqs.length;
    await page.click('#linksRun');
    const f1 = await waitOut((q, pr) => !q && pr && pr.finished);
    ok(f1.pr && f1.pr.likes === 102 && reqs.length === r0, `「スキだけ」：スキの一覧だけ読む（${f1.pr && f1.pr.likes}本。自分の記事・退会した人は入れない）`);
    ok(fake.log.gql.slice(g0).filter((x) => x.vars.first === 100 && !x.vars.unit).length >= 2, '100件ずつ、最後のページまで');
    await page.waitForTimeout(2600);
    await setPick({ likes: true, comments: true });
    ok(await page.isDisabled('#linksPick-likes') && await page.isChecked('#linksPick-likes'), 'コメントを探すときは、スキも必ず読む');
    ok(/目安 1分以内/.test(await page.$eval('#linksEst', (x) => x.textContent)), '2回目からは時間の目安が出る');
    await page.click('#linksRun');
    await waitOut((q) => q && q.stage === 'comments' && q.items.length < q.total);
    await page.click('#linksStop'); await sleep(2500);
    const q1 = await page.evaluate(() => NDB.kvGet('outQueue', null)), nStop = reqs.length; await sleep(2000);
    ok(q1 && q1.paused && q1.items.length > 0 && reqs.length === nStop && await page.isVisible('#linksResume'), `やめると止まる（${q1 && q1.total - q1.items.length} / ${q1 && q1.total}本）`);
    await page.click('#linksResume');
    const f2 = await waitOut((q, pr) => !q && pr && pr.finished);
    const mineReq = reqs.slice(r0);
    ok(f2.pr && f2.pr.total === 4 && ['nlike0', 'nlike1', 'nonly', 'nknown'].every((k) => mineReq.some((r) => r.key === k)) && !mineReq.some((r) => r.key === 'nlike5' || r.key === 'nself'), '続きから：コメントのある記事だけを探す');
    ok(mineReq.every((r) => r.kind === 'note_comments'), 'ほかの人の記事のスキの一覧は読まない');
    const og = mineReq.slice(1).map((r, i) => r.at - mineReq[i].at);
    ok(og.every((x) => x >= 1090), `問い合わせは1.1秒以上あける（いちばん短い ${Math.min(...og)}ms）`);
    const oc = await page.evaluate(() => NDB.kvGet('outComments', {}));
    ok(oc.nlike0.list.map((x) => x.k).join() === 'm1,m4' && !JSON.stringify(oc).includes('本文'), '自分のコメントと、その続きの自分の返信だけ。本文は記録しない');
    const mc = await page.evaluate(() => NDB.getAll('myComments'));
    const m1 = mc.find((x) => x.id === 'nlike0#m1'), mk = mc.filter((x) => x.commentKey === 'mk');
    ok(m1 && m1.noteTitle === 'スキした記事 nlike0' && m1.noteUrl === 'https://note.com/User1/n/nlike0' && m1.excerpt === 'コメントの本文（記録しない）' && m1.account === 'fake' && !mc.some((x) => x.commentKey === 'm4'), '見つけたコメントを、コメントのタブの記録にも入れる（題名・URL・はじめの部分）');
    ok(mk.length === 1 && mk[0].id === 'nknown#mk', '同じコメントは1件にまとまる');
    ok(Object.values(oc).filter((x) => x.list.length).every((x) => x.m === 1), 'コメントのタブに入れた印');
    await page.waitForTimeout(2600);
    const cell = async (id) => { await page.fill('#relSearch', id); const c = await page.$$eval('#relBody tr', (t, u) => { const r = t.find((x) => x.querySelector('.rel-name .meta').textContent.toLowerCase() === `@${u}`); return r ? [...r.children].map((x) => x.textContent.trim()) : null; }, id); await page.fill('#relSearch', ''); return c; };
    const u1 = await cell('user1'), oo = await cell('outonly'), u2 = await cell('user2');
    ok(u1 && u1[5] === '101' && u1[6] === '2' && Number(u1[2]) > 0, `もらった数と自分からの数が1行に並ぶ（${u1}）`);
    ok(oo && oo[2] === '0' && oo[4] === '–' && oo[5] === '1' && oo[6] === '1' && /自分からだけの人/.test(oo[0]), `自分からだけの人も出る（${oo}）`);
    ok(u2 && u2[5] === '0' && u2[6] === '1', 'スキしていない記事のコメントも、Pen が知っている分は数える');
    await page.selectOption('#relSort', 'outLike');
    ok(/user1$/i.test(await page.$eval('#relBody .rel-name .meta', (x) => x.textContent)), '並べ替え：自分からのスキの多い順');
    await page.selectOption('#relSort', 'owe');
    ok(!/user1$/i.test(await page.$eval('#relBody .rel-name .meta', (x) => x.textContent)), '並べ替え：もらったほうが多い順');
    await page.selectOption('#relSort', 'like');
    const r1 = reqs.length;
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'RUN_OUT', payload: { mode: 'both' } }));
    const f3 = await waitOut((q, pr) => !q && pr && pr.finished);
    ok(f3.pr && f3.pr.total === 0 && reqs.length === r1, '2回目：コメントの数が同じ記事は読み直さない');
    // まとめて記録（フォロー → もらった分 → 自分からの分）
    const keep = await page.evaluate(async () => { const o = {}; for (const k of ['follow', 'followPeople', 'followLog', 'followDaily', 'relArticles']) o[k] = await NDB.kvGet(k, null); return o; });
    let slow = 0; const freq = [];
    await ctx.route(/\/api\/v2\/creators\/fake\/(followers|followings)/, async (route) => {
      const u = new URL(route.request().url()), n = Number(u.searchParams.get('page') || 1), last = !slow || n >= slow;
      freq.push({ at: Date.now(), n });
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data: { follows: [{ id: 5000 + n, urlname: `user${n}`, nickname: `人${n}`, followerCount: 1, followingCount: 1 }], isLastPage: last, totalCount: slow || 1 } }) });
    });
    await page.evaluate(async (k) => { const a = await NDB.kvGet('relArticles', {}); delete a[k]; await NDB.kvSet('relArticles', a); }, keys[3]);
    await page.reload(); await page.waitForTimeout(1500);
    await setPick({ follow: true, received: true, likes: true });
    const tabs0 = ctx.pages().length, r2 = reqs.length, g2 = fake.log.gql.length;
    await page.click('#linksRun');
    const f4 = await waitOut((q, pr) => !q && pr && pr.finished && pr.at > Date.now() - 60e3 && fake.log.gql.length > g2);
    await page.waitForTimeout(3000);
    const ls = await page.$$eval('.links-pick li > .meta', (x) => x.map((e) => e.textContent));
    ok(f4.pr && ls.slice(0, 3).every((x) => /✓ 終わりました/.test(x)) && !/✓/.test(ls[3]), `1回押すだけで、選んだ3つを記録（${ls}）`);
    ok(freq.length === 2 && reqs[r2].key === keys[3] && freq[1].at < reqs[r2].at && reqs[r2].at < fake.log.gql.at(-1).at, '順番：フォロー → もらった分（変わった記事だけ）→ 自分からの分');
    ok(ctx.pages().length <= tabs0 + 1, 'noteのページを開くのは1つまで');
    await (await page.$('#linksCard')).screenshot({ path: join(OUT, 'links-card.png') });
    const un = await page.evaluate((k) => NDB.get('unreplied', k), keys[3]);
    ok(un === undefined || un === null || Array.isArray(un.pending), 'コメントの確認がオフなら、未返信は変えない');
    // もらった分を読むと、コメントのタブの未返信も新しくなる（問い合わせは増えない）
    await page.evaluate(async (k) => { await NDB.kvSet('settings', { ...(await NDB.kvGet('settings', {})), checkComments: true, noticeEveryMin: 60 }); await NDB.kvSet('lastNoticeScanAt', Date.now()); await NDB.kvSet('lastCommentCheckAt', Date.now()); await NDB.kvSet('lastQuickNoticeAt', Date.now()); const a = await NDB.kvGet('relArticles', {}); delete a[k]; await NDB.kvSet('relArticles', a); }, keys[0]);
    for (const x of await page.evaluate(() => NDB.getAll('unreplied'))) await page.evaluate((k) => NDB.del('unreplied', k), x.noteKey);
    const r6 = reqs.length;
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'RUN_RELATION', payload: { range: 'all' } }));
    await waitDone(); await sleep(1500);
    const u0 = await page.evaluate((k) => NDB.get('unreplied', k), keys[0]), th = Object.values(await page.evaluate(() => NDB.kvGet('threadReplies', {})));
    const paths = reqs.slice(r6).filter((r) => r.key === keys[0]);
    ok(u0 && u0.title && u0.pending.length === 0 && th.some((t) => t.rootKey === 'c1' && t.needs && t.lastBy === 'user2'), '「もらった分」を読むと、未返信と「返信への返信」も新しくなる');
    ok(paths.length === new Set(paths.map((r) => `${r.kind}|${r.page}|${r.parent || ''}`)).size, `同じものを2回問い合わせない（${paths.length}回）`);
    // 未返信の確かめと、もらった分の記録が同じ回に重なるとき
    await page.evaluate(async (k) => { await NDB.kvSet('lastCommentCheckAt', 0); const a = await NDB.kvGet('relArticles', {}); delete a[k]; await NDB.kvSet('relArticles', a); await NDB.del('unreplied', k); await NDB.kvSet('threadReplies', {}); }, keys[0]);
    const r7 = reqs.length;
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'RUN_RELATION', payload: { range: 'all' } }));
    await waitDone(); await sleep(1500);
    const both = reqs.slice(r7).filter((r) => r.key === keys[0]), cm = both.filter((r) => r.kind === 'note_comments').map((r) => `${r.page}|${r.parent || ''}`);
    ok(both.some((r) => r.kind === 'likes') && cm.length === 2 && new Set(cm).size === 2, `未返信の確かめで読んだコメントを、もらった分でも使う（コメントの問い合わせ ${cm.length}回）`);
    await page.evaluate(async () => { await NDB.kvSet('settings', { ...(await NDB.kvGet('settings', {})), checkComments: false }); });
    // フォローを読んでいる途中でやめる → 途中の一覧は記録しない → 続きから
    slow = 12; freq.length = 0;
    const fAt = await page.evaluate(async () => (await NDB.kvGet('follow', null)).at);
    await page.click('#linksRun');
    for (let i = 0; i < 40 && freq.length < 3; i++) await sleep(300);
    await page.waitForTimeout(2200);
    await (await page.$('#linksCard')).screenshot({ path: join(OUT, 'links-running.png') });
    await page.click('#linksStop'); await sleep(2500);
    const fn = freq.length; await sleep(3000);
    ok(freq.length === fn && fn < 12 && (await page.evaluate(async () => (await NDB.kvGet('follow', null)).at)) === fAt && await page.isVisible('#linksResume'), `フォローの途中でもやめられる・途中の一覧は記録しない（${fn}ページ）`);
    slow = 0;
    await page.click('#linksResume');
    for (let i = 0; i < 60; i++) { if (await page.evaluate(async (a) => (await NDB.kvGet('follow', null)).at !== a && !(await NDB.kvGet('outQueue', null)), fAt)) break; await sleep(300); }
    ok(await page.evaluate(async (a) => (await NDB.kvGet('follow', null)).at !== a, fAt), '「続きから」で残りを記録');
    await page.waitForTimeout(2500);
    ok(!(await page.isVisible('#linksResume')) && !(await page.isVisible('#linksStop')) && !(await page.isDisabled('#linksRun')), '終わったらボタンが元に戻る');
    await page.evaluate(async (o) => { for (const [k, v] of Object.entries(o)) await NDB.kvSet(k, v); }, keep);
    // コメントのタブ
    await page.evaluate(() => NDB.putMany('myComments', Array.from({ length: 30 }, (_, i) => ({ id: `nmany${i}#c`, noteKey: `nmany${i}`, noteTitle: `多い${i}`, noteUrl: `https://note.com/u/n/nmany${i}`, author: 'u', commentKey: `c${i}`, excerpt: 'x', createdAt: '2025-01-01T00:00:00Z' }))));
    await page.reload(); await page.waitForTimeout(1200);
    await page.click('.tabs button[data-tab="comments"]'); await page.waitForTimeout(400);
    const grp = () => page.$$eval('#myCommentsList .group', (g) => g.length);
    ok((await grp()) === 20 && /スキした記事 nlike0/.test(await page.$eval('#myCommentsList', (x) => x.textContent)), 'コメントのタブに、探して見つけた記事が出る・はじめは20件');
    await page.click('#myCommentsMore');
    ok((await grp()) === 33 && !(await page.isVisible('#myCommentsMore')), `「もっと見る」で続き（${await grp()}記事）`);
    await page.evaluate(async () => { for (let i = 0; i < 30; i++) await NDB.del('myComments', `nmany${i}#c`).catch(() => {}); });
    await page.goto(`${url}#follow`); await page.reload(); await page.waitForTimeout(1500);
    // もう探し終えた分（コメントのタブの印が無い）は、見つかった記事だけ読み直す
    await page.evaluate(async () => { const o = await NDB.kvGet('outComments', {}); for (const v of Object.values(o)) delete v.m; await NDB.kvSet('outComments', o); });
    const r5 = reqs.length;
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'RUN_OUT', payload: { mode: 'both' } }));
    const f5 = await waitOut((q, pr) => !q && pr && pr.finished);
    ok(f5.pr && f5.pr.total === 3 && !reqs.slice(r5).some((r) => r.key === 'nlike1'), `前に探し終えた分は、見つかった記事だけ読み直す（${f5.pr && f5.pr.total}本）`);
    const kvo = await page.evaluate(async () => { const { blob } = await PenBackup.blob({}); return JSON.parse(await blob.text()).kv || {}; });
    ok(kvo.outLikes && kvo.outPeople && kvo.outComments && !('outQueue' in kvo) && !('outForce' in kvo), 'バックアップに入る（読む予定は入れない）');
    await page.reload(); await page.waitForTimeout(1500);
    await (await page.$('#relCard')).screenshot({ path: join(OUT, 'out-table.png') });
    const dl = async () => { const [d] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="rel-download"]')]); return JSON.parse(readFileSync(await d.path(), 'utf8')); };
    const j0 = await dl();
    ok(!(await page.$eval('#relExportOut', (c) => c.checked)) && !('out' in j0) && !j0.people.some((p) => 'out' in p || p.urlname === 'outonly'), 'ファイル：はじめは自分からの分を入れない');
    await page.click('#relExportOut'); await page.waitForTimeout(400);
    await page.reload(); await page.waitForTimeout(1500);
    ok(await page.$eval('#relExportOut', (c) => c.checked), '印は開き直しても残る');
    const j1 = await dl(), p1 = (id) => j1.people.find((p) => p.urlname.toLowerCase() === id);
    ok(j1.v === 1 && j1.out && j1.out.likesComplete && p1('user1').out.likes === 101 && p1('user1').out.comments === 2 && p1('user1').likes.count > 0 && p1('outonly').out.likes === 1 && p1('outonly').likes.count === 0 && p1('user2').out.comments === 1 && !p1('user5'), 'ファイル：印をつけると、人ごとに自分からの数が入る');
    ok(JSON.stringify(j1.events) === JSON.stringify(j0.events) && !JSON.stringify(j1).includes('nlike'), 'できごとは変わらず、スキした記事のキーも入れない');
    await page.click('#relExportOut'); await page.waitForTimeout(400);
    // あとのテストのために、自分からの分を消す
    await page.evaluate(async () => { for (const k of ['outLikes', 'outPeople', 'outComments']) await NDB.kvSet(k, null); await NDB.del('myComments', 'nknown#mk').catch(() => {}); });
    await page.reload(); await page.waitForTimeout(1500);
  }

  console.log('■ ブロックした人（画面）');
  const names = async () => { while (await page.isVisible('#relMore')) await page.click('#relMore'); return names0(); };
  const names0 = async () => page.$$eval('#relBody tr', (t) => t.map((x) => x.querySelector('.rel-name .meta').textContent));
  await page.fill('#relSearch', '');
  await page.selectOption('#relKind', 'all');
  ok(await page.$eval('#relBlocked', (s) => s.value) === 'hide' && !(await names()).includes('@user5'), '初めは「出さない」：ブロックした人は表に出ない');
  ok(await page.$eval('#relBlockedCount', (s) => s.textContent) === '1人' && /user5/.test(await page.$eval('#relBlockedBody', (b) => b.textContent)), 'ブロックした人の一覧に出る');
  await page.selectOption('#relBlocked', 'all');
  await page.waitForTimeout(300);
  ok((await names()).includes('@user5') && /ブロック中/.test(await page.$eval('#relBody', (b) => b.textContent)), '「数える」：表に「ブロック中」の印つきで出る');
  ok((await page.evaluate(() => NDB.kvGet('settings', {}))).relBlocked === 'all', '選んだ扱いは設定に記録する');
  await page.reload(); await page.waitForTimeout(1500);
  ok(await page.$eval('#relBlocked', (s) => s.value) === 'all', '開き直しても選んだ扱いのまま');
  const [dlb] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="rel-download"]')]);
  const jb = JSON.parse(readFileSync(await dlb.path(), 'utf8'));
  ok(jb.blocked === 'all' && jb.people.find((x) => x.urlname === 'user5').blocked === true, 'ファイルにも同じ扱い（数える・印）');
  await page.selectOption('#relBlocked', 'likes');
  await page.waitForTimeout(300);
  const row5 = await page.$$eval('#relBody tr', (t) => t.map((x) => x.textContent.replace(/\s+/g, ' ')).find((x) => x.includes('@user5')));
  ok(row5 && /ブロック中/.test(row5), `「スキだけ」：スキで出る（${row5 && row5.slice(0, 60)}）`);
  await page.selectOption('#relBlocked', 'hide');
  await page.waitForTimeout(300);
  await page.click('[data-fold="relBlockedCard"]');
  await page.waitForTimeout(400);
  ok(await page.isVisible('#relBlockedBody'), 'ブロックした人を「ひらく」と一覧が出る');
  await page.screenshot({ path: join(OUT, 'relation-tab.png'), fullPage: true });

  console.log('■ ⬇ ダウンロード（Followverse に渡すファイル）');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="rel-download"]')]);
  ok(/^pen-relations-\d{4}-\d{2}-\d{2}\.json$/.test(dl.suggestedFilename()), `ファイルの名前 ${dl.suggestedFilename()}`);
  const j = JSON.parse(readFileSync(await dl.path(), 'utf8'));
  ok(j.kind === 'followverse-relations' && j.v === 1 && j.me.urlname === 'fake' && j.articles.length === 8 && j.range.complete, 'ファイルの中身（種類・自分・記事・最後まで読めた）');
  ok(j.me.id === 1001, `自分の数字の番号（me.id ${j.me.id}）`);
  ok(j.me.name === 'にせのアカウント' && j.me.icon === 'https://assets.st-note.com/production/uploads/images/1/profile_me.png', `自分の名前とアイコン（1.2.0。${j.me.name}・${j.me.icon}）`);
  ok(j.people.length === nPeople && j.people.every((p) => /^[A-Za-z0-9_]+$/.test(p.urlname) && (!p.icon || p.icon.startsWith('https://assets.st-note.com/'))), '人（note ID・アイコンの形）');
  ok(j.blocked === 'hide' && j.events.filter((e) => e.t === 'like').length === Object.values(arts).reduce((a, x) => a + x.likers.filter((l) => l.id !== 'user5').length, 0) && !j.events.some((e) => e.who === 'user5'), 'できごと（スキ）の数（ブロックした人の分は入れない）');
  ok(j.events.every((e) => !e.key || /^n[0-9a-z]+$/.test(e.key)) && !/コメントの本文|自己紹介|"profile"/.test(JSON.stringify(j)), '本文・自己紹介は入れない');
  // 2026/12/26：follows（フォロー・フォロワーの全員）
  const fk = await page.evaluate(async () => ({ follow: await NDB.kvGet('follow', null), fp: await NDB.kvGet('followPeople', {}) }));
  const fIds = [...new Set([...(fk.follow.followings || []), ...(fk.follow.followers || [])])].filter((id) => fk.fp[id] && fk.fp[id].urlname && fk.fp[id].urlname.toLowerCase() !== 'user5');
  ok(j.follows && j.follows.date === fk.follow.date && j.follows.complete === true && j.follows.people.length === fIds.length && j.follows.people.every((p) => /^[A-Za-z0-9_]+$/.test(p.urlname) && typeof p.following === 'boolean' && typeof p.follower === 'boolean' && (!p.icon || p.icon.startsWith('https://assets.st-note.com/'))), `フォロー・フォロワーの全員（follows ${j.follows && j.follows.people.length}人・${j.follows && j.follows.date}）`);
  await page.selectOption('#relSpan', '30');
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="rel-download"]')]);
  const j2 = JSON.parse(readFileSync(await dl2.path(), 'utf8'));
  ok(j2.events.length < j.events.length && j2.events.every((e) => String(e.at).slice(0, 10) >= addDays(TODAY, -29)), `期間（30日）で絞る（${j2.events.length} / ${j.events.length}件）`);

  console.log('■ Followverse で開く（ワンクリックで渡す）');
  const FV = 'https://followverse.jeanjeanjean.workers.dev/';
  // にせの Followverse：# の後ろの拡張機能の番号と合言葉で、Pen に頼む
  const fvHtml = `<!doctype html><meta charset="utf-8"><title>にせの Followverse</title><script>
    window.ask = (ext, token) => new Promise((res) => { try { chrome.runtime.sendMessage(ext, { type: 'PEN_RELATIONS_GET', token }, (r) => res(r || { ok: false, error: String(chrome.runtime.lastError && chrome.runtime.lastError.message) })); } catch (e) { res({ ok: false, error: 'throw:' + e.message }); } });
    const m = location.hash.match(/^#pen-handoff=([a-p]{32})\.([0-9a-f]{32})$/);
    window.handoff = m ? { ext: m[1], token: m[2] } : null;
    window.first = m ? window.ask(m[1], m[2]) : Promise.resolve(null);
  </script>`;
  await ctx.route(/^https:\/\/(followverse\.jeanjeanjean\.workers\.dev|evil\.example)\/.*/, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: fvHtml }));
  await page.selectOption('#relSpan', '0');
  await page.selectOption('#relBlocked', 'hide');
  const [fv] = await Promise.all([ctx.waitForEvent('page'), page.click('[data-action="rel-handoff"]')]);
  await fv.waitForLoadState().catch(() => {});
  // 拡張機能が開いたタブには、にせのページの差し替えが間に合わないことがあるので、同じアドレスを開き直す
  const [extId, pend] = await page.evaluate(async () => [chrome.runtime.id, await NDB.kvGet('fvHandoff', null)]);
  const fvUrl = H.openUrl(extId, pend.token);
  ok(pend && /^[0-9a-f]{32}$/.test(pend.token) && (fv.url() === fvUrl || fv.url().startsWith('chrome-error://')), `Followverse のページが開く（${fv.url().slice(0, 50)}…）`);
  await fv.goto(fvUrl);
  const got = await fv.evaluate(() => window.first);
  ok(got && got.ok && got.data && got.data.kind === 'followverse-relations' && got.data.me.urlname === 'fake' && got.data.me.name === 'にせのアカウント' && /^https:\/\/assets\.st-note\.com\//.test(got.data.me.icon || '') && got.data.people.length === nPeople && got.data.blocked === 'hide', `中身を受け取れる（${got && got.ok ? got.data.people.length + '人' : JSON.stringify(got)}）`);
  ok(JSON.stringify(got.data.events) === JSON.stringify(j.events.filter(() => true)) || got.data.events.length === j.events.length, '⬇ ダウンロードと同じ中身（期間すべて・出さない）');
  ok(JSON.stringify(got.data.follows) === JSON.stringify(j.follows), 'Followverse で開くときも follows が同じ');
  const again = await fv.evaluate(() => window.ask(window.handoff.ext, window.handoff.token));
  ok(again && !again.ok && again.error === 'none', `同じ合言葉で2回目は渡さない（${again && again.error}）`);
  ok(!(await page.evaluate(() => NDB.kvGet('fvHandoff', null))), '渡したら Pen の中の用意を消す');
  // 合言葉が違う
  const o2 = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'FV_OFFER', payload: { data: { kind: 'followverse-relations', people: [] } } }));
  const bad = await fv.evaluate((ext) => window.ask(ext, '0'.repeat(32)), o2.url.match(/pen-handoff=([a-p]{32})/)[1]);
  ok(bad && !bad.ok && bad.error === 'token', '合言葉が違えば渡さない');
  // 期限切れ
  await page.evaluate(async () => { const h = await NDB.kvGet('fvHandoff', null); await NDB.kvSet('fvHandoff', { ...h, at: Date.now() - 3 * 60e3 }); });
  const tok = o2.url.split('.').pop();
  const late = await fv.evaluate(([ext, t]) => window.ask(ext, t), [o2.url.match(/pen-handoff=([a-p]{32})/)[1], tok]);
  ok(late && !late.ok && late.error === 'expired' && !(await page.evaluate(() => NDB.kvGet('fvHandoff', null))), '2分を過ぎたら渡さず、用意を消す');
  // ほかのサイトからは話しかけられない
  const o3 = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'FV_OFFER', payload: { data: { kind: 'followverse-relations', people: [] } } }));
  const evil = await ctx.newPage();
  await evil.goto('https://evil.example/' + o3.url.slice(o3.url.indexOf('#')));
  const ev = await evil.evaluate(() => window.first);
  ok(!ev || !ev.ok, `ほかのサイトからは受け取れない（${ev && ev.error}）`);
  ok(await page.evaluate(() => NDB.kvGet('fvHandoff', null).then((h) => !!h)), 'ほかのサイトから頼まれても、用意は残る（本物の Followverse は受け取れる）');
  await evil.close(); await fv.close();
  const logs2 = await page.evaluate(() => NDB.kvGet('logs', []));
  ok(logs2.some((l) => /Followverse（https:\/\/followverse\.jeanjeanjean\.workers\.dev）に/.test(l.message || l.msg || '')), '渡したことを動作ログに書く');
  ok(!(await (async () => { const { blob } = await page.evaluate(async () => ({ blob: Object.keys(JSON.parse(await (await PenBackup.blob({})).blob.text()).kv || {}) })); return blob.includes('fvHandoff'); })()), '渡す用意はバックアップに入れない');

  console.log('■ ブロックした人を調べる（画面・にせの note）');
  {
    // にせのプロフィール：user7・olduser はブロック中、user5（コメントで印あり）は解除した、user8 は退会（404）
    const blockedNow = new Set(['user7', 'olduser']);
    let shapeBroken = false;
    const preq = [];
    await ctx.route(/^https:\/\/note\.com\/api\/v2\/creators\/[^/?]+(\?.*)?$/, (route) => {
      const id = decodeURIComponent(new URL(route.request().url()).pathname.split('/').pop());
      preq.push({ at: Date.now(), id });
      if (id === 'user8') return route.fulfill({ status: 404, contentType: 'application/json', body: '{"error":{"code":"not_found"}}' });
      const data = shapeBroken ? { urlname: id } : { id: 1, urlname: id, nickname: id, profile: '自己紹介は記録しない', isBlocked: blockedNow.has(id), blocksYou: false };
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ data }) });
    });
    // 今のフォロワー：user1・user2（相互は user1）。前のフォロワー：olduser・user3
    await page.evaluate(async () => {
      await NDB.kvSet('follow', { v: 1, urlname: 'fake', date: jstTodayStr(), at: new Date().toISOString(), followers: ['5001', '5002'], followings: ['5001'], totals: { followers: 2, followings: 1 }, complete: { followers: true, followings: true }, baseline: jstTodayStr() });
      await NDB.kvSet('followPeople', { 5001: { id: '5001', urlname: 'user1', nickname: '人1' }, 5002: { id: '5002', urlname: 'user2', nickname: '人2' }, 7001: { id: '7001', urlname: 'olduser', nickname: '昔の人' }, 5003: { id: '5003', urlname: 'user3', nickname: '人3' } });
    });
    const relPpl = await page.evaluate(() => NDB.kvGet('relPeople', {}));
    const expect = new Set([...Object.keys(relPpl), 'olduser']); expect.delete('user1'); expect.delete('user2'); expect.delete('fake');
    await page.goto(`${url}#follow`); await page.reload(); await page.waitForTimeout(1500);
    ok(await page.$eval('#relBlockedCount', (s) => s.textContent) === '1人', '調べる前：コメントで見つけた1人（user5）');
    if (!(await page.isVisible('#blockRun'))) await page.click('[data-fold="relBlockedCard"]');
    await page.evaluate(() => NDB.put('unreplied', { noteKey: 'nblk', title: 'x', url: 'https://note.com/fake/n/nblk', checkedCommentCount: 1, checkedAt: 1, pending: [{ commentKey: 'p1', by: 'x', byUrlname: 'User7', createdAt: '' }, { commentKey: 'p2', by: 'y', byUrlname: 'user3', createdAt: '' }] }));
    await page.click('#blockRun');
    await page.waitForSelector('.ask');
    const askText = await page.$eval('.ask', (d) => d.textContent);
    ok(askText.includes(`${expect.size}人を調べます`) && /約\d+分/.test(askText), `押す前に人数と時間の目安を出す（${askText.match(/\d+人を調べます。約\d+分/)}）`);
    ok(!preq.length, '確かめるまでは読まない');
    await page.click('.ask .btn.primary');
    const waitBlock = async (cond) => { for (let i = 0; i < 150; i++) { const [q, pr] = await page.evaluate(() => Promise.all([NDB.kvGet('blockQueue', null), NDB.kvGet('blockProgress', null)])); if (cond(q, pr)) return { q, pr }; await sleep(500); } return {}; };
    await waitBlock((q) => q && q.total - q.items.length >= 3);
    await page.click('#blockStop');
    await sleep(4000);
    const nStop = preq.length;
    await sleep(3000);
    let bq = await page.evaluate(() => NDB.kvGet('blockQueue', null));
    ok(bq && bq.paused && bq.items.length > 0 && preq.length === nStop, `やめると止まる（${bq && bq.total - bq.items.length} / ${bq && bq.total}人）`);
    ok(await page.$eval('#blockResume', (b) => !b.hidden), '画面に「続きから」');
    await page.click('#blockResume');
    const fin = await waitBlock((q, pr) => !q && pr && pr.finished);
    ok(fin.pr && fin.pr.total === expect.size && fin.pr.found === 2 && fin.pr.missing === 1, `調べ終えた（${fin.pr && fin.pr.total}人・ブロック中 ${fin.pr && fin.pr.found}人・読めなかった ${fin.pr && fin.pr.missing}人）`);
    const asked = preq.map((r) => r.id);
    ok(asked.length === expect.size && new Set(asked).size === asked.length && asked.every((x) => expect.has(x.toLowerCase())), `調べた人：前のフォロワーとスキ・コメントの人を1回ずつ（${asked.length}人）`);
    ok(!asked.includes('user1') && !asked.includes('user2') && !asked.includes('fake'), '今のフォロー・フォロワーと自分は調べない');
    const pg = preq.slice(1).map((r, i) => r.at - preq[i].at);
    ok(pg.every((g) => g >= 1090), `問い合わせは1.1秒以上あける（いちばん短い ${Math.min(...pg)}ms）`);
    const bc = await page.evaluate(() => NDB.kvGet('blockCheck', {}));
    ok(bc.user7.blocked === true && bc.olduser.blocked === true && bc.user5.blocked === false && bc.user8 && bc.user8.missing === true && Object.keys(bc).length === expect.size, '記録（ブロック中・していない・読めなかった）');
    ok((await page.evaluate(() => NDB.get('unreplied', 'nblk'))).pending.map((c) => c.commentKey).join() === 'p2', 'ブロックした人だと分かったら、その人のコメントを未返信から外す');
    await page.evaluate(() => NDB.del('unreplied', 'nblk'));
    ok(!JSON.stringify(bc).includes('自己紹介') && !JSON.stringify(bc).includes('blocksYou'), '自己紹介・ほかの項目は記録しない');
    await page.waitForTimeout(2500);
    const blText = await page.$eval('#relBlockedBody', (b) => b.textContent);
    ok(await page.$eval('#relBlockedCount', (s) => s.textContent) === '2人' && /user7/.test(blText) && /olduser/.test(blText) && /昔の人/.test(blText), `一覧に調べて分かった人（${await page.$eval('#relBlockedCount', (s) => s.textContent)}）`);
    ok(!/user5/.test(blText), '調べて「していない」と分かった人（コメントの印が古い user5）は外れる');
    ok(/調べた/.test(blText), '分かり方「調べた」');
    ok(!(await names()).includes('@user7') && (await names()).includes('@user5'), '表での扱い（出さない）が調べて分かった人にも効く・外れた人は表に戻る');
    const [dlk] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="rel-download"]')]);
    const jk = JSON.parse(readFileSync(await dlk.path(), 'utf8'));
    ok(!jk.events.some((e) => e.who === 'user7') && jk.events.some((e) => e.who === 'user5'), 'ファイルでの扱いも同じ');
    ok(/ブロック中 2人/.test(await page.$eval('#blockMeta', (m) => m.textContent)), '終わったら結果を出す');
    await (await page.$('#relBlockedCard')).screenshot({ path: join(OUT, 'block-check.png') });

    console.log('■ ブロックした人を調べる（2回目・30日・全員・アカウント・形の違い）');
    let plan = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'BLOCK_PLAN', payload: {} }));
    ok(plan.ok && plan.count === 0, '2回目：30日たっていなければ調べない');
    ok((await page.evaluate(() => chrome.runtime.sendMessage({ type: 'BLOCK_PLAN', payload: { all: true } }))).count === expect.size, '「全員を調べ直す」なら全員');
    await page.evaluate(async () => { const b = await NDB.kvGet('blockCheck', {}); b.user7 = { ...b.user7, checkedAt: new Date(Date.now() - 31 * 864e5).toISOString() }; await NDB.kvSet('blockCheck', b); });
    plan = await page.evaluate(() => chrome.runtime.sendMessage({ type: 'BLOCK_PLAN', payload: {} }));
    ok(plan.count === 1, '30日たった人だけ調べ直す');
    // 解除してから調べ直すと外れる
    blockedNow.delete('user7');
    let n0 = preq.length;
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'RUN_BLOCK', payload: {} }));
    await waitBlock((q, pr) => !q && pr && pr.finished);
    ok(preq.length === n0 + 1 && preq[n0].id === 'user7' && (await page.evaluate(() => NDB.kvGet('blockCheck', {}))).user7.blocked === false, '解除してから調べ直すと「していない」になる');
    await page.reload(); await page.waitForTimeout(1500);
    ok(await page.$eval('#relBlockedCount', (s) => s.textContent) === '1人', '一覧から外れる');
    // 別のアカウントでログイン中は読まない
    fake.setAccount('someoneelse');
    n0 = preq.length;
    await page.evaluate(async () => { await NDB.kvSet('accountSeen', null); await chrome.runtime.sendMessage({ type: 'RUN_BLOCK', payload: { all: true } }); });
    await sleep(7000);
    ok(preq.length === n0, '別のアカウントでログイン中は読まない');
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'BLOCK_STOP' }));
    fake.setAccount('fake');
    await page.evaluate(() => NDB.kvSet('accountSeen', { urlname: 'fake', at: Date.now() }));
    // 答えの形が違ったら、それ以上は問い合わせずに止める
    shapeBroken = true;
    n0 = preq.length;
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'RUN_BLOCK', payload: { all: true } }));
    const st = await waitBlock((q, pr) => q && q.paused);
    await sleep(3000);
    ok(st.q && preq.length === n0 + 1 && /形が想定と違いました/.test(st.pr && st.pr.reason || ''), `形が違ったら1人目で止める（${st.pr && st.pr.reason}）`);
    ok((await page.evaluate(() => NDB.kvGet('logs', []))).some((l) => /ブロックした人を調べるのをやめました/.test(l.message || l.msg || '')), '動作ログに理由を書く');
    await page.reload(); await page.waitForTimeout(1500);
    ok(/形が想定と違いました/.test(await page.$eval('#blockMeta', (m) => m.textContent)), '画面に止めた理由を出す');
    await page.evaluate(() => chrome.runtime.sendMessage({ type: 'BLOCK_STOP' }));
    shapeBroken = false;
    // バックアップ
    const kvb = await page.evaluate(async () => { const { blob } = await PenBackup.blob({}); return JSON.parse(await blob.text()).kv || {}; });
    ok(kvb.blockCheck && kvb.blockCheck.user7 && !('blockQueue' in kvb) && !('blockProgress' in kvb) && !('blockForce' in kvb), 'バックアップ：調べた結果は入れる・調べる予定と進み具合は入れない');
    const mg = await page.evaluate(() => PenBackup.mergeKv('newerKeys', { a: { blocked: true, checkedAt: '2026-12-01' }, b: { blocked: false, checkedAt: '2026-12-10' } }, { a: { blocked: false, checkedAt: '2026-12-05' }, b: { blocked: true, checkedAt: '2026-12-02' }, c: { blocked: true, checkedAt: '2026-11-01' } }));
    ok(mg.a.blocked === false && mg.b.blocked === false && mg.c.blocked === true, '復元：人ごとに新しく調べたほうを使う');
    await page.evaluate(() => NDB.kvSet('blockCheck', {}));
  }

  console.log('■ バックアップ・スマホの幅・暗い画面');
  const kvKeys = await page.evaluate(async () => { const { blob } = await PenBackup.blob({}); return Object.keys(JSON.parse(await blob.text()).kv || {}); });
  ok(kvKeys.includes('relArticles') && kvKeys.includes('relPeople'), 'バックアップに入る');
  ok(!kvKeys.includes('relQueue') && !kvKeys.includes('relProgress'), '読む予定・進み具合はバックアップに入れない');
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.setViewportSize({ width: 390, height: 860 });
  await page.reload(); await page.waitForTimeout(1500);
  await page.screenshot({ path: join(OUT, 'relation-tab-mobile-dark.png'), fullPage: true });
  ok(errs.length === 0, `画面にエラーなし ${errs.join(' / ')}`);
  await ctx.close();
}

/* ==================== ファイル ==================== */
function fileTests() {
  console.log('■ 版・権限・Web版');
  const man = JSON.parse(read('manifest.json'));
  ok(/^1\.[1-9]\d*\.\d+$/.test(man.version), `版の番号 ${man.version}`);
  ok(JSON.stringify(man.permissions) === '["unlimitedStorage"]' && JSON.stringify(man.host_permissions) === '["https://note.com/*"]', '権限は増えていない');
  ok(man.content_scripts[0].js.includes('src/relation-collect.js'), 'content script に relation-collect.js');
  ok(JSON.stringify(man.externally_connectable) === JSON.stringify({ matches: ['https://followverse.jeanjeanjean.workers.dev/*'] }), '話しかけられるのは Followverse だけ（1.2.0 から localhost は外した）');
  ok(man.externally_connectable.matches.every((m) => H.allowedOrigin(new URL(m.replace('/*', '')).origin)), 'manifest と relation-handoff.js の相手が同じ');
  execSync('node tools/build-web.mjs', { cwd: ROOT, stdio: 'ignore' });
  const idx = readFileSync(join(ROOT, 'docs', 'index.html'), 'utf8');
  ok(!/<script src="[^"]*(relation|follow|links)-/.test(idx), 'Web版の画面に、つながり・関係性の script を入れない');
  ok(!readdirSync(join(ROOT, 'docs', 'app')).some((f) => /relation|follow|links-/.test(f)), 'Web版のファイルに入れない');
  ok(!/relation|likes\?/.test(readdirSync(join(ROOT, 'docs')).filter((f) => /^collector-.*\.js$/.test(f)).map((f) => readFileSync(join(ROOT, 'docs', f), 'utf8')).join('')), 'ブックマークレットにも入れない');
}

if (want('unit')) { unitTests(); handoffUnit(); }
if (want('file')) fileTests();
if (want('fresh')) await freshTests();
if (want('thumb')) await thumbTests();
if (want('ext')) await extTests();
summary();
