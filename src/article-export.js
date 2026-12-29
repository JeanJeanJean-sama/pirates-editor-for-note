/* ============================================================
 * article-export.js — 記事verse my pick（Followverse）に渡す「自分の記事の一覧」（1.2.3。2026/12/27 Followverse からの依頼）
 * dashboard.html（relation-view.js）・background.js（importScripts）・node のテストから使う。画面にも IndexedDB にも依存しない。
 *
 * 渡す中身（kind: followverse-articles, v: 1）
 *  { app, kind, v, exportedAt, me: { id, urlname, name?, icon? }, complete,
 *    articles: [{ key, title, publishAt, likeCount?, eyecatch?, paid?, tags? }] }
 *  ・入れるのは、最新の毎日の記録にある公開中の自分の記事だけ。新しい順に1,000本まで・全体で2MBまで。
 *  ・eyecatch：毎日の記録の見出し画像（無ければ本文の記録の画像）。https://assets.st-note.com/ のものだけ。
 *  ・paid・tags：本文を記録した記事だけ（無い記事は項目ごと省く＝Followverse が note から読んで埋める）。
 *  ・マガジン：記事ごとのマガジンを Pen は持っていないので入れない（magazines も省く）。
 *  ・入れないもの：下書き・非公開・削除した記事、限定公開・予約投稿だと分かる記事（状態の文字・公開日が今より後）、本文、ビュー、売上、スキ・コメントをくれた人、ほかの人の記事。
 *  ・complete：次のすべてのときだけ true（分からなければ false）
 *     最新の記録が今日か昨日・その記録で記事の一覧を最後まで読めた（listComplete）・題名や公開日の欠けた記事が無い・
 *     1,000本・2MB に収まった。
 * ============================================================ */
