/* ============================================================
 * quick-collect.js — ひと目の画面のための「速い数字」（1.2.0。content script）
 *
 * note のダッシュボード（統計の画面）と同じ問い合わせで、全体の集計だけを読む。記事ごとの毎日の記録より先に読む。
 *  ・日ごと（直近28日）・週ごと（直近90日。note が週ごとで返す）・月ごと（直近365日）の3回
 *    1回に「期間の合計・インプレッション・PV・スキ・コメントの点・どこから読まれたか」をまとめて聞く
 *  ・直近に公開した20本（直近28日の数字）を1回
 *  ・いまの数字の比べる相手（1.2.1）：表示する3つの期間それぞれの「その前の同じ長さ」の合計（dashboardSummary だけ）を、まとめて1回
 *  ・マガジン（自分の一覧の公開情報。フォロワー数・記事数）は別に1日1回（readMagazines）
 * 2026/12/25 に本物で確かめた形：
 *  dashboardMetricChart の granularity は DAY・WEEK・MONTH。WEEK は最後の日で区切った7日ずつ（最初の週は途中から）。
 *  MONTH は最初の月が途中から（例 2025/12/26〜12/31）。どこから読まれたかの labels は日ごと（週の期間でも日ごと）は「12/5」、月は「2026/12」。
 *  series は上位10とその他（other）。
 * 問い合わせは content.js の gql（1秒以上あける・ログインの印の取り直し）・getJson を使う。読むだけ。
 * ============================================================ */
'use strict';

