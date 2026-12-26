/* ============================================================
 * relation-calc.js — 関係性の記録（自分の記事にスキ・コメントをくれた人）の計算（1.1.0 の予定）
 * background.js（importScripts）と dashboard.html と node のテストから使う。note への通信はしない。
 *
 * kv に記録するもの（項目を足すだけ）
 *   relArticles : 記事ごと { [記事key]: { v, like, comment, anon, likers:[{ id, at }], commenters:[{ id, at, b }], complete, readAt } }
 *                 v：記録の形の版（2＝ブロックした人のコメントも b:1 をつけて持つ。1.1.0 の途中で足した）
 *                 like・comment は「読んだときの毎日の記録の数」（次に読み直すかを決めるため）。anon は匿名のスキの数
 *                 id は relPeople のキー（note ID を小文字にしたもの）。at はスキ・コメントの日時（note の書き方のまま）
 *   relPeople   : 人ごと { [id]: { urlname, nickname, img, nid, firstSeen, lastSeen, blocked, blockedSeen } }
 *                 blocked：最後に読んだコメントで「自分がブロックした人」（is_blocked）だったか。blockedSeen はそれを確かめた日
 *                 note にはブロックした人の一覧が無いので、自分の記事にコメントした人の分だけ分かる
 *                 nid は数字の id（スキの一覧には入っている。コメントの一覧には無い）。img は https://assets.st-note.com/ だけ
 *                 自己紹介・コメントの本文は記録しない
 *   blockCheck  : ブロックしたかを調べた結果（1.1.0。「ブロックした人を調べる」）
 *                 { [note ID の小文字]: { urlname, nickname, blocked, checkedAt } }。読めなかった人（退会など）は { urlname, nickname, missing: true, checkedAt }
 *                 公開プロフィール（/api/v2/creators/{ID}）の isBlocked だけを見る。自己紹介などほかの項目は記録しない
 *   blockQueue  : 調べる予定 { urlname, all, startedAt, total, items:[{ id, urlname, nickname }], failed, missing, paused }・blockProgress（バックアップに入れない）
 *   relQueue    : 読む予定 { urlname, range, startedAt, total, items:[{ key, like, comment }], paused }（content.js が先頭から読む）
 *   relProgress : 画面の進み具合
 * 集計（回数・何本・はじめて・最後・直近30日）は、記録から画面で計算する（記録しない）。
 * ============================================================ */
