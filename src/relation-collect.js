/* ============================================================
 * relation-collect.js — 自分の記事1本の、スキ・コメントをくれた人を note から読む（1.1.0 の予定）
 * note.com のページの上で動く（content.js から呼ぶ。拡張機能版だけ）
 *
 *  ・スキ：/api/v3/notes/{key}/likes?page=N（2026/12/19 に本物で確かめた）
 *      答え：{ data: { likes:[{ created_at, user:{ id, key, urlname, nickname, user_profile_image_url, … } }],
 *                     extra_fields:{ like_count（そのページの名前つきのスキ）, anonymous_like_count（記事全体の匿名のスキ） } }, is_last_page }
 *      新しい順。終わりの印は一番上の is_last_page
 *  ・コメント：/api/v3/notes/{key}/note_comments?page=N（親。next_page）と、返信のある親は threads.js の fetchReplies
 *      user：{ key, urlname, nickname, profile_image_url }（数字の id は無い）
 *  ・自分のスキ・コメントは数えない。ブロックした人のコメント（is_blocked）は印をつけて持つ。本文は持ち出さない
 *  ・ブロックした人を調べる（readBlock）：/api/v2/creators/{note ID}（ログインしたまま読む）の data.isBlocked だけを見る
 *      退会などで読めない人（404）は { missing: true }。自己紹介などほかの項目は持ち出さない
 *  ・自分がスキした記事（readMyLikes）：graphql の viewer.noteLikesConnection（本人だけが見られる note.com/notes/liked と同じもの。100件ずつ・新しい順。
 *      2026/12/24 に本物で確かめた。スキした日時は無い。common.commentCount がコメントの数）
 *  ・自分のコメントを探す（findMyComments）：1記事のコメントの一覧（per_page=100 が効く）。本文は持ち出さない
 *  ・問い合わせは content.js の getJson（1秒以上）を使い、さらに前の答えから1.1秒以上あける
 * ============================================================ */
