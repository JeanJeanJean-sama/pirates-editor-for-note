// ストアのスクリーンショット用：「ひと目で見る」と「つながり」のにせのデータ（v1.2.0）
//   tools/store-shots.mjs が makeStoreData のあとで addExtra(data, { today }) を呼ぶ。
// 架空の書き手「見本のクリエイター」（@sample_writer）と、架空の読み手たち（sample_reader_001 …）。実在の人は使わない。
// ひと目の数字は、毎日の記録（snapshots）の日ごとの差から作るので、下の「くわしく」と合う。

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const addDays = (d, n) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
const tsAt = (d, hm) => new Date(Date.parse(`${d}T${hm}:00+09:00`)).toISOString();

/** 架空の読み手の名前 */
const NAMES = ['月見うさぎ', '旅するパン屋', 'こもれび日記', 'ゆるりと読書', 'しおり舎', '夜更かしの栞', '朝焼けノート', '坂の上の灯', '小さな庭師', '紙ひこうき',
  '雨音カフェ', '星のしっぽ', '青い万年筆', '木曜日の猫', '北の窓辺', '金木犀の手紙', '港の郵便屋', '白いマグカップ', '雲の観測手', '風の便り',
  '夕凪書房', '黒猫の足あと', '線路沿いの花', 'となりの本棚', '夏みかん', 'ひだまり手帖', '空色インク', '三日月堂', '冬の台所', '散歩の途中',
  '湯気とことば', 'ねむれる森', '灯台の見える町', '水彩の午後', '海辺の読書家', 'くるみ文庫', 'ことりの止まり木', '夜明けのパン工房', '珈琲と付箋', '春の野原'];
const COLORS = ['#e57373', '#f06292', '#ba68c8', '#7986cb', '#4fc3f7', '#4db6ac', '#81c784', '#dce775', '#ffb74d', '#a1887f', '#90a4ae', '#64b5f6'];
/** アイコンの置き場所（撮るときに store-shots.mjs が丸い絵を返す。本物には問い合わせない） */
export const ICON_BASE = 'https://assets.st-note.com/fake-store-icons/';
export function iconSvg(name) {
  const m = /(\d+)\.svg$/.exec(name); const i = m ? Number(m[1]) : 0;
  const c = i === 999 ? '#3a7df6' : COLORS[i % COLORS.length], ch = i === 999 ? '見' : (NAMES[i % NAMES.length] || '?').slice(0, 1);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96"><rect width="96" height="96" fill="${c}"/><text x="48" y="62" font-size="44" text-anchor="middle" fill="#fff" font-family="Noto Sans CJK JP,sans-serif" font-weight="700">${ch}</text></svg>`;
}

