/* ============================================================
 * quick-calc.js — ひと目の画面の計算（1.2.0）。画面にも note にも触らない（node でテストできる）
 *
 * 元にするもの
 *  ・kv 'quick'：note のダッシュボードの全体の集計（quick-collect.js が読む）
 *      { v, urlname, at, lastUpdatedAt, day, week, month, notes, noRef }
 *      day・week・month：{ gran, points:[{ s, e }], imp:[], pv:[], like:[], comment:[], ref:{ labels:[], series:[{ name, data:[] }] } | null, summary }
 *  ・Pen の毎日の記録（フォロワー数・公開日）
 * ============================================================ */
'use strict';

const PenQuickCalc = (() => {
  const DAY = 864e5;
  const toDate = (d) => new Date(`${d}T00:00:00Z`);
  const iso = (t) => new Date(t).toISOString().slice(0, 10);
  const addDays = (d, n) => iso(toDate(d).getTime() + n * DAY);
  const jstDay = (s) => { const t = new Date(s).getTime(); return Number.isNaN(t) ? '' : iso(t + 9 * 3600e3); };
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

  /* ---------- どこから読まれたか：note の名前 → 6つのまとまり ---------- */
  const REF_ORDER = ['note内', 'noteの通知', '参照元不明', 'X', '検索', 'その他'];
  const REF_KEY = { 'note内': 'note', 'noteの通知': 'notice', '参照元不明': 'none', X: 'x', '検索': 'search', 'その他': 'other' };
  /** 2026/12/25 に本物で見た名前：note.com・editor.note.com・notification・no referrer・X・Google・www.bing.com・search.yahoo.co.jp・duckduckgo.com・other ほか（上位10とその他） */
  function refBucket(name) {
    const n = String(name || '').trim().toLowerCase();
    if (n === 'note.com' || /(^|\.)note\.com$/.test(n)) return 'note内';
    if (n === 'notification') return 'noteの通知';
    if (n === 'no referrer') return '参照元不明';
    if (n === 'x' || n === 't.co' || n === 'x.com' || n === 'twitter.com' || n === 'mobile.twitter.com') return 'X';
    if (n === 'google' || /(^|\.)google\.[a-z.]+$/.test(n) || /(^|\.)bing\.com$/.test(n) || n === 'search.yahoo.co.jp' || n === 'search.yahoo.com' || n === 'yahoo' || /(^|\.)duckduckgo\.com$/.test(n) || n === 'ecosia.org' || n === 'www.ecosia.org') return '検索';
    return 'その他';
  }

  /** note のラベル（日ごと・週ごとは「12/5」、月ごとは「2026/12」）を、点の日付に合わせる */
  function refSeries(p, kind) {
    const out = {};
    for (const b of REF_ORDER) out[b] = p.points.map(() => 0);
    if (!p.ref || !Array.isArray(p.ref.labels)) return null;
    const labels = p.ref.labels.map(String);
    // ラベル → 何番目の点か
    const idxOf = new Map();
    if (kind === 'month') {
      p.points.forEach((pt, i) => idxOf.set(pt.s.slice(0, 7), i));
      labels.forEach((l, j) => { const m = /^(\d{4})\/(\d{1,2})$/.exec(l); if (m) { const k = `${m[1]}-${m[2].padStart(2, '0')}`; if (idxOf.has(k)) idxOf.set(`L${j}`, idxOf.get(k)); } });
    } else if (p.points.length) {
      // 期間の最初の日から最後の日までを並べ、「月/日」で引けるようにする（年をまたいでも同じ月日は出ない長さ）
      const first = p.points[0].s, last = p.points[p.points.length - 1].e;
      const byMd = new Map();
      for (let d = first; d <= last; d = addDays(d, 1)) byMd.set(`${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`, d);
      labels.forEach((l, j) => {
        const d = byMd.get(l.replace(/^0/, '').replace(/\/0/, '/'));
        if (!d) return;
        const i = p.points.findIndex((pt) => d >= pt.s && d <= pt.e);
        if (i >= 0) idxOf.set(`L${j}`, i);
      });
    }
    for (const s of p.ref.series || []) {
      const b = refBucket(s.name);
      (s.data || []).forEach((v, j) => { const i = idxOf.get(`L${j}`); if (i !== undefined) out[b][i] += num(v); });
    }
    return out;
  }

  /* ---------- Pen の記録から：フォロワーの増加・投稿数 ---------- */
  /** 区切り [s, e] のフォロワーの増加＝e までの最後の記録 − s の前の日までの最後の記録（どちらかが無ければ null） */
  function followerGains(snaps, points) {
    const list = (snaps || []).filter((x) => x && x.date && typeof x.followerCount === 'number').map((x) => ({ d: x.date, f: x.followerCount })).sort((a, b) => (a.d < b.d ? -1 : 1));
    const lastUpTo = (d) => { let r = null; for (const x of list) { if (x.d <= d) r = x; else break; } return r; };
    return points.map((pt) => {
      const end = lastUpTo(pt.e), before = lastUpTo(addDays(pt.s, -1));
      if (!end || !before || end.d < pt.s) return null;
      return end.f - before.f;
    });
  }
  /** 区切りごとに公開した記事の数（公開日は日本時間） */
  function postCounts(items, points) {
    const days = (items || []).map((i) => jstDay(i.publishedAt)).filter(Boolean);
    return points.map((pt) => days.filter((d) => d >= pt.s && d <= pt.e).length);
  }
  function cumulative(arr) { let t = 0; return arr.map((v) => (v == null ? null : (t += v))); }

  /* ---------- 期間の形 ---------- */
  const md = (d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
  /**
   * kind：'day'（28日）・'week'（13週）・'month'（12か月）
   * opts：{ today（日本時間の日付）, snaps（Pen の毎日の記録）, items（公開日を数える記事） }
   */
  function shape(p, kind, opts = {}) {
    if (!p || !Array.isArray(p.points) || !p.points.length) return null;
    const today = opts.today || '';
    let idx = p.points.map((_, i) => i);
    // 月ごと：始まりの月が途中から（例 12/26〜12/31）なら外して、12か月にする
    if (kind === 'month' && idx.length > 1 && p.points[0].s.slice(8) !== '01') idx = idx.slice(1);
    if (kind === 'month' && idx.length > 12) idx = idx.slice(-12);
    const pts = idx.map((i) => p.points[i]);
    const pick = (a) => idx.map((i) => num((a || [])[i]));
    const imp = pick(p.imp), pv = pick(p.pv), like = pick(p.like), comment = pick(p.comment);
    const refAll = refSeries(p, kind);
    const ref = refAll ? Object.fromEntries(REF_ORDER.map((b) => [b, idx.map((i) => refAll[b][i])])) : null;
    const partial = pts.map((pt, i) => (i === pts.length - 1 && today && pt.e >= today) || (kind === 'week' && daysIn(pt) < 7));
    const labels = pts.map((pt) => (kind === 'month' ? `${Number(pt.s.slice(5, 7))}月` : kind === 'week' ? `${md(pt.s)}週` : md(pt.s)));
    const followGain = followerGains(opts.snaps, pts);
    return {
      kind, labels, points: pts, partial,
      imp, pv, like, comment,
      ctr: pv.map((v, i) => (imp[i] ? v / imp[i] : null)),
      likeRate: like.map((v, i) => (pv[i] ? v / pv[i] : null)),
      likeCum: cumulative(like), commentCum: cumulative(comment),
      ref,
      followGain, followCum: followGain.some((g) => g != null) ? cumulative(followGain.map((g) => (g == null ? null : g))) : followGain,
      posts: postCounts(opts.items, pts),
    };
  }
  const daysIn = (pt) => Math.round((toDate(pt.e) - toDate(pt.s)) / DAY) + 1;

  /** note内の比率：最初の区切りと最後の区切り（PV の合計が0の区切りは飛ばす） */
  function noteShare(sh) {
    if (!sh || !sh.ref) return null;
    const tot = sh.points.map((_, i) => REF_ORDER.reduce((a, b) => a + sh.ref[b][i], 0));
    const at = (i) => (tot[i] ? sh.ref['note内'][i] / tot[i] : null);
    const first = tot.findIndex((t) => t > 0);
    let last = -1; for (let i = tot.length - 1; i >= 0; i--) if (tot[i] > 0) { last = i; break; }
    if (first < 0) return null;
    return { first: at(first), last: at(last), firstLabel: sh.labels[first], lastLabel: sh.labels[last] };
  }

  /* ---------- いまの数字（1.2.1：選んでいる期間と連動） ---------- */
  /** 画面に出す期間（quick-collect.js の rangeOf と同じ決め方）と、その前の同じ長さ */
  function rangeOf(kind, today) {
    if (kind === 'day') return { s: addDays(today, -27), e: today };
    if (kind === 'week') return { s: addDays(today, -89), e: today };
    const s0 = addDays(today, -364), y = +s0.slice(0, 4), m = +s0.slice(5, 7);
    return { s: new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10), e: today };
  }
  const daysOfRange = (r) => Math.round((toDate(r.e) - toDate(r.s)) / DAY) + 1;
  function prevOf(r) { const len = daysOfRange(r); return { s: addDays(r.s, -len), e: addDays(r.s, -1) }; }
  /** 期間の言い方（いまの数字の見出し・比べる相手） */
  function rangeLabel(kind, r) {
    if (kind === 'day') return { cur: '直近28日', prev: '前の28日' };
    if (kind === 'week') return { cur: '直近13週', prev: '前の13週' };
    return { cur: `直近12か月（${Number(r.s.slice(5, 7))}月〜）`, prev: '前の同じ期間' };
  }
  /**
   * 選んでいる期間の合計と、その前の同じ長さの合計（note の集計。今日の分は途中）。フォロワーは Pen の記録から
   * quick：kv 'quick'、kind：'day'・'week'・'month'、snaps：Pen の毎日の記録、today：日本時間の日付（無ければ quick.today）
   * 前の期間の合計は quick.prev[kind]（期間が今の画面の前の期間と同じときだけ使う）
   */
  function kpis(quick, kind, snaps, today) {
    const out = { kind };
    const td = today || (quick && quick.today) || '';
    const p = quick && quick[kind];
    if (td && p && Array.isArray(p.points) && p.points.length) {
      const sh = shape(p, kind, { today: td });
      const r = { s: sh.points[0].s, e: sh.points[sh.points.length - 1].e };
      const pr = prevOf(r);
      const pv = quick.prev && quick.prev[kind];
      const prevOk = !!pv && pv.s === pr.s && pv.e === pr.e;
      Object.assign(out, { range: r, prevRange: pr, label: rangeLabel(kind, r) });
      for (const k of ['pv', 'imp', 'like', 'comment']) out[k] = { cur: sh[k].reduce((s, v) => s + num(v), 0), prev: prevOk ? num(pv[k]) : null };
      const fg = followerGains(snaps, [r, pr]);
      out.follower = { cur: fg[0], prev: fg[1] };
      // 期間の始まりより前の記録が無いとき（使い始めて日が浅い）は、期間の中のいちばん古い記録からの増え方（since にその日）
      if (fg[0] == null) {
        const inR = (snaps || []).filter((x) => x && typeof x.followerCount === 'number' && x.date >= r.s && x.date <= r.e).sort((a, b) => (a.date < b.date ? -1 : 1));
        if (inR.length >= 2) out.follower = { cur: inR[inR.length - 1].followerCount - inR[0].followerCount, prev: null, since: inR[0].date };
      }
    }
    const withF = (snaps || []).filter((x) => x && typeof x.followerCount === 'number').sort((a, b) => (a.date < b.date ? -1 : 1));
    out.followerNow = withF.length ? withF[withF.length - 1].followerCount : null;
    return out;
  }

  /* ---------- 直近に公開した20本 ---------- */
  function median(arr) {
    const a = arr.filter((v) => v != null && Number.isFinite(v)).sort((x, y) => x - y);
    if (!a.length) return null;
    const h = Math.floor(a.length / 2);
    return a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2;
  }
  function notesTable(notes) {
    const rows = (notes || []).map((n) => ({ ...n, ctr: n.imp ? n.pv / n.imp : null }));
    return {
      rows,
      maxImp: Math.max(0, ...rows.map((r) => r.imp || 0)),
      maxCtr: Math.max(0, ...rows.map((r) => r.ctr || 0)),
      medianCtr: median(rows.map((r) => r.ctr)),
    };
  }

  /** 保存してある quick が今の「記録するアカウント」のものか */
  const ownedBy = (quick, urlname) => !!quick && !!urlname && String(quick.urlname || '').toLowerCase() === String(urlname).toLowerCase();

  return { REF_ORDER, REF_KEY, refBucket, refSeries, followerGains, postCounts, cumulative, shape, noteShare, rangeOf, prevOf, rangeLabel, kpis, median, notesTable, ownedBy, addDays, jstDay };
})();
if (typeof module !== 'undefined') module.exports = PenQuickCalc;
