/* ============================================================
 * follow-view.js — 「つながり」のタブ（フォロー・フォロワー。試作・1.0.0 の後に入れる予定。拡張機能版だけ）
 *  ・人数、よく来てくれる人（アイコンの図）、できごと（表と小さなグラフ）、一覧
 *  ・図と「はじめてのスキ・コメント」は、関係性の記録（relArticles・relPeople）から計算する（relation-calc.js）
 *  ・記録は kv の follow・followPeople・followLog・followDaily（follow-calc.js）。note への問い合わせは content.js
 * ============================================================ */
'use strict';

const PenFollowView = (() => {
  const PAGE = 20, MORE = 50; // はじめに出す件数・「もっと見る」で足す件数
  const F = { follow: null, people: {}, log: [], daily: {}, arts: {}, relPeople: {}, blockCheck: {}, kind: 'all', shown: PAGE, logKind: 'all', logShown: PAGE, narrow: null };
  const C = PenFollowCalc;
  const REL_NAME = { mutual: '相互', follower: 'フォロワーだけ', following: 'フォローだけ', gone: '外れた人' };
  const REL_TAG = { mutual: '相互', follower: 'フォロワー', following: 'フォロー中' };
  const RC = () => PenRelationCalc; // relation-calc.js はこのファイルの後に読み込まれる
  const today = () => jstTodayStr();
  const addDays = (d, n) => { const t = new Date(`${d}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  /** 日付は年から出す（2026/12/22） */
  const ymd = (d) => { const [y, m, x] = String(d).split('-').map(Number); return `${y}/${m}/${x}`; };
  const profUrl = (p) => (p && p.urlname ? `https://note.com/${encodeURIComponent(p.urlname)}` : '');

  async function load() {
    const [follow, people, log, daily, arts, relPeople, blockCheck, myIcon, outPeople] = await Promise.all(['follow', 'followPeople', 'followLog', 'followDaily', 'relArticles', 'relPeople', 'blockCheck', 'myIcon', 'outPeople'].map((k) => NDB.kvGet(k, null)));
    // 記録するアカウントと違う一覧は出さない（アカウントを変えたあと、次に記録するまで）
    const acc = S.me && S.me.urlname ? String(S.me.urlname).toLowerCase() : '';
    RC().syncNames(people, relPeople, outPeople); // 名前とアイコンは、いちばん新しく見たもの
    Object.assign(F, { follow: follow && (!acc || String(follow.urlname).toLowerCase() === acc) ? follow : null, people: people || {}, log: log || [], daily: daily || {}, arts: arts || {}, relPeople: relPeople || {}, blockCheck: blockCheck || {}, myIcon: myIcon && String(myIcon.urlname).toLowerCase() === acc ? myIcon : null });
  }

  async function render() {
    await load();
    renderHead();
    renderMap();
    renderLog();
    renderList();
  }

  /* ---------- 人数 ---------- */
  function renderHead() {
    const f = F.follow;
    const box = $('#followKpis');
    if (!box) return;
    if (!f) {
      box.innerHTML = '';
      $('#followMeta').textContent = `まだ記録がありません。${S.settings.followRecord === false ? '上の「記録する」で記録します。毎日自動で記録するときは「設定」の「noteから記録する」で「自分のフォロー・フォロワーの一覧を記録する」をONにしてください（はじめはOFFです）。' : 'noteにログインした状態で note.com を開くと、1日1回記録します。すぐに記録するときは、上の「記録する」を使ってください。'}`;
      return;
    }
    const c = C.counts(f);
    const days = Object.keys(F.daily).sort();
    const prevDay = days.filter((d) => d < f.date).pop();
    const prev = prevDay ? F.daily[prevDay] : null;
    const tile = (label, v, p, sub) => {
      const d = p != null && v != null ? v - p : null;
      return `<div class="kpi"><div class="label">${label}</div><div class="value">${fmt(v)}</div><div class="delta ${d > 0 ? 'up' : d < 0 ? 'down' : ''}">${sub || (prev ? `前回比 ${signed(d)}` : '前回の記録なし')}</div></div>`;
    };
    box.innerHTML = [
      tile('フォロワー', f.totals.followers, prev && prev.followers),
      tile('フォロー', f.totals.followings, prev && prev.followings),
      tile('相互フォロー', c.mutual, prev && prev.mutual),
      tile('フォロワーだけ', c.follower, null, '自分はフォローしていない'),
      tile('フォローだけ', c.following, null, '相手はフォローしていない'),
    ].join('');
    const part = ['followers', 'followings'].filter((k) => !f.complete[k]).map((k) => (k === 'followers' ? 'フォロワー' : 'フォロー'));
    $('#followMeta').innerHTML = `最終記録: ${esc(fmtDateTime(f.at))}　／　増減を比べ始めた日: ${esc(ymd(f.baseline || f.date))}${part.length ? `　／　<span class="warn-text">⚠ ${esc(part.join('・'))}の一覧は全部そろわなかったので（読んでいる途中で人数が変わったか、${fmt(6000)}人より多い）、今回は増減を比べていません</span>` : ''}`;
  }
  /* ---------- 共通 ---------- */
  const COLORS = { mutual: '#e0862f', follower: '#2a9d8f', following: '#7b57f2', none: '#8a8f98' };
  const relMode = () => RC().blockedMode(S.settings && S.settings.relBlocked);
  /** スキ・コメントをくれた人の集計（ブロックした人の扱いは設定のとおり）。from：この日から */
  function people(from) {
    const c = RC();
    return c.withRel(c.summarize(F.arts, F.relPeople, { today: today(), from: from || '', blocked: relMode(), blockCheck: F.blockCheck }), c.followMap(F.follow, F.people, F.log));
  }
  const spanFrom = (v) => (Number(v) ? addDays(today(), -Number(v) + 1) : '');
  const iconUrl = (p) => (p && p.img && /^https:\/\//.test(p.img) ? p.img : '');
  const nameLink = (p) => { const u = profUrl(p); const n = esc(p.nickname || p.urlname); return `${u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${n}</a>` : n} <span class="meta">@${esc(p.urlname)}</span>`; };
  const relTag = (rel) => (REL_TAG[rel] ? `<span class="tag fl-rel ${rel}">${REL_TAG[rel]}</span>` : '<span class="meta">–</span>');
  const NEED_REL = '上の「記録する」で「もらったスキ・コメント」を記録すると、ここに出ます。';

  /* ---------- よく来てくれる人（アイコンの図。多い人から40人・スマホの幅では18人） ---------- */
  const isNarrow = () => (($('#followMapWrap') || {}).clientWidth || 900) < 560;
  function renderMap() {
    const box = $('#followMap'), empty = $('#followMapEmpty');
    if (!box) return;
    F.narrow = isNarrow();
    const L = RC().rings(people(spanFrom(($('#followMapSpan') || {}).value)), F.narrow);
    F.nodes = new Map(L.nodes.map((n) => [n.row.id, n]));
    box.hidden = !L.nodes.length; empty.hidden = !!L.nodes.length;
    $('#followMapNote').textContent = L.total > L.nodes.length ? `${fmt(L.total)}人のうち、多い順に${L.nodes.length}人です。` : '';
    if (!L.nodes.length) { box.innerHTML = ''; empty.textContent = Object.keys(F.arts).length ? 'この期間にスキ・コメントをくれた人はいません。' : NEED_REL; return; }
    const max = F.narrow ? 6 : 8;
    const short = (t) => { const a = [...String(t)]; return a.length > max ? `${a.slice(0, max - 1).join('')}…` : a.join(''); };
    const cx = L.w / 2, cy = L.h / 2 - 6;
    box.innerHTML = `<svg viewBox="0 0 ${L.w} ${L.h}" role="group" aria-label="よく来てくれる人の図（${L.nodes.length}人）">
      <defs><clipPath id="flClip" clipPathUnits="objectBoundingBox"><circle cx=".5" cy=".5" r=".5"/></clipPath></defs>
      ${L.rings.map((g) => `<ellipse cx="${cx}" cy="${cy}" rx="${g.rx}" ry="${g.ry}" fill="none" stroke="var(--line)" stroke-dasharray="3 4"/>`).join('')}
      ${selfHtml(cx, cy, L.self)}
      ${L.nodes.map((n) => {
        const p = n.row.p, u = profUrl(p), img = iconUrl(p), x = n.x.toFixed(1), y = n.y.toFixed(1), name = p.nickname || p.urlname;
        const inner = `<circle cx="${x}" cy="${y}" r="${n.r}" fill="var(--surface)"/><text class="ini" x="${x}" y="${y}">${esc([...String(name)][0] || '')}</text>
          ${img ? `<image href="${esc(img)}" x="${(n.x - n.r).toFixed(1)}" y="${(n.y - n.r).toFixed(1)}" width="${n.r * 2}" height="${n.r * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#flClip)"/>` : ''}
          <circle class="fl-ring" cx="${x}" cy="${y}" r="${n.r}" fill="none" stroke="${COLORS[n.row.rel]}" stroke-width="3.5"/><text x="${x}" y="${(n.y + n.r + 14).toFixed(1)}">${esc(short(name))}</text>`;
        const label = `${name}（スキ ${n.row.likes.count}・コメント ${n.row.comments.count}）`;
        return u ? `<a href="${esc(u)}" target="_blank" rel="noopener" data-fnode="${esc(n.row.id)}" aria-label="${esc(label)}">${inner}</a>` : `<g data-fnode="${esc(n.row.id)}">${inner}</g>`;
      }).join('')}</svg>`;
  }
  /** 真ん中の自分。アイコンの記録がまだ無い・読み込めないときは「自分」の文字だけの丸 */
  function selfHtml(cx, cy, r) {
    const img = iconUrl(F.myIcon);
    const dot = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="var(--accent)"/><text x="${cx}" y="${cy}" style="fill:#fff;font-weight:600;dominant-baseline:central">自分</text>`;
    return img ? `${dot}<image id="followMe" href="${esc(img)}" x="${cx - r}" y="${cy - r}" width="${r * 2}" height="${r * 2}" preserveAspectRatio="xMidYMid slice" clip-path="url(#flClip)"/><circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--accent)" stroke-width="4"/><text x="${cx}" y="${cy + r + 15}" style="font-weight:600">自分</text>` : dot;
  }
  function mapTip(ev) {
    const tip = $('#tooltip');
    const g = ev.target.closest && ev.target.closest('[data-fnode]');
    const n = g && F.nodes && F.nodes.get(g.dataset.fnode);
    if (!n) { tip.hidden = true; return; }
    const r = n.row;
    tip.innerHTML = `<div><b>${esc(r.p.nickname || r.p.urlname)}</b></div><div>@${esc(r.p.urlname)}・${esc(REL_TAG[r.rel] || 'つながりなし')}${r.blocked ? '・ブロック中' : ''}</div><div>スキ ${fmt(r.likes.count)}・コメント ${fmt(r.comments.count)}</div><div class="meta">最後 ${esc(ymd(RC().day(r.last)))}</div>`;
    tip.hidden = false;
    tip.style.left = `${Math.max(8, Math.min(ev.clientX + 14, innerWidth - tip.offsetWidth - 8))}px`;
    tip.style.top = `${Math.max(8, ev.clientY - tip.offsetHeight - 10)}px`;
  }
  function bindMap() {
    const box = $('#followMap');
    if (!box) return;
    box.addEventListener('mousemove', mapTip);
    box.addEventListener('mouseleave', () => { $('#tooltip').hidden = true; });
    // 幅が変わって、スマホ用・パソコン用が入れ替わるときだけ描き直す
    if ('ResizeObserver' in window) new ResizeObserver(() => { if ($('#followMapWrap').clientWidth && F.narrow !== null && F.narrow !== isNarrow()) renderMap(); }).observe($('#followMapWrap'));
  }

  /* ---------- できごと（表と小さなグラフ） ---------- */
  const EV = {
    followed: ['フォローしてくれた', 'plus'], unfollowed: ['フォローが外れた', 'minus'],
    firstLike: ['はじめてスキをくれた', ''], firstComment: ['はじめてコメントをくれた', ''],
    follow: ['自分がフォローした', 'plus'], unfollow: ['自分のフォローが外れた', 'minus'],
  };
  const LOG_KINDS = { all: Object.keys(EV), follow: ['followed', 'unfollowed'], first: ['firstLike', 'firstComment'], mine: ['follow', 'unfollow'] };
  const monthName = (m) => `${m.slice(0, 4)}年${Number(m.slice(5))}月`;
  function renderLog() {
    const box = $('#followLog');
    if (!box) return;
    const rows = people();
    const rowBy = new Map(rows.map((r) => [r.id, r]));
    const rel = new Map([...RC().followMap(F.follow, F.people, F.log)].map(([id, f]) => [id, f.follower && f.following ? 'mutual' : f.follower ? 'follower' : 'following']));
    const hidden = relMode() === 'hide' ? RC().blockedSet(F.arts, F.relPeople, F.blockCheck) : null;
    const all = RC().timeline({ rows, followLog: F.follow ? F.log : [], followPeople: F.people, followDaily: F.daily, hidden });
    // 月の選択肢（できごとのある月。新しい順）
    const sel = $('#followLogSpan'), cur = sel.value;
    const months = [...new Set(all.map((e) => e.date.slice(0, 7)).filter(Boolean))];
    $('#followLogMonths').innerHTML = months.map((m) => `<option value="${m}">${monthName(m)}</option>`).join('');
    sel.value = /-/.test(cur) && !months.includes(cur) ? '28' : cur;
    const span = sel.value, month = /-/.test(span) ? span : '';
    const from = month ? `${month}-01` : spanFrom(span), to = month ? `${month}-31` : today();
    renderChart(from, month ? [addDays(addDays(`${month}-28`, 4).slice(0, 8) + '01', -1), today()].sort()[0] : to);
    $$('[data-flog]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.flog === F.logKind)));
    const q = ($('#followLogSearch').value || '').trim().toLowerCase();
    const list = all.filter((e) => LOG_KINDS[F.logKind].includes(e.type) && e.date >= from && e.date <= to && (!q || `${e.p.nickname} ${e.p.urlname}`.toLowerCase().includes(q)));
    const n = (t) => list.filter((e) => t.includes(e.type)).length;
    const parts = [[['followed'], 'フォローしてくれた'], [['unfollowed'], '外れた'], [['firstLike', 'firstComment'], 'はじめてのスキ・コメント'], [['follow'], '自分がフォローした'], [['unfollow'], '自分のフォローが外れた']].filter(([t]) => LOG_KINDS[F.logKind].includes(t[0])).map(([t, l]) => `${l} ${fmt(n(t))}人`);
    const usesFollow = F.logKind !== 'first';
    $('#followLogMeta').textContent = [list.length ? parts.join('・') : 'この期間に、当てはまるできごとはありません。',
      usesFollow ? (F.follow ? `フォローの増減は ${ymd(F.follow.baseline || F.follow.date)} の記録から比べています` : 'フォローの増減は、上の「記録する」でフォロー・フォロワーを記録すると、その次の記録から出ます') : '',
      F.logKind !== 'follow' && F.logKind !== 'mine' && !Object.keys(F.arts).length ? '「はじめてのスキ・コメント」は、上の「記録する」で「もらったスキ・コメント」を記録すると出ます' : ''].filter(Boolean).join('　／　');
    $('#followLogTable').hidden = !list.length;
    box.innerHTML = list.slice(0, F.logShown).map((e) => {
      const r = rowBy.get(e.id);
      return `<tr data-ev="${e.type}"><td class="rel-name">${nameLink(e.p)}</td><td class="num">${e.since ? `${esc(ymd(e.since))}〜${esc(e.since.slice(0, 4) === e.date.slice(0, 4) ? md(e.date) : ymd(e.date))} の間` : esc(ymd(e.date))}</td><td><span class="fl-ev ${EV[e.type][1]}">${EV[e.type][0]}</span></td>
        <td>${relTag(rel.get(e.id))}</td><td class="num">${fmt(r ? r.likes.count : 0)}</td><td class="num">${fmt(r ? r.comments.count : 0)}</td></tr>`;
    }).join('');
    $('#followLogMore').hidden = list.length <= F.logShown;
  }
  /** 小さなグラフ：上がフォロワーの人数の線、下が加わった人（上向き）と外れた人（下向き）の棒 */
  function renderChart(from, to) {
    const box = $('#followDaily');
    const bins = F.follow ? RC().followBins({ followLog: F.log, followDaily: F.daily, from, to }) : [];
    const pts = bins.map((b, i) => ({ i, v: b.followers })).filter((p) => p.v != null);
    if (pts.length < 2) { box.innerHTML = F.follow ? '<p class="meta">フォロワーの動きのグラフは、この期間の記録が増えると出ます。</p>' : ''; return; }
    const W = 460, P = { l: 40, r: 8 }, step = (W - P.l - P.r) / bins.length, x = (i) => P.l + step * (i + 0.5);
    let lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v));
    const flat = lo === hi;
    if (flat) { lo -= 1; hi += 1; }
    const y = (v) => 10 + (1 - (v - lo) / (hi - lo)) * 34;
    const mx = Math.max(1, ...bins.map((b) => Math.max(b.plus, b.minus))), zero = 78, bar = 20;
    const bw = Math.max(1.5, Math.min(14, step * 0.6));
    const week = bins[0].from !== bins[0].to;
    box.innerHTML = `<svg class="chart fl-daily" viewBox="0 0 ${W} 116" role="img" aria-label="フォロワーの人数と、加わった人・外れた人の数">
      <g class="axis">${flat ? `<text x="${P.l - 6}" y="${y(pts[0].v)}" text-anchor="end" dominant-baseline="middle">${fmt(pts[0].v)}</text>` : [hi, lo].map((v) => `<text x="${P.l - 6}" y="${y(v)}" text-anchor="end" dominant-baseline="middle">${fmt(v)}</text>`).join('')}
      <text x="${P.l - 6}" y="${zero - bar + 4}" text-anchor="end" dominant-baseline="middle">+${fmt(mx)}</text><text x="${P.l - 6}" y="${zero + bar - 4}" text-anchor="end" dominant-baseline="middle">−${fmt(mx)}</text>
      <text x="${P.l}" y="112">${esc(ymd(bins[0].from < from ? from : bins[0].from))}</text><text x="${W - P.r}" y="112" text-anchor="end">${esc(ymd(to))}</text></g>
      <line x1="${P.l}" x2="${W - P.r}" y1="${zero}" y2="${zero}" stroke="var(--line)"/>
      ${bins.map((b, i) => `<g><title>${esc(week ? `${ymd(b.from)}〜${ymd(b.to)}` : ymd(b.to))}：加わった ${b.plus}人・外れた ${b.minus}人${b.followers != null ? `・フォロワー ${fmt(b.followers)}人` : ''}</title><rect x="${(P.l + step * i).toFixed(1)}" y="4" width="${step.toFixed(1)}" height="${zero + bar - 4}" fill="transparent"/>${b.plus ? `<rect x="${(x(i) - bw / 2).toFixed(1)}" y="${(zero - (b.plus / mx) * bar).toFixed(1)}" width="${bw.toFixed(1)}" height="${((b.plus / mx) * bar).toFixed(1)}" fill="var(--good)"/>` : ''}${b.minus ? `<rect x="${(x(i) - bw / 2).toFixed(1)}" y="${zero}" width="${bw.toFixed(1)}" height="${((b.minus / mx) * bar).toFixed(1)}" fill="var(--bad)"/>` : ''}</g>`).join('')}
      <path d="${pts.map((p, k) => `${k ? 'L' : 'M'}${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join('')}" fill="none" stroke="${COLORS.follower}" stroke-width="2" pointer-events="none"/>
    </svg><p class="meta">線：フォロワーの人数　棒：${week ? '7日' : '1日'}ごとの、加わった人（上・緑）と外れた人（下・赤）</p>`;
  }

  /* ---------- 一覧 ---------- */
  function rows() {
    const rel = C.relations(F.follow);
    const lastEv = new Map(), lastPlus = new Map();
    for (const e of F.log) { lastEv.set(e.person, e); if (e.type === 'followed' || e.type === 'follow') lastPlus.set(e.person, e.date); }
    const base = F.follow.baseline || F.follow.date;
    const come = new Map(people().map((r) => [r.id, r]));
    const hidden = relMode() === 'hide' ? RC().blockedSet(F.arts, F.relPeople, F.blockCheck) : new Set();
    const out = [];
    for (const [id, p] of Object.entries(F.people)) {
      const r = rel.get(id) || 'gone';
      // つながった日：いちばん新しい「増えた」記録。無ければ、比べ始めた日より後に見つけた日（比べ始めた日にいた人は、いつからか分からない）
      const since = lastPlus.get(id) || (p.firstSeen && p.firstSeen > base ? p.firstSeen : '');
      const key = RC().pid(p.urlname), c = come.get(key);
      out.push({ id, p, rel: r, ev: lastEv.get(id), since, known: Object.keys(F.arts).length > 0 && !hidden.has(key), likes: c ? c.likes.count : 0, comments: c ? c.comments.count : 0, last: c ? c.last : '' });
    }
    return out;
  }
  function renderList() {
    const ul = $('#followList');
    if (!ul) return;
    $$('[data-fkind]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.fkind === F.kind)));
    if (!F.follow) { ul.innerHTML = ''; $('#followListMeta').textContent = ''; $('#followMore').hidden = true; return; }
    const q = (($('#followSearch') || {}).value || '').trim().toLowerCase();
    const sort = ($('#followSort') || {}).value || 'new';
    let list = rows().filter((r) => (F.kind === 'all' ? r.rel !== 'gone' : r.rel === F.kind));
    if (q) list = list.filter((r) => `${r.p.nickname} ${r.p.urlname}`.toLowerCase().includes(q));
    const fc = (r) => r.p.followerCount || 0;
    if (sort === 'fc') list.sort((a, b) => fc(b) - fc(a));
    else if (sort === 'name') list.sort((a, b) => String(a.p.nickname).localeCompare(String(b.p.nickname), 'ja'));
    else if (sort === 'come' || sort === 'quiet') { const d = sort === 'come' ? 1 : -1; list.sort((a, b) => Number(b.known) - Number(a.known) || d * (b.likes + b.comments - a.likes - a.comments) || d * String(b.last).localeCompare(String(a.last)) || fc(b) - fc(a)); }
    else { const at = (r) => (r.rel === 'gone' && r.ev ? r.ev.date : r.since); list.sort((a, b) => at(b).localeCompare(at(a)) || fc(b) - fc(a)); }
    $('#followListMeta').textContent = `${REL_NAME[F.kind] || 'すべて'}：${fmt(list.length)}人${F.kind === 'gone' ? '（記録を始めてから、フォロー・フォロワーでなくなった人）' : ''}`;
    const base = F.follow.baseline || F.follow.date;
    ul.innerHTML = list.slice(0, F.shown).map((r) => {
      const u = profUrl(r.p);
      const since = r.since ? `${ymd(r.since)} から` : `${ymd(base)} の記録の前から`;
      const gone = r.rel === 'gone' && r.ev ? `${ymd(r.ev.date)} ${C.TYPES[r.ev.type].replace(/^[＋−] /, '')}` : '';
      return `<li class="fl-item">${r.p.img ? `<img src="${esc(r.p.img)}" alt="" loading="lazy" width="32" height="32">` : '<span class="fl-noimg"></span>'}
        <span class="fl-name">${u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(r.p.nickname || r.p.urlname)}</a>` : esc(r.p.nickname)} <span class="meta">@${esc(r.p.urlname)}</span>${r.p.withdrawal ? ' <span class="tag">退会</span>' : ''}</span>
        <span class="tag fl-rel ${r.rel}">${esc(REL_NAME[r.rel])}</span>
        <span class="meta fl-num">フォロワー ${fmt(r.p.followerCount)}・フォロー ${fmt(r.p.followingCount)}・記事${r.p.hasNote ? 'あり' : 'なし'}</span>
        ${r.known ? `<span class="meta fl-come">${r.last ? `スキ ${fmt(r.likes)}・コメント ${fmt(r.comments)}・最後に来た日 ${ymd(RC().day(r.last))}` : 'スキ・コメントはまだありません'}</span>` : ''}
        <span class="meta fl-since">${esc(gone || since)}</span></li>`;
    }).join('');
    $('#followMore').hidden = list.length <= F.shown;
  }

  /* ---------- 操作 ---------- */
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t && t.id === 'followMapSpan') renderMap();
    if (t && t.id === 'followLogSpan') { F.logShown = PAGE; renderLog(); }
    if (t && t.id === 'followSort') { F.shown = PAGE; renderList(); }
  });
  document.addEventListener('input', (e) => { if (e.target && e.target.id === 'followSearch') { F.shown = PAGE; renderList(); } if (e.target && e.target.id === 'followLogSearch') { F.logShown = PAGE; renderLog(); } });
  document.addEventListener('click', (e) => {
    const k = e.target.closest && e.target.closest('[data-fkind]');
    if (k) { F.kind = k.dataset.fkind; F.shown = PAGE; renderList(); }
    if (e.target && e.target.id === 'followMore') { F.shown += MORE; renderList(); }
    const lk = e.target.closest && e.target.closest('[data-flog]');
    if (lk) { F.logKind = lk.dataset.flog; F.logShown = PAGE; renderLog(); }
    if (e.target && e.target.id === 'followLogMore') { F.logShown += MORE; renderLog(); }
  });
  bindMap();

  return { render, load, F };
})();