export function addExtra(data, { today, seed = 20261225 } = {}) {
  const R = rng(seed);
  const { snapshots, articles, kv } = data;
  const me = kv.me.urlname;

  /* ---------- ひと目で見る（kv quick・magazines） ---------- */
  const byDate = new Map(snapshots.map((s) => [s.date, s.totals]));
  const dates = snapshots.map((s) => s.date).sort();
  // 日ごとの増えた数（記録のない日は前後の差を日数で分ける）
  const inc = new Map();
  for (let i = 1; i < dates.length; i++) {
    const a = byDate.get(dates[i - 1]), b = byDate.get(dates[i]);
    const gap = Math.round((Date.parse(dates[i]) - Date.parse(dates[i - 1])) / 864e5);
    for (let g = 0; g < gap; g++) {
      const d = addDays(dates[i - 1], g + 1);
      inc.set(d, Object.fromEntries(['imp', 'pv', 'like', 'comment'].map((k) => [k, Math.max(0, Math.round((b[k] - a[k]) / gap))])));
    }
  }
  // 今日の記録は朝の途中（0.42日分）なので、撮る画面では1日分に直して、直近7日が小さく見えすぎないようにする
  if (inc.has(today)) inc.set(today, Object.fromEntries(Object.entries(inc.get(today)).map(([k, v]) => [k, Math.round(v / 0.42)])));
  const sum = (s, e, k) => { let t = 0; for (let d = s; d <= e; d = addDays(d, 1)) t += (inc.get(d) || {})[k] || 0; return t; };
  const REFS = [['note.com', 0.66], ['Google', 0.14], ['no referrer', 0.1], ['X', 0.05], ['notification', 0.02], ['search.yahoo.co.jp', 0.02]];
  const refDay = (d) => { const pv = sum(d, d, 'pv'); const out = {}; let left = pv; for (const [n, r] of REFS) { const v = Math.max(0, Math.round(pv * r * (0.8 + R() * 0.4))); out[n] = Math.min(v, left); left -= out[n]; } out.other = left; return out; };
  const period = (pts, gran, labels) => {
    const names = [...REFS.map((x) => x[0]), 'other'];
    const ref = { labels: labels.map((l) => l.label), series: names.map((n) => ({ name: n, data: labels.map((l) => l.days.reduce((t, d) => t + (refByDay.get(d) || {})[n] || 0, 0)) })) };
    return { gran, points: pts, imp: pts.map((p) => sum(p.s, p.e, 'imp')), pv: pts.map((p) => sum(p.s, p.e, 'pv')), like: pts.map((p) => sum(p.s, p.e, 'like')), comment: pts.map((p) => sum(p.s, p.e, 'comment')), ref, summary: {}, lastUpdatedAt: tsAt(today, '10:00') };
  };
  const refByDay = new Map(); for (let d = addDays(today, -364); d <= today; d = addDays(d, 1)) refByDay.set(d, refDay(d));
  const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
  const dayPts = []; for (let d = addDays(today, -27); d <= today; d = addDays(d, 1)) dayPts.push({ s: d, e: d });
  const wkPts = []; const ws = addDays(today, -89); for (let e = today; e >= ws; e = addDays(e, -7)) { const s = addDays(e, -6) < ws ? ws : addDays(e, -6); wkPts.unshift({ s, e }); }
  const daysOf = (s, e) => { const o = []; for (let d = s; d <= e; d = addDays(d, 1)) o.push(d); return o; };
  const moPts = []; for (let s = addDays(today, -364); s <= today;) { const y = +s.slice(0, 4), m = +s.slice(5, 7); const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); moPts.push({ s, e: last > today ? today : last }); s = addDays(last, 1); }
  const quick = {
    v: 1, urlname: me, at: tsAt(today, '10:12'), today, lastUpdatedAt: tsAt(today, '10:00'), noRef: false,
    day: period(dayPts, 'DAY', dayPts.map((p) => ({ label: md(p.s), days: [p.s] }))),
    week: period(wkPts, 'WEEK', daysOf(ws, today).map((d) => ({ label: md(d), days: [d] }))),
    month: period(moPts, 'MONTH', moPts.map((p) => ({ label: `${+p.s.slice(0, 4)}/${+p.s.slice(5, 7)}`, days: daysOf(p.s, p.e) }))),
  };
  // 直近に公開した20本（直近28日の数字）
  const last = snapshots[snapshots.length - 1], from = snapshots.find((s) => s.date >= addDays(today, -28)) || snapshots[0];
  const rowOf = (s, key) => { const r = s.rows.find((x) => x[0] === key); return r ? { imp: r[1], pv: r[2], like: r[3], comment: r[4] } : { imp: 0, pv: 0, like: 0, comment: 0 }; };
  quick.notes = articles.filter((a) => a.publishedAt.slice(0, 10) <= today).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, 20).map((a) => {
    const n = rowOf(last, a.key), o = rowOf(from, a.key);
    return { key: a.key, title: a.title, url: a.url, publishedAt: a.publishedAt, status: 'PUBLISHED', imp: n.imp - o.imp, pv: n.pv - o.pv, like: n.like - o.like, comment: n.comment - o.comment };
  });
  const magazines = { urlname: me, date: today, at: tsAt(today, '10:13'), list: [
    { key: 'mfake1', name: '短編小説と詩', followerCount: 42, noteCount: 31, owner: me, mine: true },
    { key: 'mfake2', name: '連載「小さな町の本屋さん」', followerCount: 27, noteCount: 5, owner: me, mine: true },
    { key: 'mfake3', name: '書くことの道具箱', followerCount: 18, noteCount: 24, owner: me, mine: true },
    { key: 'mfake4', name: 'みんなで作る読書の記録', followerCount: 64, noteCount: 312, owner: 'sample_reader_002', mine: false },
    { key: 'mfake5', name: '暮らしのエッセイ', followerCount: 9, noteCount: 19, owner: me, mine: true },
    { key: 'mfake6', name: 'あとで読む', followerCount: 0, noteCount: 48, owner: me, mine: true },
  ] };

  /* ---------- つながり（follow・followPeople・followLog・followDaily・relArticles・relPeople・myIcon） ---------- */
  const fNow = last.followerCount;
  const N = NAMES.length;
  const people = {}, relPeople = {};
  const base = addDays(today, -60);
  // 読み手：0〜39 は名前つき（よく来る人ほど番号が小さい）、40〜 は数だけ
  const total = fNow + 60;
  const ids = []; for (let i = 0; i < total; i++) ids.push(String(70000 + i));
  for (let i = 0; i < total; i++) {
    const id = ids[i], urlname = `sample_reader_${String(i + 1).padStart(3, '0')}`;
    const nickname = i < N ? NAMES[i] : `読み手${i + 1}`;
    people[id] = { id, urlname, nickname, img: `${ICON_BASE}${i}.svg`, followerCount: Math.round(30 + R() * 900), followingCount: Math.round(20 + R() * 400), hasNote: true, withdrawal: false, firstSeen: base, lastSeen: today };
  }
  const followers = ids.slice(0, fNow), followings = [...ids.slice(0, 70), ...ids.slice(fNow, fNow + 40)];
  // できごと：直近60日に加わった・外れた人
  const followLog = [];
  const types = [];
  for (let i = 0; i < 26; i++) types.push(['followed', ids[Math.floor(R() * fNow)]]);
  for (let i = 0; i < 6; i++) types.push(['unfollowed', ids[fNow + 40 + i]]);
  for (let i = 0; i < 8; i++) types.push(['follow', ids[fNow + i]]);
  types.forEach(([t, id], j) => { const d = addDays(today, -Math.floor(R() * 58) - 1); followLog.push({ id: `${d}:${t}:${id}`, date: d, at: Date.parse(tsAt(d, '09:30')), type: t, person: id }); });
  followLog.sort((a, b) => a.date.localeCompare(b.date));
  const followDaily = {};
  for (let d = base, f = fNow - 22, g = followings.length - 6; d <= today; d = addDays(d, 1)) { if (R() < 0.45) f++; if (R() < 0.1) g++; followDaily[d] = { followers: Math.min(f, fNow), followings: Math.min(g, followings.length), mutual: 70 }; }
  followDaily[today] = { followers: fNow, followings: followings.length, mutual: 70 };
  const follow = { v: 1, urlname: me, date: today, at: Date.parse(tsAt(today, '10:14')), followers, followings, totals: { followers: fNow, followings: followings.length }, complete: { followers: true, followings: true }, baseline: base };
  // スキ・コメント：最近の50本。番号の小さい読み手ほどよく来る
  const relArticles = {};
  const recent = articles.filter((a) => a.publishedAt.slice(0, 10) <= today).sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, 50);
  for (const a of recent) {
    const pub = a.publishedAt.slice(0, 10);
    const r = rowOf(last, a.key);
    const likers = [], commenters = [], seen = new Set();
    const nl = Math.min(r.like, 60);
    for (let t = 0; t < nl * 3 && likers.length < nl; t++) {
      const i = Math.floor(Math.pow(R(), 2.2) * total); if (seen.has(i)) continue; seen.add(i);
      const d = addDays(pub, Math.floor(Math.pow(R(), 3) * 10)); if (d > today) continue;
      likers.push({ id: `sample_reader_${String(i + 1).padStart(3, '0')}`, at: tsAt(d, `${String(8 + Math.floor(R() * 14)).padStart(2, '0')}:${String(Math.floor(R() * 60)).padStart(2, '0')}`) });
    }
    const nc = Math.min(r.comment, 8);
    for (let t = 0; t < nc; t++) { const i = Math.floor(Math.pow(R(), 2.5) * 40); const d = addDays(pub, Math.floor(R() * 4)); if (d > today) continue; commenters.push({ id: `sample_reader_${String(i + 1).padStart(3, '0')}`, at: tsAt(d, '21:00') }); }
    relArticles[a.key] = { v: 2, like: r.like, comment: r.comment, anon: Math.max(0, r.like - likers.length - 0), likers, commenters, complete: true, readAt: Date.parse(tsAt(today, '10:15')) };
  }
  for (const [id, p] of Object.entries(people)) relPeople[p.urlname.toLowerCase()] = { urlname: p.urlname, nickname: p.nickname, img: p.img, nid: id, firstSeen: addDays(today, -120), lastSeen: today };
  const myIcon = { urlname: me, img: `${ICON_BASE}999.svg`, at: tsAt(today, '10:14') };

  Object.assign(kv, { quick, magazines, follow, followPeople: people, followLog, followDaily, relArticles, relPeople, myIcon });
  kv.settings = { ...kv.settings, followRecord: true, quickRecord: true, quickPeriod: 'day' };
  return data;
}
