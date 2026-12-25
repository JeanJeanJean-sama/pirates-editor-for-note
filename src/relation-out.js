/* ============================================================
 * relation-out.js — 自分がスキ・コメントした人の集計（1.1.0。計算だけ。画面にも IndexedDB にも依存しない）
 *
 * 記録（kv。項目を足すだけ）
 *   outLikes    : 自分がスキした記事 { v, urlname, at, complete, items:{ [記事key]: { who（note ID の小文字）, cc（コメントの数）, t（題名）, u（URL） } } }
 *                 読むたびに全部を置き換える（スキの取り消しも反映）。note は「いつスキしたか」を出していないので日付は無い
 *   outPeople   : その記事を書いた人 { [note ID の小文字]: { urlname, nickname, img } }
 *   outComments : 自分のコメントを探した結果 { [記事key]: { who, cc（読んだときのコメントの数）, list:[{ k（コメントのキー）, at }], checkedAt, missing?, m?（コメントのタブにも記録した） } }
 *                 ここには本文を記録しない（はじめの部分は、コメントのタブの myComments に入れる。myRecords）。コメントの一覧をまとめて見る窓口は note に無いので、
 *                 「スキした記事」と「Pen が前から知っている、自分がコメントした記事（myComments）」だけを探す
 *   outQueue    : 読む予定 { urlname, mode, stage:'likes'|'comments', total, items:[{ key, who, cc }], failed, paused }・outProgress・outForce（バックアップに入れない）
 * ============================================================ */
'use strict';

