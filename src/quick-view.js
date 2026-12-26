/* ============================================================
 * quick-view.js — 概要の上半分「ひと目で見る」（1.2.0。拡張機能版だけ）
 *  ・いまの数字（直近7日と前の7日）
 *  ・日ごと（28日）・週ごと（13週）・月ごと（12か月）の切り替え（読み込んである数字から描く。通信なし）
 *  ・2列のグラフのカード：クリック数とクリック率・表示回数・どこから読まれたか・スキ率・フォロワー・スキ・コメント・投稿数
 *  ・直近に公開した20本・マガジンごとのフォロワー
 * 数字は note のダッシュボードの全体の集計（kv 'quick'）。フォロワーと投稿数は、この拡張機能の毎日の記録から。
 * グラフは自分で描く SVG（よその部品は使わない）。色は設定の色（--c-pv など）に合わせる
 * ============================================================ */
'use strict';

const PenQuickView = (() => {
  const C = PenQuickCalc;
  const Q = { quick: null, mags: null, account: '', lastAt: '', timer: null, period: null };
  const KINDS = [['day', '日ごと（28日）', '日ごと'], ['week', '週ごと（13週）', '週ごと'], ['month', '月ごと（12か月）', '月ごと']];
  const box = () => document.getElementById('quickBox');
  const pctS = (v, d = 1) => (v == null || !Number.isFinite(v) ? '–' : `${(v * 100).toFixed(d)}%`);
  const shortN = (v) => { const a = Math.abs(v); return a >= 1e6 ? `${+(v / 1e6).toFixed(1)}M` : a >= 1e4 ? `${+(v / 1e3).toFixed(a >= 1e5 ? 0 : 1)}k` : fmt(Math.round(v)); };
  const todayJst = () => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10);

  async function load() {
    const [quick, mags, acc] = await Promise.all([NDB.kvGet('quick', null), NDB.kvGet('magazines', null), NDB.kvGet('recordAccount', null)]);
    Q.account = acc ? acc.urlname : (S.me && S.me.urlname) || '';
    Q.quick = C.ownedBy(quick, Q.account) ? quick : null;
    Q.mags = mags && C.ownedBy(mags, Q.account) ? mags : null;
    Q.lastAt = quick ? quick.at : '';
  }

  /* ---------- グラフ ---------- */
  const W = 520, H = 230, L = 48, R = 46, T = 12, B = 46;
  /** int：数（人・本・回）の目盛りは整数だけ */
  function ticks(min, max, n = 4, int = false) {
    if (min === max) max = min + 1;
    const raw = (max - min) / n, mag = 10 ** Math.floor(Math.log10(raw));
    let step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw);
    if (int) step = Math.max(1, Math.round(step) === step ? step : Math.ceil(step));
    const out = []; for (let v = Math.floor(min / step) * step; v <= Math.ceil(max / step) * step + step / 2; v += step) out.push(+v.toFixed(10));
    return out;
  }
  /**
   * 棒（積み上げも）と線を1つの図に描く。
   * spec：{ labels, partial, bars:[{ name, cls, values }], stacked, line:{ name, cls, values, pct }, lineRight（線を右の目盛りで） }
   */
  function combo(spec) {
    const n = spec.labels.length;
    const iw = W - L - R, ih = H - T - B, bw = iw / n;
    const xc = (i) => L + bw * (i + 0.5);
    let svg = '';
    // 棒の目盛り
    const bars = spec.bars || [];
    let bMin = 0, bMax = 0;
    if (bars.length) {
      for (let i = 0; i < n; i++) {
        if (spec.stacked) { const s = bars.reduce((a, b) => a + (b.values[i] || 0), 0); bMax = Math.max(bMax, s); }
        else for (const b of bars) { const v = b.values[i]; if (v != null) { bMax = Math.max(bMax, v); bMin = Math.min(bMin, v); } }
      }
    }
    const line = spec.line;
    const lv = line ? line.values.filter((v) => v != null && Number.isFinite(v)) : [];
    const leftIsLine = line && !bars.length;
    const lt = line && lv.length ? ticks(Math.min(0, ...lv), Math.max(...lv), 4, !line.pct) : null;
    const bt = bars.length ? ticks(bMin, bMax, 4, true) : null;
    const yOf = (tk) => { const lo = tk[0], hi = tk[tk.length - 1]; return (v) => T + ih - ((v - lo) / (hi - lo || 1)) * ih; };
    const yb = bt ? yOf(bt) : null, yl = lt ? yOf(lt) : null;
    const fmtLine = (v) => (line && line.pct ? `${+(v * 100).toFixed(1)}%` : shortN(v));
    const leftT = bt || lt, leftY = bt ? yb : yl, leftF = bt ? shortN : fmtLine;
    if (leftT) svg += leftT.map((t) => `<line class="q-grid-l" x1="${L}" x2="${W - R}" y1="${leftY(t)}" y2="${leftY(t)}"/><text class="q-tick" x="${L - 6}" y="${leftY(t) + 4}" text-anchor="end">${esc(leftF(t))}</text>`).join('');
    if (bt && lt && !leftIsLine) svg += lt.map((t) => `<text class="q-tick" x="${W - R + 6}" y="${yl(t) + 4}">${esc(fmtLine(t))}</text>`).join('');
    if (bt && bMin < 0) svg += `<line class="q-zero" x1="${L}" x2="${W - R}" y1="${yb(0)}" y2="${yb(0)}"/>`;
    // 棒
    const gap = Math.min(4, bw * 0.25), w = Math.max(1, bw - gap);
    for (let i = 0; i < n; i++) {
      const part = spec.partial && spec.partial[i] ? ' part' : '';
      if (spec.stacked) {
        let acc = 0;
        for (const b of bars) { const v = b.values[i] || 0; if (!v) continue; const y1 = yb(acc), y2 = yb(acc + v); svg += `<rect class="q-bar ${b.cls}${part}" x="${xc(i) - w / 2}" y="${y2}" width="${w}" height="${Math.max(0, y1 - y2)}"/>`; acc += v; }
      } else {
        const k = bars.length, sw = w / Math.max(1, k);
        bars.forEach((b, j) => { const v = b.values[i]; if (v == null) return; const y0 = yb(0), y1 = yb(v); svg += `<rect class="q-bar ${b.cls}${part}" x="${xc(i) - w / 2 + sw * j}" y="${Math.min(y0, y1)}" width="${sw}" height="${Math.max(v ? 1 : 0, Math.abs(y0 - y1))}"/>`; });
      }
    }
    // 線（記録の無い所は切る）
    if (line && lt) {
      let d = '', pen = false;
      line.values.forEach((v, i) => { if (v == null || !Number.isFinite(v)) { pen = false; return; } d += `${pen ? 'L' : 'M'}${xc(i).toFixed(1)},${yl(v).toFixed(1)}`; pen = true; });
      svg += `<path class="q-line ${line.cls}" d="${d}"/>`;
      if (n <= 31) svg += line.values.map((v, i) => (v == null || !Number.isFinite(v) ? '' : `<circle class="q-pt ${line.cls}${spec.partial && spec.partial[i] ? ' part' : ''}" cx="${xc(i)}" cy="${yl(v)}" r="2.6"/>`)).join('');
    }
    // 日付（混むときは間引く）
    const every = Math.ceil(n / (bw > 30 ? n : 10));
    spec.labels.forEach((lb, i) => { if (i % every && i !== n - 1) return; svg += `<text class="q-tick" transform="translate(${xc(i)},${H - B + 14}) rotate(-40)" text-anchor="end">${esc(lb)}</text>`; });
    // 指したときの中身（title）
    for (let i = 0; i < n; i++) {
      const rows = [spec.labels[i] + (spec.partial && spec.partial[i] ? '（途中）' : '')];
      for (const b of bars) rows.push(`${b.name} ${b.values[i] == null ? '–' : fmt(b.values[i])}`);
      if (line) rows.push(`${line.name} ${line.values[i] == null ? '–' : line.pct ? pctS(line.values[i]) : fmt(line.values[i])}`);
      svg += `<rect class="q-hit" x="${L + bw * i}" y="${T}" width="${bw}" height="${ih}"><title>${esc(rows.join('\n'))}</title></rect>`;
    }
    return `<svg class="q-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(spec.aria || '')}">${svg}</svg>`;
  }
  const legend = (items) => `<div class="q-legend">${items.map(([cls, name, kind]) => `<span><i class="q-sw ${cls}${kind === 'line' ? ' line' : ''}"></i>${esc(name)}</span>`).join('')}</div>`;
  const card = (badge, title, body, note) => `<div class="q-card"><h3><span class="q-badge">${esc(badge)}</span>${esc(title)}</h3>${body}${note ? `<p class="q-note">${note}</p>` : ''}</div>`;
  const noData = (text) => `<div class="q-nodata">${esc(text)}</div>`;

  /* ---------- 描く ---------- */
  /** いまの数字（1.2.1：選んでいる期間＝日ごと28日・週ごと13週・月ごと12か月と、その前の同じ長さ） */
  function kpiHtml(kind) {
    const q = Q.quick;
    const k = C.kpis(q, kind, S.snapshots || [], todayJst());
    const L = k.label || { cur: '–', prev: '前の期間' };
    const delta = (x) => (x == null ? '–' : x > 0 ? `+${fmt(x)}` : x < 0 ? `−${fmt(-x)}` : '±0');
    const cls = (a, b) => (a == null || b == null ? '' : a > b ? 'up' : a < b ? 'down' : '');
    const tile = (label, big, sub) => `<div class="q-kpi"><div class="label">${label}</div><div class="value">${big}</div><div class="delta">${sub}</div></div>`;
    const m = (key, label) => { const v = k[key]; return v ? tile(`${label}（${esc(L.cur)}）`, fmt(v.cur), v.prev == null ? `${esc(L.prev)} –` : `${esc(L.prev)} ${fmt(v.prev)}　<b class="${cls(v.cur, v.prev)}">差 ${delta(v.cur - v.prev)}</b>`) : tile(label, '–', ''); };
    const f = k.follower || {};
    const fTitle = k.prevRange ? ` title="${esc(`${L.prev}＝${k.prevRange.s}〜${k.prevRange.e}`)}"` : '';
    return [
      tile('フォロワー', k.followerNow == null ? '–' : `${fmt(k.followerNow)}人`, f.cur == null ? 'この拡張機能の記録が2日分たまると、増え方が出ます'
        : f.since ? `${esc(L.cur)} <b class="${cls(f.cur, 0)}">${delta(f.cur)}</b>（記録を始めた ${Number(f.since.slice(5, 7))}/${Number(f.since.slice(8, 10))} から）`
        : `<span${fTitle}>${esc(L.cur)} <b class="${cls(f.cur, f.prev)}">${delta(f.cur)}</b>　${esc(L.prev)} ${delta(f.prev)}</span>`),
      m('pv', 'ページビュー'), m('like', 'スキ'), m('comment', 'コメント'),
    ].join('');
  }

  function gridHtml(kind) {
    const q = Q.quick;
    const latest = typeof PenData !== 'undefined' && PenData.latest ? PenData.latest() : null;
    const items = latest && latest.items && latest.items.length ? latest.items : (q.notes || []);
    const sh = C.shape(q[kind], kind, { today: todayJst(), snaps: S.snapshots || [], items });
    if (!sh) return noData('この期間の数字がありません');
    const badge = KINDS.find((x) => x[0] === kind)[2];
    const base = { labels: sh.labels, partial: sh.partial };
    const out = [];
    out.push(card(badge, 'クリック数とクリック率', legend([['q-pv', 'クリック数（ページビュー）'], ['q-rate', 'クリック率', 'line']]) + combo({ ...base, aria: 'クリック数とクリック率', bars: [{ name: 'クリック数', cls: 'q-pv', values: sh.pv }], line: { name: 'クリック率', cls: 'q-rate', values: sh.ctr, pct: true } }), '棒＝クリック数（＝ページビュー・左の目盛り）、線＝クリック率（クリック数÷インプレッション・右の目盛り）。'));
    out.push(card(badge, '表示回数（インプレッション）', legend([['q-imp', 'インプレッション（記事が表示された回数）']]) + combo({ ...base, aria: '表示回数', bars: [{ name: 'インプレッション', cls: 'q-imp', values: sh.imp }] }), 'noteが記事を何回見せたか。'));
    if (sh.ref) {
      const share = C.noteShare(sh);
      const bars = C.REF_ORDER.map((b) => ({ name: b, cls: `q-r-${C.REF_KEY[b]}`, values: sh.ref[b] }));
      out.push(card(badge, 'どこから読まれたか（ページビュー）', legend(bars.map((b) => [b.cls, b.name])) + combo({ ...base, aria: 'どこから読まれたか', bars, stacked: true }), `${share ? `note内の比率は ${esc(share.firstLabel)} ${pctS(share.first, 0)} → ${esc(share.lastLabel)} ${pctS(share.last, 0)}。` : ''}「検索」は Google・Bing・Yahoo!・DuckDuckGo などの合計。`));
    } else out.push(card(badge, 'どこから読まれたか（ページビュー）', noData('noteから、どこから読まれたかの数字を読めませんでした')));
    out.push(card(badge, '読んだ人の反応', legend([['q-like', 'スキ率', 'line']]) + combo({ ...base, aria: 'スキ率', line: { name: 'スキ率', cls: 'q-like', values: sh.likeRate, pct: true } }), 'スキ率＝スキ÷ページビュー。'));
    const hasF = sh.followGain.some((g) => g != null);
    out.push(card(badge, 'フォロワーの増加と累計', hasF ? legend([['q-follower', '増えた数'], ['q-follower', '表示している期間の中での累計', 'line']]) + combo({ ...base, aria: 'フォロワーの増加', bars: [{ name: '増えた数', cls: 'q-follower', values: sh.followGain }], line: { name: '期間の中の累計', cls: 'q-follower', values: sh.followCum } }) : noData('この期間のフォロワー数の記録がまだありません'), 'noteにはフォロワー数の履歴が無いので、この拡張機能が毎日記録した数から出します。記録の無い区切りは空きます。'));
    out.push(card(badge, 'スキの増加と累計', legend([['q-like', 'スキの増えた数'], ['q-like', '表示している期間の中での累計', 'line']]) + combo({ ...base, aria: 'スキの増加', bars: [{ name: 'スキ', cls: 'q-like', values: sh.like }], line: { name: '期間の中の累計', cls: 'q-like', values: sh.likeCum } }), '棒＝その区切りで増えたスキ（左）、線＝表示している期間の中での累計（右）。'));
    out.push(card(badge, 'コメントの増加と累計', legend([['q-comment', 'コメントの増えた数'], ['q-comment', '表示している期間の中での累計', 'line']]) + combo({ ...base, aria: 'コメントの増加', bars: [{ name: 'コメント', cls: 'q-comment', values: sh.comment }], line: { name: '期間の中の累計', cls: 'q-comment', values: sh.commentCum } }), '棒＝その区切りで増えたコメント（左）、線＝表示している期間の中での累計（右）。'));
    out.push(card(badge, '投稿数とフォロワーの増加', legend([['q-posts', '投稿数'], ['q-follower', 'フォロワーの増えた数', 'line']]) + combo({ ...base, aria: '投稿数とフォロワーの増加', bars: [{ name: '投稿数', cls: 'q-posts', values: sh.posts }], line: hasF ? { name: 'フォロワーの増えた数', cls: 'q-follower', values: sh.followGain } : null }), `棒＝その区切りに公開した記事の数（左）、線＝フォロワーの増えた数（右・記録がある区切りだけ）。`));
    return out.join('');
  }

  function notesHtml() {
    const t = C.notesTable(Q.quick.notes);
    if (!t.rows.length) return '';
    const bar = (v, max, cls) => `<span class="q-mbar"><i class="${cls}" style="width:${max ? Math.max(2, (v / max) * 100).toFixed(1) : 0}%"></i></span>`;
    const medX = t.maxCtr && t.medianCtr != null ? (t.medianCtr / t.maxCtr) * 100 : null;
    const rows = t.rows.map((r) => `<tr><td class="q-d">${esc(((d) => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : '–'))(C.jstDay(r.publishedAt)))}</td>
      <td class="q-t"><a ${hrefAttr(r.url)} target="_blank" rel="noopener" title="${esc(r.title)}">${esc(r.title || '（題名なし）')}</a></td>
      <td class="q-n">${bar(r.imp, t.maxImp, 'q-imp')}${fmt(r.imp)}</td><td class="q-n">${fmt(r.pv)}</td>
      <td class="q-n"><span class="q-mbar">${r.ctr == null ? '' : `<i class="q-pv" style="width:${t.maxCtr ? Math.max(2, (r.ctr / t.maxCtr) * 100).toFixed(1) : 0}%"></i>`}${medX == null ? '' : `<b class="q-med" style="left:${medX.toFixed(1)}%"></b>`}</span><b>${pctS(r.ctr)}</b></td>
      <td class="q-n">${fmt(r.like)}</td><td class="q-n">${fmt(r.comment)}</td></tr>`).join('');
    return `<div class="card q-table-card" id="quickNotesCard"><div class="card-head"><h2><span class="q-badge">28日</span>直近に公開した${t.rows.length}本 <span class="meta">過去28日の数字・縦の線は${t.rows.length}本のクリック率の中央値 ${pctS(t.medianCtr)}</span></h2></div>
      <div class="q-scroll"><table class="q-table"><thead><tr><th>公開</th><th>タイトル</th><th>インプレッション</th><th>クリック数</th><th>クリック率</th><th>スキ</th><th>コメント</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="q-note">横の棒は${t.rows.length}本の中でいちばん大きい記事を満杯にしています（クリック率の満杯＝${pctS(t.maxCtr)}）。公開したばかりの記事は集計が途中で、クリック率が高めに出ます。</p></div>`;
  }

  function magsHtml() {
    const m = Q.mags;
    if (!m || !m.list || !m.list.length) return '';
    const list = m.list.slice().sort((a, b) => (b.followerCount || 0) - (a.followerCount || 0) || (b.noteCount || 0) - (a.noteCount || 0));
    const total = list.filter((x) => x.mine).reduce((s, x) => s + (x.followerCount || 0), 0);
    const rows = list.map((x) => `<tr><td>${esc(x.name || '（名前なし）')}${x.mine ? '' : ` <span class="tag">参加しているマガジン${x.owner ? `（@${esc(x.owner)}）` : ''}</span>`}</td><td class="q-n"><b>${x.followerCount == null ? '–' : `${fmt(x.followerCount)}人`}</b></td><td class="q-n">${x.noteCount == null ? '–' : `${fmt(x.noteCount)}本`}</td></tr>`).join('');
    return `<div class="card q-table-card" id="quickMagCard"><div class="card-head"><h2>マガジンごとのフォロワー <span class="meta">${list.length}誌・自分のマガジンの延べ ${fmt(total)}人（${esc(m.date)} に読んだ数字）</span></h2></div>
      <div class="q-scroll"><table class="q-table"><thead><tr><th>マガジン</th><th>フォロワー</th><th>記事</th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
  }

  function periodOf() { const p = (S.settings && S.settings.quickPeriod) || 'day'; return KINDS.some((k) => k[0] === p) ? p : 'day'; }

  /** 月ごとは1年前からの記録（フォロワー数）が要る。読み込んでいなければ読んでから描き直す */
  function ensureSnaps(kind) {
    if (typeof PenData === 'undefined' || !PenData.ensureFrom || !Q.quick || !Q.quick[kind] || !Q.quick[kind].points.length) return;
    // 1.2.1：いまの数字のフォロワーは「前の同じ長さ」も比べるので、その前の日から読む
    const pts = Q.quick[kind].points, s = pts[0].s, e = pts[pts.length - 1].e;
    const len = Math.round((Date.parse(`${e}T00:00:00Z`) - Date.parse(`${s}T00:00:00Z`)) / 864e5) + 1;
    const from = C.addDays(s, -len - 1);
    if (PenData.hasFrom(from)) return;
    PenData.ensureFrom(from).then((loaded) => { if (loaded) draw(); }, () => {});
  }

  function draw() {
    const el = box(); if (!el) return;
    if (S.settings && S.settings.features && S.settings.features.quick === false) { el.hidden = true; return; }
    el.hidden = false;
    const kind = periodOf();
    const q = Q.quick;
    const meta = q ? `noteの集計 ${q.lastUpdatedAt ? fmtDateTime(q.lastUpdatedAt) : '–'} 時点・${fmtDateTime(q.at)} に読みました` : '';
    const off = S.settings && S.settings.quickRecord === false;
    const head = `<div class="q-head"><h2>ひと目で見る <span class="meta">${esc(meta)}</span></h2><button type="button" class="btn small" data-action="quick-run" title="noteのダッシュボードの集計を読み直します（問い合わせ5回）">今すぐ読み込む</button></div>`;
    if (!q) {
      el.innerHTML = `${head}<div class="card q-empty"><p>${off ? '設定の「noteから記録する」で「ひと目の画面のために、noteのダッシュボードの集計を読む」がOFFなので、読んでいません。' : 'noteのダッシュボードの集計を、まだ読んでいません。noteにログインした状態で note.com を開くと、数秒で読み込みます（毎日の記録より先に読みます）。'}</p></div>`;
      return;
    }
    ensureSnaps(kind);
    el.innerHTML = `${head}
      <div class="q-kpis">${kpiHtml(kind)}</div>
      <div class="card q-period"><span class="pb-label">期間</span><div class="seg" role="group" aria-label="ひと目の画面の期間">${KINDS.map(([k, label]) => `<button type="button" data-qperiod="${k}" aria-pressed="${k === kind}">${label}</button>`).join('')}</div>
        <span class="meta">読み込んである数字から描くので、押すとすぐ切り替わります（通信なし）</span></div>
      <p class="meta q-sub">${kind === 'day' ? '直近28日。今日の分は途中です。' : kind === 'week' ? '直近13週（今日までの7日ずつ。いちばん古い週は途中から）。' : '直近12か月。クリック率はその月のページビュー÷インプレッション（古い記事も含みます）。今月の分は途中です。'}上のいまの数字は、この期間の合計を、その前の同じ長さの期間と比べています。数字はnoteのダッシュボードの集計で、下の「くわしく」（この拡張機能の毎日の記録）と少しずれることがあります。</p>
      <div class="q-grid">${gridHtml(kind)}</div>
      ${notesHtml()}${magsHtml()}
      <h2 class="q-more">くわしく <span class="meta">この拡張機能の毎日の記録から</span></h2>`;
  }

  async function render() {
    if (!box()) return;
    await load();
    draw();
    watch();
  }

  /** 概要を開いている間、新しい数字が入ったら描き直す（5秒ごとに記録の時刻だけ見る） */
  function watch() {
    if (Q.timer) return;
    Q.timer = setInterval(async () => {
      const el = box();
      if (!el || document.hidden || (el.closest('.tab') && el.closest('.tab').hidden)) return;
      const q = await NDB.kvGet('quick', null);
      const m = await NDB.kvGet('magazines', null);
      const sig = `${q ? q.at : ''}|${m ? m.at : ''}`;
      if (sig !== Q.sig) { const first = Q.sig === undefined; Q.sig = sig; if (!first) { await load(); draw(); } }
    }, 5000);
  }

  function bind() {
    document.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-qperiod]');
      if (!b) return;
      const k = b.dataset.qperiod;
      S.settings.quickPeriod = k;
      draw();
      try { await PenStore.patchSettings({ quickPeriod: k }); } catch (_) { /* 次に開いたときは初めの期間 */ }
    });
    if (typeof ACTIONS !== 'undefined') ACTIONS['quick-run'] = async () => {
      try {
        const r = await chrome.runtime.sendMessage({ type: 'RUN_QUICK' });
        penToast(r && r.via === 'new-tab' ? 'note.com を裏で開いて読み込みます（数秒〜十数秒）。' : 'note.com のタブで読み込みます（数秒〜十数秒）。');
      } catch (err) { penToast(`読み込みを始められませんでした：${err.message || err}`); }
    };
  }
  bind();

  return { render, draw };
})();
