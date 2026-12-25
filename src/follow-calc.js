/* ============================================================
 * follow-calc.js — フォロー・フォロワーの記録の計算（試作・1.0.0 の後に入れる予定）
 * background.js（importScripts）と dashboard.html と node のテストから使う。note への通信はしない。
 *
 * kv に記録するもの（項目を足すだけ）
 *   follow      : いちばん新しい一覧 { v, urlname, date, at, followers:[id], followings:[id], totals:{followers,followings}, complete:{followers,followings}, baseline }
 *   followPeople: 人ごとの情報 { [id]: { id, urlname, nickname, img, followerCount, followingCount, hasNote, withdrawal, firstSeen, lastSeen } }
 *   followLog   : 増減 [{ id:'日付:種類:人のid', date, at, type, person }]（古い順。type は下の TYPES）
 *   followDaily : 日ごとの人数 { 'YYYY-MM-DD': { followers, followings, mutual } }
 * 外れた人の情報も followPeople に残す（増減の一覧に名前を出すため）。
 * ============================================================ */
var PenFollowCalc = (() => {
  const TYPES = {
    followed: '＋ フォローしてくれた',
    unfollowed: '− フォローを外された',
    follow: '＋ 自分がフォローした',
    unfollow: '− 自分がフォローを外した',
  };
  const LOG_MAX = 20000;

  /** note の一覧の1人分 → 記録する形（自己紹介の文は記録しない） */
  function person(u, date) {
    return {
      id: String(u.id), urlname: u.urlname || '', nickname: u.nickname || u.name || u.urlname || '',
      img: typeof u.userProfileImagePath === 'string' && /^https:\/\//.test(u.userProfileImagePath) ? u.userProfileImagePath : '',
      followerCount: Number.isFinite(u.followerCount) ? u.followerCount : null,
      followingCount: Number.isFinite(u.followingCount) ? u.followingCount : null,
      hasNote: !!u.hasPublishedNote, withdrawal: !!u.withdrawal, lastSeen: date,
    };
  }

  /**
   * 新しく取った一覧を、前の記録と合わせる
   * @param prev  前の follow（無ければ null）
   * @param got   { urlname, date, at, followers:{ list:[u], total, complete }, followings:{ ... } }
   * @param people 今の followPeople
   * @returns { follow, people, events, daily }
   */
  function merge(prev, got, people) {
    const date = got.date;
    const ppl = { ...(people || {}) };
    const ids = (side) => {
      const out = [], seen = new Set();
      for (const u of (got[side] && got[side].list) || []) {
        if (!u || u.id == null) continue;
        const id = String(u.id);
        if (seen.has(id)) continue;
        seen.add(id); out.push(id);
        ppl[id] = { ...(ppl[id] || { firstSeen: date }), ...person(u, date) };
      }
      return out;
    };
    const followers = ids('followers'), followings = ids('followings');
    const complete = { followers: !!(got.followers && got.followers.complete), followings: !!(got.followings && got.followings.complete) };
    const sameAccount = !!prev && String(prev.urlname).toLowerCase() === String(got.urlname).toLowerCase();
    const events = [];
    const diff = (side, plus, minus) => {
      // 前と今の両方が全部そろっているときだけ比べる（途中までの一覧では、外れたかどうかが分からない）
      if (!sameAccount || !prev.complete || !prev.complete[side] || !complete[side]) return;
      const before = new Set(prev[side] || []), now = new Set(side === 'followers' ? followers : followings);
      for (const id of now) if (!before.has(id)) events.push({ id: `${date}:${plus}:${id}`, date, at: got.at, type: plus, person: id });
      for (const id of before) if (!now.has(id)) events.push({ id: `${date}:${minus}:${id}`, date, at: got.at, type: minus, person: id });
    };
    diff('followers', 'followed', 'unfollowed');
    diff('followings', 'follow', 'unfollow');
    const fs = new Set(followers);
    const mutual = followings.filter((id) => fs.has(id)).length;
    const follow = {
      v: 1, urlname: got.urlname, date, at: got.at, followers, followings,
      totals: { followers: got.followers ? got.followers.total : followers.length, followings: got.followings ? got.followings.total : followings.length },
      complete,
      baseline: sameAccount ? (prev.baseline || prev.date) : date, // 比べ始めた日（この日より前の増減は分からない）
    };
    const daily = { followers: follow.totals.followers, followings: follow.totals.followings, mutual };
    return { follow, people: ppl, events, daily };
  }

  /** 増減の記録に足す（同じ id は1つ。古い順。上限を超えたら古いものから消す） */
  function addLog(log, events) {
    const have = new Set((log || []).map((e) => e.id));
    const out = [...(log || []), ...events.filter((e) => !have.has(e.id))];
    out.sort((a, b) => (a.date === b.date ? (a.at || '').localeCompare(b.at || '') : a.date.localeCompare(b.date)));
    return out.length > LOG_MAX ? out.slice(out.length - LOG_MAX) : out;
  }

  /** 人ごとの関係：'mutual'（相互）・'follower'（フォロワーだけ）・'following'（自分がフォローしているだけ）・'gone'（今はどちらでもない） */
  function relations(follow) {
    const fr = new Set((follow && follow.followers) || []), fg = new Set((follow && follow.followings) || []);
    const rel = new Map();
    for (const id of fr) rel.set(id, fg.has(id) ? 'mutual' : 'follower');
    for (const id of fg) if (!fr.has(id)) rel.set(id, 'following');
    return rel;
  }

  function counts(follow) {
    const rel = relations(follow);
    const c = { mutual: 0, follower: 0, following: 0 };
    for (const r of rel.values()) c[r]++;
    return { ...c, followers: ((follow && follow.followers) || []).length, followings: ((follow && follow.followings) || []).length };
  }

  return { TYPES, LOG_MAX, person, merge, addLog, relations, counts };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = PenFollowCalc;