const PenRelationOut = (() => {
  const RECHECK_DAYS = 30;  // コメントの数が分からない記事を、探し直すまでの日数
  const SEC = 1.3;          // 1本を探すのにかかる秒数の目安
  const KEY_OK = /^n[0-9a-z]+$/i, ID_OK = /^[A-Za-z0-9_]{1,64}$/;
  const URL_OK = /^https:\/\/[^\s"'<>]+$/;
  const ICON_OK = /^https:\/\/assets\.st-note\.com\//;
  const pid = (u) => String(u || '').toLowerCase();

  /** スキした記事の一覧（relation-collect.js の readMyLikes）→ 記録の形。自分の記事へのスキは入れない */
  function likesRecord({ urlname, got, at }) {
    const me = pid(urlname), items = {}, people = {};
    for (const n of got.items || []) {
      if (!n || !KEY_OK.test(String(n.key)) || !ID_OK.test(String(n.urlname))) continue;
      const who = pid(n.urlname);
      if (who === me) continue;
      items[n.key] = { who, cc: Number(n.cc) || 0, t: String(n.title || '').slice(0, 200), u: URL_OK.test(String(n.url)) ? String(n.url) : '' };
      people[who] = { urlname: String(n.urlname), nickname: String(n.nickname || n.urlname).slice(0, 100), img: ICON_OK.test(String(n.img)) ? String(n.img) : '', lastSeen: at };
    }
    return { likes: { v: 1, urlname, at, complete: !!got.complete, items }, people };
  }

  /**
   * 自分のコメントを探す記事
   *  ・スキした記事のうち、コメントが1件以上あり、まだ探していないか、前に探したときとコメントの数が違うもの
   *  ・share（コメントのタブにも出す）のとき：前に見つけたのに、まだコメントのタブに記録していないもの（1回だけ読み直す）
   *  ・myComments にあって、スキしていない記事（コメントの数が分からないので、30日たったら探し直す）
   */
  function commentPlan({ likes, comments, myComments, me, now, share = false }) {
    const out = [], done = comments || {}, items = (likes && likes.items) || {}, seen = new Set();
    const unshared = (key) => share && !!done[key] && (done[key].list || []).length > 0 && !done[key].m;
    for (const [key, a] of Object.entries(items)) {
      seen.add(key);
      if (a.cc > 0 && (!(done[key] && done[key].cc === a.cc) || unshared(key))) out.push({ key, who: a.who, cc: a.cc });
    }
    for (const c of myComments || []) {
      const key = c && c.noteKey;
      if (!key || seen.has(key) || !KEY_OK.test(key) || !ID_OK.test(String(c.author)) || pid(c.author) === pid(me)) continue;
      seen.add(key);
      const t = done[key] && Date.parse(done[key].checkedAt);
      if (!t || (now || Date.now()) - t >= RECHECK_DAYS * 864e5 || unshared(key)) out.push({ key, who: pid(c.author), cc: null });
    }
    return out;
  }
  const commentEntry = (item, got, at, shared = false) => ({ who: item.who, cc: item.cc, list: (got.list || []).map((x) => ({ k: String(x.k), at: String(x.at || '') })), checkedAt: at, ...(got.missing ? { missing: true } : {}), ...(shared ? { m: 1 } : {}) });
  /** 見つけた自分のコメント → コメントのタブの記録（myComments。content.js の recordMyCommentsOnPage と同じ形）。like：スキの記録のその記事（無ければ題名は空） */
  function myRecords({ key, who, like, author, got, now }) {
    const name = author || who;
    const url = (like && like.u) || `https://note.com/${name}/n/${key}`;
    return (got.list || []).filter((x) => x.info).map((x) => ({
      id: `${key}#${x.k}`, noteKey: key, noteTitle: (like && like.t) || '', noteUrl: url, author: name, commentKey: String(x.k),
      excerpt: String(x.info.excerpt || '').slice(0, 120), createdAt: String(x.at || ''), likeCount: x.info.likeCount || 0, replyCount: x.info.replyCount || 0, creatorReplied: !!x.info.creatorReplied,
      source: 'search', firstSeenAt: now, lastActivityAt: String(x.at || ''),
    }));
  }
  const minutes = (n) => Math.max(1, Math.round((n * SEC) / 60));

  /** 人ごとの数。戻り値：Map 人 → { likes（スキした記事の数）, comments（見つかったコメントの数） } */
  function totals({ likes, comments, myComments, me }) {
    const m = new Map(), self = pid(me);
    const row = (who) => { if (!m.has(who)) m.set(who, { likes: 0, comments: 0 }); return m.get(who); };
    for (const a of Object.values((likes && likes.items) || {})) if (a.who !== self) row(a.who).likes++;
    const byWho = new Map(); // 人 → コメントのキー（探した結果と myComments の両方にあるものは1回だけ）
    const add = (who, k) => { if (!who || who === self || !k) return; if (!byWho.has(who)) byWho.set(who, new Set()); byWho.get(who).add(k); };
    for (const c of Object.values(comments || {})) for (const x of c.list || []) add(c.who, x.k);
    for (const c of myComments || []) if (c && c.commentKey && ID_OK.test(String(c.author))) add(pid(c.author), c.commentKey);
    for (const [who, s] of byWho) row(who).comments = s.size;
    return m;
  }

  /**
   * 表の行（relation-calc.js の withRel）に、自分からの数（out）を足す。自分からだけの人も行にする
   * o：{ rows, likes, comments, myComments, outPeople, followPeople, fm（followMap）, hidden（出さない人の Set）, me }
   */
  function addOut(o) {
    const t = totals(o);
    const zero = () => ({ count: 0, articles: 0, first: '', last: '', d30: 0 });
    const relOf = (id) => { const f = o.fm && o.fm.get(id); return !f ? 'none' : f.follower && f.following ? 'mutual' : f.follower ? 'follower' : 'following'; };
    const rows = o.rows.map((r) => ({ ...r, out: t.get(r.id) || { likes: 0, comments: 0 } }));
    const have = new Set(rows.map((r) => r.id));
    let names = null; // フォロー・フォロワーの名前（要るときだけ作る）
    for (const [id, out] of t) {
      if (have.has(id) || (o.hidden && o.hidden.has(id))) continue;
      if (!names) names = new Map(Object.values(o.followPeople || {}).filter((p) => p && p.urlname).map((p) => [pid(p.urlname), p]));
      rows.push({ id, p: (o.outPeople || {})[id] || names.get(id) || { urlname: id, nickname: id, img: '' }, likes: zero(), comments: zero(), rel: relOf(id), total: 0, first: '', last: '', out, outOnly: true });
    }
    return rows;
  }

  /**
   * Followverse に渡すファイル（relation-calc.js の exportJson）に、自分からの数を足す（「自分からのスキ・コメントも含める」を選んだとき）
   *  people[].out：{ likes, comments }。自分からだけの人も people に足す（もらった数は0）
   *  out：{ at（スキの一覧を読んだ日時）, likesComplete, comments（コメントを探したか。見つかった分だけ） }
   *  スキした日時は分からないので、events には入れない。期間で絞っても、自分からの数は全部の分
   * o：addOut と同じ（rows は要らない）
   */
  function addToExport(j, o) {
    if (!o.likes) return j;
    const t = totals(o), fm = o.fm || new Map();
    const num = (id) => { const x = t.get(id); return { likes: x ? x.likes : 0, comments: x ? x.comments : 0 }; };
    const people = j.people.map((p) => ({ ...p, out: num(pid(p.urlname)) }));
    const have = new Set(people.map((p) => pid(p.urlname)));
    for (const r of addOut({ ...o, rows: [] })) {
      if (have.has(r.id)) continue;
      const f = fm.get(r.id);
      const blocked = !!(o.blocked && o.blocked.has(r.id));
      people.push({
        ...(f && f.nid != null ? { id: f.nid } : {}), urlname: r.p.urlname, name: r.p.nickname || r.p.urlname, ...(ICON_OK.test(String(r.p.img)) ? { icon: r.p.img } : {}),
        likes: { count: 0, articles: 0, first: '', last: '', d30: 0 }, comments: { count: 0, articles: 0, last: '', d30: 0 },
        follow: f ? { following: f.following, follower: f.follower, since: f.since } : { following: false, follower: false, since: '' },
        ...(blocked ? { blocked: true } : {}), out: num(r.id),
      });
    }
    return { ...j, out: { at: o.likes.at, likesComplete: !!o.likes.complete, comments: Object.keys(o.comments || {}).length > 0 }, people };
  }

  return { RECHECK_DAYS, SEC, likesRecord, commentPlan, commentEntry, myRecords, minutes, totals, addOut, addToExport };
})();
if (typeof module !== 'undefined') module.exports = PenRelationOut;