const PenQuickCollect = (() => {
  const FIELDS_REF = `ref: dashboardNoteReferrersChart(unit: $unit, date: $date, endDate: $endDate) { legend { name count } timeSeriesBarChart { labels data { label data } } }`;
  const periodQuery = (withRef) => `query PenQuick($unit: DashboardPeriodUnit!, $date: Datetime!, $endDate: Datetime) {
    summary: dashboardSummary(unit: $unit, date: $date, endDate: $endDate) { lastUpdatedAt metrics { impressionCount pageViewCount likeCount commentCount } }
    imp: dashboardMetricChart(unit: $unit, date: $date, endDate: $endDate, metric: IMPRESSION) { granularity points { startDate endDate value } }
    pv: dashboardMetricChart(unit: $unit, date: $date, endDate: $endDate, metric: PAGE_VIEW) { points { startDate endDate value } }
    like: dashboardMetricChart(unit: $unit, date: $date, endDate: $endDate, metric: LIKE) { points { startDate endDate value } }
    comment: dashboardMetricChart(unit: $unit, date: $date, endDate: $endDate, metric: COMMENT) { points { startDate endDate value } }
    ${withRef ? FIELDS_REF : ''}
  }`;
  const NOTES_QUERY = `query PenQuickNotes($unit: DashboardPeriodUnit!, $date: Datetime!, $first: Int!) {
    c: dashboardNoteListConnection(unit: $unit, date: $date, order: PUBLISHED_DATE_DESC, first: $first) {
      edges { node { note { title status publishedAt link { absoluteUrl } } metrics { impressionCount pageViewCount likeCount commentCount } } }
    }
  }`;

  const DAY = 864e5;
  const isoDay = (t) => new Date(t).toISOString().slice(0, 10);
  const addDays = (d, n) => isoDay(new Date(`${d}T00:00:00Z`).getTime() + n * DAY);
  const at0 = (d) => `${d}T00:00:00.000Z`;
  const okDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
  const n0 = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const keyOf = (url) => (String(url).match(/\/n\/(n[0-9a-z]+)/i) || [])[1] || '';
  const okUrl = (u) => (/^https:\/\/[^\s"'<>]+$/.test(String(u || '')) ? String(u) : '');

  /** 期間の変数（日付は日本時間の日付をそのまま。Pen の毎日の記録と同じ書き方） */
  const VARS = {
    day: (today) => ({ unit: 'LAST_28_DAYS', date: at0(addDays(today, -27)), endDate: null }),
    week: (today) => ({ unit: 'CUSTOM', date: at0(addDays(today, -89)), endDate: at0(today) }),
    month: (today) => ({ unit: 'LAST_365_DAYS', date: at0(addDays(today, -364)), endDate: null }),
  };

  /**
   * いまの数字が比べる期間（1.2.1）。画面に出す期間（quick-calc.js の rangeOf と同じ決め方）と、その前の同じ長さ
   *  日ごと：今日を含む28日、週ごと：今日を含む90日、月ごと：365日前の月の次の月の1日〜今日（グラフの12か月）
   */
  function rangeOf(kind, today) {
    if (kind === 'day') return { s: addDays(today, -27), e: today };
    if (kind === 'week') return { s: addDays(today, -89), e: today };
    const s0 = addDays(today, -364), y = +s0.slice(0, 4), m = +s0.slice(5, 7);
    return { s: new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10), e: today };
  }
  function prevOf(r) {
    const len = Math.round((Date.parse(`${r.e}T00:00:00Z`) - Date.parse(`${r.s}T00:00:00Z`)) / DAY) + 1;
    return { s: addDays(r.s, -len), e: addDays(r.s, -1) };
  }
  const PREV_QUERY = `query PenQuickPrev($d1: Datetime!, $e1: Datetime, $d2: Datetime!, $e2: Datetime, $d3: Datetime!, $e3: Datetime) {
    day: dashboardSummary(unit: CUSTOM, date: $d1, endDate: $e1) { metrics { impressionCount pageViewCount likeCount commentCount } }
    week: dashboardSummary(unit: CUSTOM, date: $d2, endDate: $e2) { metrics { impressionCount pageViewCount likeCount commentCount } }
    month: dashboardSummary(unit: CUSTOM, date: $d3, endDate: $e3) { metrics { impressionCount pageViewCount likeCount commentCount } }
  }`;
  async function readPrev(gql, today) {
    const rs = { day: prevOf(rangeOf('day', today)), week: prevOf(rangeOf('week', today)), month: prevOf(rangeOf('month', today)) };
    const v = { d1: at0(rs.day.s), e1: at0(rs.day.e), d2: at0(rs.week.s), e2: at0(rs.week.e), d3: at0(rs.month.s), e3: at0(rs.month.e) };
    const d = await gql(PREV_QUERY, v);
    const out = {};
    for (const k of ['day', 'week', 'month']) {
      const m = d && d[k] && d[k].metrics;
      if (!m) continue;
      out[k] = { s: rs[k].s, e: rs[k].e, imp: n0(m.impressionCount), pv: n0(m.pageViewCount), like: n0(m.likeCount), comment: n0(m.commentCount) };
    }
    return out;
  }

  /** note の答え → 記録の形（数字と日付だけ。名前は流入元の名前だけ） */
  function normalize(d) {
    if (!d || !d.imp || !Array.isArray(d.imp.points)) throw new Error('SHAPE：ダッシュボードの集計の形が想定と違いました');
    const points = d.imp.points.map((p) => ({ s: String(p.startDate || '').slice(0, 10), e: String(p.endDate || p.startDate || '').slice(0, 10) }));
    if (points.some((p) => !okDate(p.s) || !okDate(p.e))) throw new Error('SHAPE：ダッシュボードの集計の日付の形が想定と違いました');
    const byStart = (c) => { const m = new Map(((c && c.points) || []).map((p) => [String(p.startDate || '').slice(0, 10), n0(p.value)])); return points.map((p) => m.get(p.s) || 0); };
    let ref = null;
    const ts = d.ref && d.ref.timeSeriesBarChart;
    if (ts && Array.isArray(ts.labels)) {
      ref = {
        labels: ts.labels.map((l) => String(l).slice(0, 20)),
        series: (ts.data || []).map((s) => ({ name: String(s.label || '').slice(0, 100), data: (s.data || []).map(n0) })),
      };
    }
    const m = (d.summary && d.summary.metrics) || {};
    return {
      gran: String(d.imp.granularity || ''),
      points,
      imp: d.imp.points.map((p) => n0(p.value)), pv: byStart(d.pv), like: byStart(d.like), comment: byStart(d.comment),
      ref,
      summary: { imp: n0(m.impressionCount), pv: n0(m.pageViewCount), like: n0(m.likeCount), comment: n0(m.commentCount) },
      lastUpdatedAt: (d.summary && d.summary.lastUpdatedAt) || null,
    };
  }

  /**
   * 速い数字を読む（問い合わせ4回）。ctx：{ gql, today }
   * どこから読まれたかの項目を note が断ったら、それを外して聞き直す（ほかの数字は出せるように）
   */
  let noRef = false;
  async function collect({ gql, today }) {
    const out = { v: 1, at: new Date().toISOString(), today };
    for (const kind of ['day', 'week', 'month']) {
      let d;
      if (!noRef) {
        try { d = await gql(periodQuery(true), VARS[kind](today)); } catch (e) { if (!/Referrer|ref\b/i.test(String(e.message))) throw e; noRef = true; }
      }
      if (!d) d = await gql(periodQuery(false), VARS[kind](today));
      out[kind] = normalize(d);
      // ログインの印が古いと、一覧と同じく空で返るとみられる。記録しない（毎日の記録の側で印を取り直す。次に開いたときにもう一度読む）
      if (kind === 'day' && !out.day.points.length) throw new Error('EMPTY');
    }
    out.lastUpdatedAt = out.day.lastUpdatedAt;
    out.noRef = noRef;
    // 比べる相手の合計（読めなくても、ほかの数字は記録する。画面は「前の期間 –」）
    try { out.prev = await readPrev(gql, today); } catch (e) { if (String(e.message).includes('NOT_LOGGED_IN')) throw e; out.prev = {}; out.prevError = String(e.message).slice(0, 200); }
    const nd = await gql(NOTES_QUERY, { unit: 'LAST_28_DAYS', date: VARS.day(today).date, first: 20 });
    const edges = (nd && nd.c && nd.c.edges) || [];
    out.notes = edges.map((e) => {
      const n = (e && e.node) || {}, note = n.note || {}, m = n.metrics || {};
      const url = okUrl(note.link && note.link.absoluteUrl);
      return { key: keyOf(url), title: String(note.title || '').slice(0, 300), url, publishedAt: String(note.publishedAt || ''), status: String(note.status || ''), imp: n0(m.impressionCount), pv: n0(m.pageViewCount), like: n0(m.likeCount), comment: n0(m.commentCount) };
    });
    return out;
  }

  /**
   * 自分のマガジンの一覧（公開情報。自分が参加している、ほかの人のマガジンも入る）。ctx：{ getJson, me }
   * 1ページに数誌ずつ。isLastPage まで（多くても20ページ）
   */
  async function readMagazines({ getJson, me }) {
    const list = [];
    for (let page = 1; page <= 20; page++) {
      const j = await getJson(`/api/v2/creators/${encodeURIComponent(me.urlname)}/contents?kind=magazine&page=${page}`);
      const d = (j && j.data) || {};
      const cs = Array.isArray(d.contents) ? d.contents : [];
      for (const m of cs) {
        if (!m || !m.key) continue;
        const owner = String((m.user && m.user.urlname) || '');
        list.push({ key: String(m.key).slice(0, 40), name: String(m.name || '').slice(0, 200), followerCount: typeof m.followerCount === 'number' ? m.followerCount : null, noteCount: typeof m.noteCount === 'number' ? m.noteCount : null, owner, mine: owner.toLowerCase() === String(me.urlname).toLowerCase() });
      }
      if (!cs.length || d.isLastPage !== false) break;
    }
    const seen = new Set();
    return list.filter((m) => (seen.has(m.key) ? false : seen.add(m.key)));
  }

  return { collect, readMagazines, normalize, VARS, periodQuery, NOTES_QUERY, PREV_QUERY, rangeOf, prevOf, readPrev };
})();
if (typeof module !== 'undefined') module.exports = PenQuickCollect;