var PenRelationCollect = (() => {
  const LIKE_PAGES = 300;   // 1記事のスキの一覧は300ページまで
  const ROOT_PAGES = 50;    // 親コメントは50ページまで
  const REPLY_PAGES = 30;   // 1つのやり取りの返信は30ページ（300件）まで
  const GAP_MS = 1100;      // 問い合わせの間隔（content.js の getJson の1秒より少し長く）
  let lastAt = 0;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const norm = (s) => String(s || '').toLowerCase();

  /**
   * @param o { getJson, me:{ urlname }, fetchReplies（threads.js の PenThreads.fetchReplies） }
   * @param key 記事のキー
   * @returns { key, anon, likers:[{ user, at }], commenters:[{ user, at }], complete, thread:{ roots, replies, complete } }
   *   thread は読んだコメントそのもの。コメントのタブ（未返信・返信への返信）の確かめに使い、つながりの記録には入れない
   */
  /** 前の答えから1.1秒以上あけて読む */
  async function gapGet(o, path) {
    const hit = o.peek && o.peek(path); // コメントのタブのために、ついさっき同じものを読んでいれば、それを使う（問い合わせない）
    if (hit) return hit;
    const wait = lastAt + GAP_MS - Date.now();
    if (wait > 0) await sleep(wait);
    try { return await o.getJson(path); } finally { lastAt = Date.now(); }
  }

  async function readArticle(o, key) {
    const get = (path) => gapGet(o, path);
    const me = norm(o.me && o.me.urlname);
    const notMe = (u) => u && u.urlname && norm(u.urlname) !== me && !u.is_me;
    if (!/^n[0-9a-z]+$/i.test(key)) throw new Error(`記事のキーの形が違います（${key}）`);

    // スキ
    const likers = [];
    let anon = 0, likesDone = false;
    for (let page = 1; page <= LIKE_PAGES; page++) {
      const j = await get(`/api/v3/notes/${key}/likes?page=${page}`);
      const d = j && j.data;
      if (!d || !Array.isArray(d.likes)) throw new Error('スキの一覧の形が想定と違いました');
      if (page === 1) anon = Number((d.extra_fields || {}).anonymous_like_count) || 0;
      for (const l of d.likes) if (l && notMe(l.user)) likers.push({ user: l.user, at: l.created_at || '' });
      if (j.is_last_page === true || !d.likes.length) { likesDone = true; break; }
    }

    // コメント（親と返信）
    const commenters = [];
    let commentsDone = true;
    const roots = [], replyMap = {};
    let page = 1, n = 0;
    while (page) {
      if (++n > ROOT_PAGES) { commentsDone = false; break; }
      const j = await get(`/api/v3/notes/${key}/note_comments?page=${page}`);
      if (!j || !Array.isArray(j.data)) throw new Error('コメントの一覧の形が想定と違いました');
      roots.push(...j.data);
      page = j.next_page || null;
    }
    // ブロックした人のコメントも印（blocked）をつけて持つ。数えるかどうかは画面の設定で選ぶ（1.1.0。2026/12/22 利用者）
    const take = (c) => { if (c && notMe(c.user)) commenters.push({ user: c.user, at: c.created_at || '', ...(c.is_blocked ? { blocked: true } : {}) }); };
    for (const r of roots) {
      take(r);
      if (r && r.key && r.reply_count > 0) {
        const replies = await o.fetchReplies(get, key, r.key, REPLY_PAGES);
        for (const x of replies) take(x);
        replyMap[r.key] = replies;
        if (replies.length < r.reply_count && replies.length >= REPLY_PAGES * 10) commentsDone = false;
      }
    }
    return { key, anon, likers, commenters, complete: likesDone && commentsDone, thread: { roots, replies: replyMap, complete: commentsDone } };
  }

  /**
   * 1人の公開プロフィールを読み、自分がブロックしているか（isBlocked）だけを返す
   * @returns { blocked:boolean } か { missing: true }（404＝退会など）。形が違うときは SHAPE の印のついたエラー
   */
  async function readBlock(o, urlname) {
    if (!/^[A-Za-z0-9_]{1,64}$/.test(String(urlname || ''))) return { missing: true };
    let j;
    try { j = await gapGet(o, `/api/v2/creators/${encodeURIComponent(urlname)}`); } catch (e) {
      if (/HTTP 404/.test(String(e && e.message))) return { missing: true };
      throw e;
    }
    const d = j && j.data;
    if (!d || typeof d.isBlocked !== 'boolean') throw new Error('SHAPE：プロフィールの形が想定と違いました（isBlocked がありません）');
    return { blocked: d.isBlocked };
  }

  const MY_LIKES_QUERY = `query PenMyLikes($first: Int!, $after: String) {
    viewer { ... on Viewer { noteLikesConnection(first: $first, after: $after) {
      edges { node { note { key common { commentCount link { absoluteUrl } } openContents { ... on NoteTextOpenContents { title } } creator { __typename ... on Creator { urlname displayName profileImage { url } } } } } }
      pageInfo { hasNextPage endCursor }
    } } }
  }`;
  const MY_LIKE_PAGES = 200; // 2万件まで
  /**
   * 自分がスキした記事を全部読む
   * @param o { gql（content.js の gql）, renew（ログインの印を取り直す）, onPage(件数) }
   * @returns { items:[{ key, urlname, nickname, img, cc }], gone（退会した人の記事の数）, complete }
   */
  async function readMyLikes(o) {
    const items = [];
    let after = null, gone = 0, renewed = false;
    for (let page = 1; page <= MY_LIKE_PAGES; page++) {
      const d = await o.gql(MY_LIKES_QUERY, { first: 100, after });
      const c = d && d.viewer && d.viewer.noteLikesConnection;
      if (!c || !Array.isArray(c.edges)) {
        // ログインの印が古いと中身が空で返ることがある。1回だけ取り直して、同じページを読み直す
        if (renewed) throw new Error('スキした記事の一覧の形が想定と違いました');
        renewed = true; await o.renew(); page--; continue;
      }
      for (const e of c.edges) {
        const n = e && e.node && e.node.note, u = n && n.creator;
        if (!n || !u || !u.urlname) { gone++; continue; }
        items.push({ key: n.key, urlname: u.urlname, nickname: u.displayName || u.urlname, img: (u.profileImage && u.profileImage.url) || '', cc: (n.common && n.common.commentCount) || 0, title: (n.openContents && n.openContents.title) || '', url: (n.common && n.common.link && n.common.link.absoluteUrl) || '' });
      }
      if (o.onPage) await o.onPage(items.length);
      if (!c.pageInfo || !c.pageInfo.hasNextPage) return { items, gone, complete: true };
      after = c.pageInfo.endCursor;
    }
    return { items, gone, complete: false };
  }

  /** 1記事から自分のコメントを探す。親コメントと、自分の親コメントについた返信の中の自分の返信（ほかの人のコメントへの返信は、手間が大きいので探さない） */
  const FIND_PAGES = 10; // 親コメント1000件まで
  async function findMyComments(o, key) {
    const get = (path) => gapGet(o, path);
    const mine = (c) => !!(c && c.key && c.user && (c.user.is_me || norm(c.user.urlname) === norm(o.me && o.me.urlname)));
    if (!/^n[0-9a-z]+$/i.test(key)) return { missing: true, list: [] };
    const list = [];
    for (let page = 1, n = 0; page && n < FIND_PAGES; n++) {
      let j;
      try { j = await get(`/api/v3/notes/${key}/note_comments?per_page=100&page=${page}`); } catch (e) {
        if (/HTTP 40[34]/.test(String(e && e.message))) return { missing: true, list: [] };
        throw e;
      }
      if (!j || !Array.isArray(j.data)) throw new Error('コメントの一覧の形が想定と違いました');
      for (const r of j.data) {
        if (!mine(r)) continue;
        // info：コメントのタブの「自分がコメントした記事」に出す分（親コメントだけ）
        list.push({ k: r.key, at: r.created_at || '', info: { excerpt: o.excerpt ? o.excerpt(r) : '', likeCount: r.like_count || 0, replyCount: r.reply_count || 0, creatorReplied: !!r.is_creator_replied } });
        if (r.reply_count > 0) for (const x of await o.fetchReplies(get, key, r.key, REPLY_PAGES)) if (mine(x)) list.push({ k: x.key, at: x.created_at || '' });
      }
      page = j.next_page || null;
    }
    return { list };
  }

  return { readArticle, readBlock, readMyLikes, findMyComments, LIKE_PAGES, ROOT_PAGES, REPLY_PAGES, GAP_MS };
})();
