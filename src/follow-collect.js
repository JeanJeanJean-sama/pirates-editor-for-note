/* ============================================================
 * follow-collect.js — 自分のフォロー・フォロワーの一覧を note から読む（試作・1.0.0 の後に入れる予定）
 * note.com のページの上で動く（content.js から呼ぶ。拡張機能版だけ）
 *
 *  ・/api/v2/creators/{自分}/followers?page=N と /followings?page=N（1ページ12人。2026/12/14 に本物で確かめた）
 *    答え：{ data: { follows:[{ id, key, urlname, nickname, userProfileImagePath, followerCount, followingCount, hasPublishedNote, withdrawal, … }], isLastPage, totalCount } }
 *  ・問い合わせは content.js の getJson（1秒以上あける）を使う
 *  ・読んでいる途中で人が増減すると、ページの境目で人がずれる。最後のページまで読んで、人数が totalCount と
 *    同じときだけ「全部そろった」とする。そろわなければ、もう1回だけ読み直す
 *  ・1つの一覧は MAX_PEOPLE 人まで（それより多い人は、新しい順にその人数まで。増減は比べない）
 * ============================================================ */
var PenFollowCollect = (() => {
  const PER_PAGE = 12;
  const MAX_PEOPLE = 6000; // 500ページ・約9分

  async function readSide(o, side) {
    const list = [], seen = new Set();
    let total = null, last = false;
    const maxPages = Math.ceil(MAX_PEOPLE / PER_PAGE);
    for (let page = 1; page <= maxPages; page++) {
      const j = await o.getJson(`/api/v2/creators/${encodeURIComponent(o.me.urlname)}/${side}?page=${page}`);
      const d = (j && j.data) || {};
      if (!Array.isArray(d.follows)) throw new Error(`フォローの一覧の形が想定と違いました（${side}）`);
      if (total == null && Number.isFinite(d.totalCount)) total = d.totalCount;
      for (const u of d.follows) if (u && u.id != null && !seen.has(String(u.id))) { seen.add(String(u.id)); list.push(u); }
      if (o.onPage) await o.onPage(side, list.length, total);
      if (d.isLastPage || !d.follows.length) { last = true; break; }
    }
    if (total == null) total = list.length;
    return { list, total, complete: last && list.length === total };
  }

  /**
   * @param o { getJson, me:{urlname}, onPage(side, done, total) }
   * @returns { followers:{list,total,complete}, followings:{…}, pages }
   */
  async function collect(o) {
    const out = {};
    for (const side of ['followers', 'followings']) {
      let r = await readSide(o, side);
      if (!r.complete && r.total <= MAX_PEOPLE) r = await readSide(o, side); // ずれたかもしれないので、もう1回だけ
      out[side] = r;
    }
    return out;
  }

  return { PER_PAGE, MAX_PEOPLE, collect, readSide };
})();