var PenArticles = (() => {
  const APP = "Pirates' Editor for note";
  const KIND = 'followverse-articles';
  const V = 1;
  const MAX_ARTICLES = 1000;
  const MAX_BYTES = 2 * 1024 * 1024;
  const KEY_OK = /^n[0-9A-Za-z]{4,40}$/;
  const ID_OK = /^[A-Za-z0-9_]{1,64}$/;
  const IMG_OK = /^https:\/\/assets\.st-note\.com\/[^\s"'<>]*$/;
  const MAX_TAGS = 30;
  /** 公開している記事か（relation-calc.js・periods.js の isPublic と同じ。下書き・削除・非公開をはっきり表すものだけを外す） */
  const isPublic = (st) => !/draft|delet|unpublish|private/i.test(String(st || ''));
  /** 限定公開・予約投稿だと Pen で分かる記事（2026/12/28 Followverse の返事）：状態の文字に limited・reserv・schedul を含むもの。
   * 公開日が今より後の記事（予約投稿）も外す。外しても complete は false にしない（公開中の記事ではないため） */
  const isHidden = (st, at, now) => /limited|reserv|schedul/i.test(String(st || '')) || Date.parse(at) > now.getTime();
  const img = (u) => (typeof u === 'string' && IMG_OK.test(u) ? u : '');
  const addDays = (d, n) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  /** 日時 → 日本時間の書き方（2026-12-01T10:00:00+09:00）。読めなければ '' */
  function jst(at) {
    const t = Date.parse(at);
    if (Number.isNaN(t)) return '';
    return `${new Date(t + 9 * 3600e3).toISOString().slice(0, 19)}+09:00`;
  }
  const bytes = (o) => {
    const s = JSON.stringify(o);
    return typeof TextEncoder !== 'undefined' ? new TextEncoder().encode(s).length : Buffer.byteLength(s, 'utf8');
  };

  /** 自分（me）。id は数字の番号（必ず）。name は表示名、icon は同じアカウントの https://assets.st-note.com/ のアイコンだけ */
  function meOf(me, myIcon) {
    const m = me || {};
    const urlname = String(m.urlname || '');
    const name = typeof m.nickname === 'string' ? m.nickname.trim().slice(0, 100) : '';
    const icon = myIcon && String(myIcon.urlname || '').toLowerCase() === urlname.toLowerCase() ? img(myIcon.img) : '';
    return { id: m.id, urlname, ...(name ? { name } : {}), ...(icon ? { icon } : {}) };
  }

  /** 本文の記録 → { paid, tags }（本文の記録の画面と同じく、値段がある・有料の線があるなら有料） */
  function fromBody(b) {
    if (!b) return {};
    const tags = [...new Set((Array.isArray(b.hashtags) ? b.hashtags : []).map((t) => String(t || '').replace(/^#/, '').trim().slice(0, 100)).filter(Boolean))].slice(0, MAX_TAGS);
    return { paid: Number(b.price) > 0 || !!b.isLimited, tags, eyecatch: img(b.eyecatch) };
  }

  /**
   * 渡す中身を作る。
   *  me：kv 'me'（{ id, urlname, nickname }）、myIcon：kv 'myIcon'、snapshot：最新の毎日の記録（items つき）、
   *  bodies：本文の記録（[{ noteKey, price, isLimited, hashtags, eyecatch }]）、today：日本時間の今日（YYYY-MM-DD）、now：Date
   * 戻り値：{ ok: true, data, info: { total, skipped, cut, reasons } } または { ok: false, error, message }
   */
  function build({ me, myIcon, snapshot, bodies, today, now = new Date() }) {
    if (!me || !me.urlname || !ID_OK.test(String(me.urlname))) return { ok: false, error: 'me', message: '自分の note ID が分かりません。note を開いて、いちばん上の「記録する」で記録してから、もう一度押してください。' };
    if (!Number.isFinite(me.id)) return { ok: false, error: 'id', message: '自分の数字の番号（note の中の番号）がまだ分かりません。note を開いて記録すると分かります。そのあとで、もう一度押してください。' };
    if (!snapshot || !Array.isArray(snapshot.items)) return { ok: false, error: 'none', message: 'まだ記録がありません。先に、いちばん上の「記録する」で記録してください。' };
    if (snapshot.account && String(snapshot.account).toLowerCase() !== String(me.urlname).toLowerCase()) return { ok: false, error: 'account', message: `最新の記録が別のアカウント（${snapshot.account}）のものです。自分のアカウントで記録してから、もう一度押してください。` };

    const bodyOf = new Map((bodies || []).filter((b) => b && b.noteKey).map((b) => [b.noteKey, b]));
    const reasons = [];
    let skipped = 0;
    const list = [];
    const seen = new Set();
    for (const i of snapshot.items) {
      if (!i || !isPublic(i.status) || isHidden(i.status, i.publishedAt, now)) continue;
      const key = String(i.key || '');
      const title = typeof i.title === 'string' ? i.title.trim().slice(0, 300) : '';
      const publishAt = jst(i.publishedAt);
      if (!KEY_OK.test(key) || !title || !publishAt || seen.has(key)) { skipped++; continue; }
      seen.add(key);
      const b = fromBody(bodyOf.get(key));
      const eyecatch = img(i.eyecatch) || b.eyecatch || '';
      list.push({
        key, title, ...(eyecatch ? { eyecatch } : {}), publishAt,
        ...(Number.isFinite(i.like) ? { likeCount: Math.max(0, Math.round(i.like)) } : {}),
        ...('paid' in b ? { paid: b.paid, tags: b.tags } : {}),
      });
    }
    list.sort((a, b) => Date.parse(b.publishAt) - Date.parse(a.publishAt));
    const total = list.length;
    let articles = list.slice(0, MAX_ARTICLES);

    const fresh = !!today && !!snapshot.date && snapshot.date >= addDays(today, -1);
    if (!snapshot.listComplete) reasons.push('list');
    if (!fresh) reasons.push('old');
    if (skipped) reasons.push('skipped');
    if (total > MAX_ARTICLES) reasons.push('max');

    const data = { app: APP, kind: KIND, v: V, exportedAt: jst(now.toISOString()), me: meOf(me, myIcon), complete: false, articles };
    // 2MB を超えるときは、古い記事から外す
    if (bytes(data) > MAX_BYTES) {
      const per = bytes(data) / Math.max(1, articles.length);
      articles = articles.slice(0, Math.max(0, Math.floor(MAX_BYTES / per) - 1));
      while (articles.length && bytes({ ...data, articles }) > MAX_BYTES) articles = articles.slice(0, Math.floor(articles.length * 0.95));
      data.articles = articles;
      reasons.push('size');
    }
    data.complete = !reasons.length;
    return { ok: true, data, info: { total, skipped, cut: total - articles.length, reasons, withBody: articles.filter((a) => 'paid' in a).length } };
  }

  /** 渡してよい形か（background.js が、置く前に確かめる）。よければ ''、だめなら理由 */
  function invalid(d) {
    if (!d || d.kind !== KIND || d.v !== V) return 'kind';
    if (!d.me || !Number.isFinite(d.me.id) || !ID_OK.test(String(d.me.urlname || ''))) return 'me';
    if (!Array.isArray(d.articles) || d.articles.length > MAX_ARTICLES) return 'articles';
    if (d.articles.some((a) => !a || !KEY_OK.test(String(a.key || '')) || !a.title || !a.publishAt)) return 'article';
    for (const k of Object.keys(d)) if (!['app', 'kind', 'v', 'exportedAt', 'me', 'complete', 'articles', 'magazines'].includes(k)) return `key:${k}`;
    if (bytes(d) > MAX_BYTES) return 'size';
    return '';
  }

  return { KIND, V, MAX_ARTICLES, MAX_BYTES, isPublic, jst, meOf, build, invalid };
})();
if (typeof module !== 'undefined') module.exports = PenArticles;