var PenRelationCalc = (() => {
  const RECENT = 50; // 「最近の50本」
  const BLOCK_DAYS = 30;     // ブロックしたかを調べ直すまでの日数
  const BLOCK_SEC = 1.2;     // 1人を調べるのにかかる秒数の目安（問い合わせの間隔1.1秒＋α。300人で約6分）
  const V = 2;       // relArticles の記録の形の版
  /** ブロックした人の扱い（設定 relBlocked）。hide：含めない（初め）・likes：スキだけ含める・all：含める（印をつける） */
  const BLOCKED_MODES = ['hide', 'likes', 'all'];
  const blockedMode = (m) => (BLOCKED_MODES.includes(m) ? m : 'hide');
  const ICON_OK = /^https:\/\/assets\.st-note\.com\//;
  const ID_OK = /^[A-Za-z0-9_]{1,64}$/;
  const pid = (urlname) => String(urlname || '').toLowerCase();
  const day = (at) => { const t = Date.parse(at); return Number.isNaN(t) ? '' : new Date(t + 9 * 3600e3).toISOString().slice(0, 10); };

  /**
   * 毎日の記録の記事のうち、公開しているもの（新しい順）
   * note の状態の書き方（大文字・小文字など）が決まっていないので、下書き・削除・非公開をはっきり表すものだけを外す
   * （periods.js の isPublic と同じ。2026/12/22：'published' だけを通していて、本物の記録の記事がすべて外れていた）
   */
  const isPublic = (st) => !/draft|delet|unpublish|private/i.test(String(st || ''));
  function publicItems(items) {
    return (items || []).filter((i) => i && i.key && isPublic(i.status))
      .slice().sort((a, b) => String(b.publishedAt || '').localeCompare(String(a.publishedAt || '')));
  }

  /**
   * 読む記事を決める（増分）。range：'recent'（最近の50本）・'all'
   *  まだ読んでいない記事・最後まで読めなかった記事・スキかコメントの数が前に読んだときと違う記事
   *  記録の形が古い（v が 2 より前）記事のうちコメントのあるもの（ブロックした人のコメントを持っていないため、1回だけ読み直す）
   */
  function plan(items, relArticles, range = 'recent') {
    let list = publicItems(items);
    if (range !== 'all') list = list.slice(0, RECENT);
    const arts = relArticles || {};
    return list.filter((i) => { const r = arts[i.key]; return !r || !r.complete || r.like !== (i.like || 0) || r.comment !== (i.comment || 0) || ((r.v || 1) < V && (i.comment || 0) > 0); })
      .map((i) => ({ key: i.key, like: i.like || 0, comment: i.comment || 0 }));
  }

  /** note の人（スキ・コメントの user）→ 記録する形。読めない人は null */
  function person(u) {
    if (!u || !u.urlname || !ID_OK.test(String(u.urlname))) return null;
    const img = [u.user_profile_image_url, u.profile_image_url, u.user_profile_image_path, u.userProfileImagePath].find((x) => typeof x === 'string' && ICON_OK.test(x)) || '';
    return { urlname: String(u.urlname), nickname: String(u.nickname || u.name || u.urlname).slice(0, 100), img, ...(Number.isFinite(u.id) ? { nid: u.id } : {}) };
  }

  /**
   * 1記事を読んだ結果を記録に合わせる（その記事の一覧は置き換える＝取り消しも反映）
   * got：{ key, like, comment, anon, likers:[{ user, at }], commenters:[{ user, at }], complete, readAt }
   * 戻り値：{ article, people }（people は変わった人だけ）
   */
  function mergeArticle(people, got) {
    const date = day(got.readAt) || got.readAt;
    const changed = {};
    const list = (arr, blockInfo) => {
      const out = [];
      for (const x of arr || []) {
        const p = person(x && x.user);
        if (!p) continue;
        const id = pid(p.urlname);
        const old = changed[id] || (people || {})[id];
        changed[id] = { ...(old || { firstSeen: date }), ...p, ...(p.nid == null && old && old.nid != null ? { nid: old.nid } : {}), lastSeen: date };
        if (blockInfo) changed[id] = { ...changed[id], blocked: !!x.blocked, ...(x.blocked ? { blockedSeen: date } : {}) };
        out.push({ id, at: String(x.at || ''), ...(blockInfo && x.blocked ? { b: 1 } : {}) });
      }
      return out;
    };
    const article = {
      like: got.like || 0, comment: got.comment || 0, anon: got.anon || 0,
      v: V, likers: list(got.likers, false), commenters: list(got.commenters, true),
      complete: !!got.complete, readAt: got.readAt,
    };
    return { article, people: changed };
  }

  /** コメントで分かったこと：人 → { blocked, date }（relPeople の blocked・blockedSeen、無ければ記録のコメントの印と読んだ日） */
  function commentBlock(relArticles, relPeople) {
    const m = new Map();
    for (const [id, p] of Object.entries(relPeople || {})) {
      if (!p || typeof p.blocked !== 'boolean') continue;
      m.set(id, { blocked: p.blocked, date: (p.blocked ? p.blockedSeen : p.lastSeen) || p.lastSeen || '' });
    }
    for (const a of Object.values(relArticles || {})) {
      for (const c of a.commenters || []) {
        if (!c.b || (relPeople && relPeople[c.id] && typeof relPeople[c.id].blocked === 'boolean')) continue;
        const d = day(a.readAt) || '';
        const o = m.get(c.id);
        if (!o || d > o.date) m.set(c.id, { blocked: true, date: d });
      }
    }
    return m;
  }
  /** 調べて分かったこと：人 → { blocked, date }（読めなかった人は入れない） */
  function checkBlock(blockCheck) {
    const m = new Map();
    for (const [id, c] of Object.entries(blockCheck || {})) if (c && typeof c.blocked === 'boolean') m.set(id, { blocked: c.blocked, date: day(c.checkedAt) || '' });
    return m;
  }
  /**
   * ブロックした人か。コメントで分かったことと、調べて分かったことの、新しいほうを使う（同じ日なら調べたほう）
   * 例：調べて「ブロックしていない」と分かった人は、それより古いコメントの印があっても外す
   */
  function blockedSet(relArticles, relPeople, blockCheck) {
    const cm = commentBlock(relArticles, relPeople), ck = checkBlock(blockCheck);
    const s = new Set();
    for (const id of new Set([...cm.keys(), ...ck.keys()])) {
      const c = cm.get(id), k = ck.get(id);
      const use = !k ? c : !c ? k : c.date > k.date ? c : k;
      if (use && use.blocked) s.add(id);
    }
    return s;
  }
  /** この人のスキ・コメントを数えるか（ブロックした人の扱い mode） */
  function counts(mode, blocked, kind) {
    if (!blocked) return true;
    const m = blockedMode(mode);
    return m === 'all' || (m === 'likes' && kind === 'like');
  }

  /** 人ごとの集計。today：'YYYY-MM-DD'（日本時間）、from・to：期間（日付。無ければ全部）、blocked：ブロックした人の扱い */
  function summarize(relArticles, relPeople, { today, from = '', to = '', blocked: mode = 'hide', blockCheck = null } = {}) {
    const bs = blockedSet(relArticles, relPeople, blockCheck);
    const d30 = (() => { const t = new Date(`${today}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - 29); return t.toISOString().slice(0, 10); })();
    const m = new Map();
    const get = (id) => { let o = m.get(id); if (!o) { o = { id, p: (relPeople || {})[id] || { urlname: id, nickname: id }, likes: { count: 0, arts: new Set(), first: '', last: '', d30: 0 }, comments: { count: 0, arts: new Set(), first: '', last: '', d30: 0 } }; m.set(id, o); } return o; };
    const add = (s, key, at) => {
      const dd = day(at);
      if ((from && dd && dd < from) || (to && dd && dd > to)) return false;
      s.count++; s.arts.add(key);
      if (at && (!s.first || at < s.first)) s.first = at;
      if (at && (!s.last || at > s.last)) s.last = at;
      if (dd && dd >= d30) s.d30++;
      return true;
    };
    for (const [key, a] of Object.entries(relArticles || {})) {
      for (const x of a.likers || []) { if (!counts(mode, bs.has(x.id), 'like')) continue; const o = get(x.id); if (!add(o.likes, key, x.at) && !o.likes.count && !o.comments.count) m.delete(x.id); }
      for (const x of a.commenters || []) { if (!counts(mode, bs.has(x.id), 'comment')) continue; const o = get(x.id); if (!add(o.comments, key, x.at) && !o.likes.count && !o.comments.count) m.delete(x.id); }
    }
    return [...m.values()].map((o) => ({ ...o, blocked: bs.has(o.id), likes: { ...o.likes, articles: o.likes.arts.size }, comments: { ...o.comments, articles: o.comments.arts.size } }));
  }

  /**
   * ブロックした人の一覧（Pen が見つけた人だけ。スキ・コメントは扱いに関係なく全部数える）
   * 「コメントで見つけた人」と「調べて分かった人」を合わせる。via：['comment']・['check']・両方。blockedSeen：ブロック中だと分かったいちばん新しい日
   */
  function blockedList(relArticles, relPeople, { today, blockCheck = null } = {}) {
    const bs = blockedSet(relArticles, relPeople, blockCheck);
    const cm = commentBlock(relArticles, relPeople), ck = checkBlock(blockCheck);
    const sum = new Map(summarize(relArticles, relPeople, { today, blocked: 'all', blockCheck }).map((r) => [r.id, r]));
    const zero = () => ({ count: 0, articles: 0, first: '', last: '', d30: 0 });
    return [...bs].map((id) => {
      const r = sum.get(id);
      const c = cm.get(id), k = ck.get(id);
      const via = [c && c.blocked ? 'comment' : '', k && k.blocked ? 'check' : ''].filter(Boolean);
      const seen = [c && c.blocked ? c.date : '', k && k.blocked ? k.date : ''].filter(Boolean).sort().pop() || '';
      const b = (blockCheck || {})[id] || {};
      const p = (relPeople || {})[id] || (b.urlname ? { urlname: b.urlname, nickname: b.nickname || b.urlname } : { urlname: id, nickname: id });
      return { id, p: r ? r.p : p, likes: r ? r.likes : zero(), comments: r ? r.comments : zero(), blocked: true, via, blockedSeen: seen, checkedAt: b.checkedAt || '' };
    });
  }

  /**
   * ブロックしたかを調べる人（1.1.0。「ブロックした人を調べる」）
   *  ・前にフォロー・フォロワーだった人（followPeople のうち、今の一覧にいない人）と、スキ・コメントをくれた人（relPeople）
   *  ・今のフォロー・フォロワーは調べない（ブロックするとフォローが外れるので、ブロックした人になりえない）。自分は除く。同じ人は1回だけ
   *  ・all でなければ、まだ調べていない人と、前に調べてから30日たった人だけ（読めなかった人も30日は調べ直さない）
   * o：{ follow, followPeople, relPeople, blockCheck, me（note ID）, now（ミリ秒）, all }
   * 戻り値：[{ id, urlname, nickname }]（コメントでブロックした印のある人を先に）
   */
  function blockTargets(o) {
    const me = pid(o.me);
    const fp = o.followPeople || {};
    const curIds = new Set(o.follow ? [...(o.follow.followers || []), ...(o.follow.followings || [])] : []);
    const current = new Set();
    for (const fid of curIds) { const p = fp[fid]; if (p && p.urlname) current.add(pid(p.urlname)); }
    const cand = new Map();
    const add = (p, kind) => {
      if (!p || !p.urlname || !ID_OK.test(String(p.urlname))) return;
      const id = pid(p.urlname);
      if (id === me || current.has(id) || cand.has(id)) return;
      cand.set(id, { id, urlname: String(p.urlname), nickname: String(p.nickname || p.urlname).slice(0, 100), kind });
    };
    if (o.follow) for (const [fid, p] of Object.entries(fp)) if (!curIds.has(fid)) add(p, 'former');
    for (const p of Object.values(o.relPeople || {})) add(p, 'rel');
    const now = o.now || Date.now();
    const bc = o.blockCheck || {};
    const fresh = (id) => { const c = bc[id]; const t = c && Date.parse(c.checkedAt); return !!t && now - t < BLOCK_DAYS * 864e5; };
    const marked = (id) => !!(o.relPeople && o.relPeople[id] && o.relPeople[id].blocked);
    return [...cand.values()].filter((c) => o.all || !fresh(c.id))
      .sort((a, b) => Number(marked(b.id)) - Number(marked(a.id)) || a.id.localeCompare(b.id))
      .map(({ id, urlname, nickname }) => ({ id, urlname, nickname }));
  }
  /** 調べた結果を記録の形にする（got：{ blocked } か { missing: true }） */
  function blockEntry(item, got, at) {
    const base = { urlname: item.urlname, nickname: item.nickname || item.urlname, checkedAt: at };
    return got && got.missing ? { ...base, missing: true } : { ...base, blocked: !!(got && got.blocked) };
  }
  /** 時間の目安（分。1分より短くても1分） */
  const blockMinutes = (n) => Math.max(1, Math.round((n * BLOCK_SEC) / 60));

  /** つながりの記録から、人（note ID の小文字）→ { following, follower, since } */
  function followMap(follow, followPeople, followLog) {
    const out = new Map();
    if (!follow) return out;
    const ers = new Set(follow.followers || []), ings = new Set(follow.followings || []);
    const since = new Map();
    for (const e of followLog || []) if (e.type === 'followed' || e.type === 'follow') since.set(`${e.person}:${e.type}`, e.date);
    for (const [fid, p] of Object.entries(followPeople || {})) {
      if (!p || !p.urlname) continue;
      const follower = ers.has(fid), following = ings.has(fid);
      if (!follower && !following) continue;
      const s = [follower && (since.get(`${fid}:followed`) || (p.firstSeen > (follow.baseline || follow.date) ? p.firstSeen : '')), following && (since.get(`${fid}:follow`) || '')].filter(Boolean).sort()[0] || '';
      out.set(pid(p.urlname), { following, follower, since: s, nid: Number(fid) || null });
    }
    return out;
  }

  const shift = (d, n) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const minAt = (a, b) => (!a ? b : !b ? a : a < b ? a : b);
  const maxAt = (a, b) => (a > b ? a : b);

  /**
   * 名前とアイコンをそろえる：フォローの一覧・スキ・コメントをくれた人・自分がスキした人は別々に記録しているので、
   * 同じ人（note ID）は、いちばん新しく見たほうの名前とアイコンを使う。渡した記録（読みこんだ写し）の中を書きかえる。記録そのものは変えない
   */
  function syncNames(...stores) {
    const best = new Map(), icon = new Map();
    const seen = (p) => String(p.lastSeen || '').slice(0, 10);
    for (const st of stores) for (const p of Object.values(st || {})) {
      if (!p || !p.urlname) continue;
      const id = pid(p.urlname), b = best.get(id), i = icon.get(id);
      if (p.nickname && (!b || seen(p) > seen(b))) best.set(id, p);
      if (p.img && (!i || seen(p) > seen(i))) icon.set(id, p);
    }
    const names = new Map([...best].map(([id, p]) => [id, p.nickname])), imgs = new Map([...icon].map(([id, p]) => [id, p.img]));
    for (const st of stores) for (const p of Object.values(st || {})) {
      if (!p || !p.urlname) continue;
      const id = pid(p.urlname);
      if (names.has(id)) p.nickname = names.get(id);
      if (imgs.has(id)) p.img = imgs.get(id);
    }
  }

  /** 集計（summarize）の人ごとに、今のつながり（rel）・合計（total）・はじめて（first）・最後（last）を足す */
  function withRel(rows, fm) {
    return rows.map((r) => {
      const f = fm.get(r.id);
      return { ...r, rel: !f ? 'none' : f.follower && f.following ? 'mutual' : f.follower ? 'follower' : 'following', total: r.likes.count + r.comments.count, first: minAt(r.likes.first, r.comments.first), last: maxAt(r.likes.last, r.comments.last) };
    });
  }

  /**
   * できごと（新しい順）。フォローの増減（followLog）と、はじめてのスキ・コメント（スキ・コメントの日時）
   * 戻り値：[{ date, type, id（note ID の小文字）, p, since }]。since：前に一覧を記録した日（間が2日以上あいたときだけ。その間のどこかで起きた）
   */
  function timeline({ rows, followLog, followPeople, followDaily, hidden }) {
    const days = Object.keys(followDaily || {}).sort();
    const prev = new Map(days.map((d, i) => [d, i ? days[i - 1] : '']));
    const out = [];
    for (const e of followLog || []) {
      const p = (followPeople || {})[e.person];
      if (!p || !p.urlname) continue;
      const id = pid(p.urlname);
      if (hidden && hidden.has(id)) continue;
      const b = prev.get(e.date) || '';
      out.push({ date: e.date, type: e.type, id, p, since: b && shift(b, 1) < e.date ? b : '' });
    }
    for (const r of rows) if (r.first) out.push({ date: day(r.first), type: r.first === r.likes.first ? 'firstLike' : 'firstComment', id: r.id, p: r.p, since: '' });
    return out.sort((a, b) => b.date.localeCompare(a.date) || a.type.localeCompare(b.type) || a.id.localeCompare(b.id));
  }

  /**
   * フォローの動きの小さなグラフの中身。31日までは1日ごと、それより長ければ7日ごと
   * 戻り値：[{ from, to, plus, minus, followers }]（followers はその間の最後の記録。無ければ null）
   */
  function followBins({ followLog, followDaily, from, to }) {
    const days = Object.keys(followDaily || {}).filter((d) => d >= from && d <= to).sort();
    if (!days.length) return [];
    const n = (Date.parse(to) - Date.parse(days[0])) / 864e5 + 1, step = n <= 31 ? 1 : 7;
    const out = [];
    for (let end = to; end >= days[0]; end = shift(end, -step)) out.unshift({ from: shift(end, -step + 1), to: end, plus: 0, minus: 0, followers: null });
    const at = (d) => out.find((b) => d >= b.from && d <= b.to);
    for (const d of days) at(d).followers = followDaily[d].followers;
    for (const e of followLog || []) {
      const b = e.date >= from && e.date <= to ? at(e.date) : null;
      if (b && e.type === 'followed') b.plus++;
      if (b && e.type === 'unfollowed') b.minus++;
    }
    return out;
  }

  /** 「よく来てくれる人」の図の置き場所：多い人から、内側の輪（6人）・中（12人）・外（22人）。narrow：スマホの幅（18人まで） */
  function rings(rows, narrow) {
    const V = narrow
      ? { w: 400, h: 560, self: 28, rings: [{ n: 6, rx: 88, ry: 122, r: 25 }, { n: 12, rx: 162, ry: 238, r: 20 }] }
      : { w: 900, h: 640, self: 34, rings: [{ n: 6, rx: 150, ry: 105, r: 29 }, { n: 12, rx: 275, ry: 193, r: 23 }, { n: 22, rx: 400, ry: 280, r: 18 }] };
    const list = [...rows].filter((r) => r.total > 0).sort((a, b) => b.total - a.total || String(b.last).localeCompare(String(a.last)) || a.id.localeCompare(b.id));
    const nodes = [];
    let i = 0;
    V.rings.forEach((g, k) => {
      const part = list.slice(i, i + g.n); i += g.n;
      part.forEach((row, j) => { const t = -Math.PI / 2 + ((j + (k % 2 ? 0.5 : 0)) * 2 * Math.PI) / part.length; nodes.push({ row, ring: k, r: g.r, x: V.w / 2 + g.rx * Math.cos(t), y: V.h / 2 - 6 + g.ry * Math.sin(t) }); });
    });
    return { ...V, nodes, total: list.length };
  }

  /** ファイルの me（1.2.0：表示名とアイコンを足した） */
  function meOf(me, myIcon) {
    const m = me || {};
    const urlname = String(m.urlname || '');
    const name = typeof m.name === 'string' ? m.name.trim().slice(0, 100) : '';
    const img = myIcon && typeof myIcon.img === 'string' ? myIcon.img : '';
    const iconOk = !!urlname && !!myIcon && String(myIcon.urlname || '').toLowerCase() === urlname.toLowerCase() && /^https:\/\/assets\.st-note\.com\//.test(img);
    return { ...(Number.isFinite(m.id) ? { id: m.id } : {}), urlname, ...(name ? { name } : {}), ...(iconOk ? { icon: img } : {}) };
  }

  /**
   * ファイルの follows（2026/12/26 に足した。v は 1 のまま）：今のフォロー・フォロワーの全員（スキ・コメントが0回の人も）
   * 戻り値：{ date（一覧を記録した日）, complete（フォロー・フォロワーの両方を最後まで読めたか）, people:[{ id?, urlname, name, icon?, following, follower, blocked? }] }
   * つながりの記録が無い・別のアカウントの記録のときは null（follows ごと省く）
   * ブロックした人は people と同じ扱い：hide は入れない、likes・all は入れて blocked: true（フォローの増減の events と同じ）
   */
  function followsOf(follow, followPeople, { mode = 'hide', bs = new Set(), me = '' } = {}) {
    if (!follow || !follow.date) return null;
    if (me && follow.urlname && pid(follow.urlname) !== pid(me)) return null;
    const ers = new Set(follow.followers || []), ings = new Set(follow.followings || []);
    const people = [], seen = new Set();
    for (const fid of [...(follow.followings || []), ...(follow.followers || [])]) {
      const p = (followPeople || {})[fid];
      if (seen.has(fid) || !p || !p.urlname) continue;
      seen.add(fid);
      const blocked = bs.has(pid(p.urlname));
      if (blocked && mode === 'hide') continue;
      const img = typeof p.img === 'string' && ICON_OK.test(p.img) ? p.img : '';
      people.push({
        ...(/^\d+$/.test(String(fid)) ? { id: Number(fid) } : {}), urlname: p.urlname, name: p.nickname || p.urlname, ...(img ? { icon: img } : {}),
        following: ings.has(fid), follower: ers.has(fid), ...(blocked ? { blocked: true } : {}),
      });
    }
    return { date: follow.date, complete: !!(follow.complete && follow.complete.followers && follow.complete.followings), people };
  }

  /**
   * Followverse に渡すファイル（kind: followverse-relations, v: 1）
   * o：{ me:{ urlname, id, name }, myIcon（kv myIcon：{ urlname, img, at }）, relArticles, relPeople, items（毎日の記録の記事）, follow, followPeople, followLog, from, to, today, exportedAt }
   * me：{ id, urlname, name, icon }（1.2.0 で name・icon を足した。v は 1 のまま）。icon は myIcon が同じアカウントで https://assets.st-note.com/ のときだけ、無ければ項目ごと省く
   * follows：フォロー・フォロワーの全員（2026/12/26 に足した。followsOf）。つながりの記録が無ければ項目ごと省く
   * コメントの本文・自己紹介・記事の本文は入れない
   */
  function exportJson(o) {
    const { relArticles = {}, relPeople = {}, from = '', to = o.today } = o;
    const mode = blockedMode(o.blocked);
    const bs = blockedSet(relArticles, relPeople, o.blockCheck);
    const inRange = (at) => { const d = day(at); return !!d && (!from || d >= from) && (!to || d <= to); };
    const pub = new Map((o.items || []).map((i) => [i.key, i.publishedAt || '']));
    const fm = followMap(o.follow, o.followPeople, o.followLog);
    const urlOf = (id) => ((relPeople[id] && relPeople[id].urlname) || id);
    const events = [];
    const articles = [];
    for (const [key, a] of Object.entries(relArticles)) {
      // 記事の数は、ブロックした人の扱いに関係なく note の数のまま（名前は出さない）
      articles.push({ key, publishAt: pub.get(key) || '', likeCount: (a.likers || []).length + (a.anon || 0), anonymousLikeCount: a.anon || 0, commentCount: (a.commenters || []).length, readAt: a.readAt || '', complete: !!a.complete });
      for (const x of a.likers || []) if (inRange(x.at) && counts(mode, bs.has(x.id), 'like')) events.push({ t: 'like', who: urlOf(x.id), key, at: x.at });
      for (const x of a.commenters || []) if (inRange(x.at) && counts(mode, bs.has(x.id), 'comment')) events.push({ t: 'comment', who: urlOf(x.id), key, at: x.at });
    }
    // つながりの増減（Pen が毎日の一覧を比べて見つけたもの。日付だけ）
    const FT = { followed: 'followed', unfollowed: 'unfollowed', follow: 'follow', unfollow: 'unfollow' };
    for (const e of o.followLog || []) {
      const p = (o.followPeople || {})[e.person];
      if (!p || !p.urlname || !FT[e.type] || !inRange(`${e.date}T12:00:00+09:00`)) continue;
      if (mode === 'hide' && bs.has(pid(p.urlname))) continue;
      events.push({ t: FT[e.type], who: p.urlname, at: e.date, via: 'pen-follow' });
    }
    events.sort((a, b) => String(a.at).localeCompare(String(b.at)));
    const sum = summarize(relArticles, relPeople, { today: o.today, from, to, blocked: mode, blockCheck: o.blockCheck });
    const people = sum.map((s) => {
      const f = fm.get(s.id);
      const nid = s.p.nid != null ? s.p.nid : f && f.nid;
      return {
        ...(nid != null ? { id: nid } : {}), urlname: s.p.urlname, name: s.p.nickname || s.p.urlname, ...(s.p.img ? { icon: s.p.img } : {}),
        likes: { count: s.likes.count, articles: s.likes.articles, first: s.likes.first, last: s.likes.last, d30: s.likes.d30 },
        comments: { count: s.comments.count, articles: s.comments.articles, last: s.comments.last, d30: s.comments.d30 },
        follow: f ? { following: f.following, follower: f.follower, since: f.since } : { following: false, follower: false, since: '' },
        ...(s.blocked ? { blocked: true } : {}),
      };
    });
    const dates = articles.map((a) => day(a.publishAt)).filter(Boolean).sort();
    const follows = followsOf(o.follow, o.followPeople, { mode, bs, me: (o.me && o.me.urlname) || '' });
    return {
      app: "Pirates' Editor for note", kind: 'followverse-relations', v: 1,
      exportedAt: o.exportedAt || new Date().toISOString(),
      me: meOf(o.me, o.myIcon),
      range: { from: from || dates[0] || '', to: to || '', articles: articles.length, complete: articles.every((a) => a.complete) },
      blocked: mode, // ブロックした人の扱い（hide：入れていない・likes：スキだけ・all：入れて blocked: true の印）
      articles, people, events,
      ...(follows ? { follows } : {}), // フォロー・フォロワーの全員（2026/12/26。つながりの記録が無ければ省く）
    };
  }

  return { RECENT, V, BLOCKED_MODES, BLOCK_DAYS, BLOCK_SEC, blockedMode, ICON_OK, pid, day, publicItems, plan, person, mergeArticle, commentBlock, blockedSet, summarize, blockedList, blockTargets, blockEntry, blockMinutes, followMap, withRel, syncNames, timeline, followBins, rings, meOf, followsOf, exportJson };
})();
if (typeof module !== 'undefined') module.exports = PenRelationCalc;
