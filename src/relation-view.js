/* ============================================================
 * relation-view.js — 「つながり」のタブの「スキ・コメントのやりとり」（関係性の記録。1.1.0 の予定。拡張機能版だけ）
 *  ・記録は kv の relArticles・relPeople（relation-calc.js）。note への問い合わせは content.js（ボタンを押したときだけ）
 *  ・表：名前・つながり・もらった（スキ・コメント・最後に来た日）・自分から（スキ・コメント。relation-out.js）。並べ替え・名前で探す・つながりで絞る
 *  ・「⬇ ダウンロード」：Followverse に渡すファイル（kind: followverse-relations）。期間を選べる
 *  ・ブロックした人：表とファイルでの扱いを選べる（設定 relBlocked）。Pen が見つけたブロックした人の一覧も出す
 *  ・「ブロックした人を調べる」：前のフォロー・フォロワーとスキ・コメントをくれた人の公開プロフィールを1人ずつ読む（kv の blockCheck）
 * ============================================================ */
'use strict';

const PenRelationView = (() => {
  const R = { arts: {}, people: {}, follow: null, followPeople: {}, followLog: [], blockCheck: {}, blockQueue: null, blockProgress: null, outLikes: null, outPeople: {}, outComments: {}, shown: 20, bshown: 20, bpolling: false };
  const C = PenRelationCalc, O = PenRelationOut;
  const REL = { mutual: '相互', follower: 'フォロワー', following: 'フォロー中', none: 'つながりなし' };
  const SORTS = {
    like: (a, b) => b.likes.count - a.likes.count || b.comments.count - a.comments.count,
    comment: (a, b) => b.comments.count - a.comments.count || b.likes.count - a.likes.count,
    last: (a, b) => String(b.last).localeCompare(String(a.last)),
    // まだ来ていない人（自分からだけの人）は後ろへ
    old: (a, b) => Number(!a.last) - Number(!b.last) || String(a.last).localeCompare(String(b.last)),
    outLike: (a, b) => b.out.likes - a.out.likes || b.out.comments - a.out.comments,
    outComment: (a, b) => b.out.comments - a.out.comments || b.out.likes - a.out.likes,
    owe: (a, b) => (b.total - b.out.likes - b.out.comments) - (a.total - a.out.likes - a.out.comments) || b.total - a.total,
    name: (a, b) => String(a.p.nickname).localeCompare(String(b.p.nickname), 'ja'),
  };
  /** 日付は年から出す（2026/12/22） */
  const ymd = (d) => { const [y, m, x] = String(d).split('-').map(Number); return `${y}/${m}/${x}`; };
  const dayOf = (at) => (at ? ymd(C.day(at)) : '–');
  const bmode = () => C.blockedMode(S.settings && S.settings.relBlocked);
  const profUrl = (u) => (u && /^[A-Za-z0-9_]+$/.test(u) ? `https://note.com/${u}` : '');

  async function load() {
    const [arts, people, follow, followPeople, followLog, blockCheck, blockQueue, blockProgress, outLikes, outPeople, outComments, myIcon] = await Promise.all(['relArticles', 'relPeople', 'follow', 'followPeople', 'followLog', 'blockCheck', 'blockQueue', 'blockProgress', 'outLikes', 'outPeople', 'outComments', 'myIcon'].map((k) => NDB.kvGet(k, null)));
    const acc = S.me && S.me.urlname ? String(S.me.urlname).toLowerCase() : '';
    C.syncNames(followPeople, people, outPeople); // 名前とアイコンは、いちばん新しく見たもの
    Object.assign(R, { arts: arts || {}, people: people || {}, follow: follow && (!acc || String(follow.urlname).toLowerCase() === acc) ? follow : null, followPeople: followPeople || {}, followLog: followLog || [], blockCheck: blockCheck || {}, blockQueue, blockProgress, outLikes: outLikes && (!acc || String(outLikes.urlname).toLowerCase() === acc) ? outLikes : null, outPeople: outPeople || {}, outComments: outComments || {}, myIcon: myIcon || null });
  }

  async function render() {
    if (!$('#relCard')) return;
    await load();
    renderHead();
    renderOutHead();
    renderTable();
    renderBlocked();
  }

  function itemsNow() { const l = latest(); return l ? C.publicItems(l.items) : []; }

  function renderHead() {
    const meta = $('#relMeta');
    const all = itemsNow();
    const read = all.filter((i) => R.arts[i.key]).length;
    const partial = all.filter((i) => R.arts[i.key] && !R.arts[i.key].complete).length;
    const last = Object.values(R.arts).map((a) => a.readAt).filter(Boolean).sort().pop();
    const t = read
      ? `もらった分：調べた記事 ${fmt(read)} / ${fmt(all.length)}本${partial ? `（うち ${fmt(partial)}本は最後まで読めなかったので、次に読み直します）` : ''}　／　最後に読んだ日時: ${esc(fmtDateTime(last))}`
      : 'まだ記録がありません。上の「記録する」で「もらったスキ・コメント」を記録してください。';
    meta.innerHTML = t;
  }

  function rows() {
    const fm = C.followMap(R.follow, R.followPeople, R.followLog);
    const got = C.withRel(C.summarize(R.arts, R.people, { today: jstTodayStr(), blocked: bmode(), blockCheck: R.blockCheck }), fm);
    // 自分からの分は、1回記録してから出す（それまでは、もらった分だけの表）
    if (!R.outLikes) return got.map((r) => ({ ...r, out: { likes: 0, comments: 0 } }));
    const hidden = bmode() === 'hide' ? C.blockedSet(R.arts, R.people, R.blockCheck) : null;
    return O.addOut({ rows: got, likes: R.outLikes, comments: R.outComments, myComments: S.myComments, outPeople: R.outPeople, followPeople: R.followPeople, fm, hidden, me: R.outLikes.urlname });
  }

  /** 自分からの分の記録のようす */
  function renderOutHead() {
    $('#outMeta').textContent = R.outLikes
      ? `自分からの分：スキした記事 ${fmt(Object.keys(R.outLikes.items).length)}本${R.outLikes.complete ? '' : '（多すぎるので途中まで）'}　／　コメントを探した記事 ${fmt(Object.keys(R.outComments).length)}本　／　最後に記録した日時: ${fmtDateTime(R.outLikes.at)}`
      : '自分からの分：まだ記録がありません。';
  }

  function renderTable() {
    const body = $('#relBody');
    let list = rows();
    const total = list.length, only = list.filter((r) => r.outOnly).length;
    if ($('#relBlocked')) $('#relBlocked').value = bmode();
    if ($('#relExportOut')) $('#relExportOut').checked = !!(S.settings && S.settings.relExportOut);
    const q = (($('#relSearch') || {}).value || '').trim().toLowerCase();
    const kind = ($('#relKind') || {}).value || 'all';
    if (q) list = list.filter((r) => `${r.p.nickname} ${r.p.urlname}`.toLowerCase().includes(q));
    if (kind !== 'all') list = list.filter((r) => r.rel === kind);
    list.sort(SORTS[($('#relSort') || {}).value] || SORTS.like);
    $('#relListMeta').textContent = total ? `${fmt(list.length)}人${list.length !== total ? `（全部で ${fmt(total)}人）` : ''}${only ? `。うち、自分からだけの人 ${fmt(only)}人` : ''}。匿名のスキは人が分からないので入れていません${R.follow ? '' : '。「つながり」は、フォロー・フォロワーの一覧を記録すると出ます'}。` : '';
    $('#relEmpty').hidden = !!total;
    body.innerHTML = list.slice(0, R.shown).map((r) => {
      const u = profUrl(r.p.urlname);
      const img = r.p.img && C.ICON_OK.test(r.p.img) ? `<img src="${esc(r.p.img)}" alt="" loading="lazy" width="24" height="24">` : '<span class="fl-noimg"></span>';
      return `<tr><td class="rel-name">${img}${u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(r.p.nickname || r.p.urlname)}</a>` : esc(r.p.nickname)} <span class="meta">@${esc(r.p.urlname)}</span></td>
        <td>${r.rel === 'none' ? '<span class="meta">–</span>' : `<span class="tag fl-rel ${r.rel === 'following' ? 'following' : r.rel}">${esc(REL[r.rel])}</span>`}${r.blocked ? ' <span class="tag rel-blocked">ブロック中</span>' : ''}</td>
        <td class="num">${fmt(r.likes.count)}</td><td class="num">${fmt(r.comments.count)}</td><td class="num">${dayOf(r.last)}</td>
        <td class="num">${R.outLikes ? fmt(r.out.likes) : '–'}</td><td class="num">${R.outLikes ? fmt(r.out.comments) : '–'}</td></tr>`;
    }).join('');
    $('#relMore').hidden = list.length <= R.shown;
  }

  /** ブロックした人（Pen がコメントで見つけた人と、調べて分かった人）の一覧 */
  const VIA = { comment: 'コメント', check: '調べた' };
  function renderBlocked() {
    const box = $('#relBlockedCard');
    if (!box) return;
    const list = C.blockedList(R.arts, R.people, { today: jstTodayStr(), blockCheck: R.blockCheck }).sort((a, b) => String(b.blockedSeen).localeCompare(String(a.blockedSeen)) || String(a.p.nickname).localeCompare(String(b.p.nickname), 'ja'));
    $('#relBlockedCount').textContent = `${fmt(list.length)}人`;
    $('#relBlockedMore').hidden = list.length <= R.bshown;
    $('#relBlockedBody').innerHTML = list.slice(0, R.bshown).map((r) => {
      const u = profUrl(r.p.urlname);
      return `<tr><td class="rel-name">${u ? `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(r.p.nickname || r.p.urlname)}</a>` : esc(r.p.nickname)} <span class="meta">@${esc(r.p.urlname)}</span></td>
        <td>${esc(r.via.map((v) => VIA[v]).join('・'))}</td>
        <td class="num">${fmt(r.likes.count)}</td><td class="num">${dayOf(r.likes.last)}</td><td class="num">${fmt(r.comments.count)}</td><td class="num">${dayOf(r.comments.last)}</td><td class="num">${r.blockedSeen ? ymd(r.blockedSeen) : '–'}</td></tr>`;
    }).join('');
    $('#relBlockedEmpty').hidden = !!list.length;
    $('#relBlockedTable').hidden = !list.length;
    renderBlockHead();
  }

  /** 「ブロックした人を調べる」の進み具合 */
  function renderBlockHead() {
    const meta = $('#blockMeta');
    if (!meta) return;
    const q = R.blockQueue, p = R.blockProgress;
    const running = !!(q && !q.paused && q.items && q.items.length);
    const paused = !!(q && q.paused && q.items && q.items.length);
    $('#blockStop').hidden = !running;
    $('#blockResume').hidden = !paused;
    $('#blockRun').disabled = running;
    const checked = Object.values(R.blockCheck || {});
    const last = checked.map((c) => c && c.checkedAt).filter(Boolean).sort().pop();
    let t = checked.length ? `調べた人 ${fmt(checked.filter((c) => !c.missing).length)}人${checked.some((c) => c.missing) ? `（ほかに読めなかった人 ${fmt(checked.filter((c) => c.missing).length)}人）` : ''}　／　最後に調べた日時: ${esc(fmtDateTime(last))}` : '';
    const br = (x) => (t ? `${t}<br>${x}` : x);
    if (running) {
      const left = q.items.length, done = q.total - left;
      t = br(`<span class="fl-progress">${p && p.requested && !done ? 'noteで調べ始めるのを待っています…' : `ブロックした人を調べています… ${fmt(done)} / ${fmt(q.total)}人`}（残りの目安 約${fmt(C.blockMinutes(left))}分。noteのページを閉じると止まり、次に開いたときに続きから調べます）</span>`);
    } else if (paused) {
      t = br(`<span class="fl-progress">${p && p.reason ? `止めました（${esc(p.reason)}）。` : '途中でやめました'}（${fmt(q.total - q.items.length)} / ${fmt(q.total)}人）。「続きから」で残りを調べます。</span>`);
    } else if (p && p.finished && Date.now() - (p.at || 0) < 10 * 60e3) {
      t = br(`<span class="fl-progress">${p.total ? `${fmt(p.total)}人を調べ終えました（ブロック中 ${fmt(p.found || 0)}人${p.missing ? `・読めなかった人 ${fmt(p.missing)}人` : ''}${p.failed ? `・エラー ${fmt(p.failed)}人。動作ログを見てください` : ''}）。` : '調べる人はいませんでした（全員、この30日のうちに調べてあります。「全員を調べ直す」で調べ直せます）。'}</span>`);
    }
    meta.innerHTML = t;
  }
  async function blockStart(resume) {
    $('#blockRun').disabled = true;
    try {
      if (!resume) {
        const all = !!($('#blockAll') || {}).checked;
        const plan = await chrome.runtime.sendMessage({ type: 'BLOCK_PLAN', payload: { all } });
        if (!plan || !plan.ok) { $('#blockMeta').textContent = `始められませんでした: ${plan && plan.error}`; return; }
        if (plan.noAccount) { penToast('記録するアカウントが決まっていません。先に note を開いて、毎日の記録をしてください。'); return; }
        if (!plan.count) { penToast(all ? '調べる人がいません（前のフォロー・フォロワーと、スキ・コメントをくれた人の記録がありません）。' : '調べる人はいません（全員、この30日のうちに調べてあります）。'); return; }
        const go = await penAsk({
          title: 'ブロックした人を調べる',
          text: `${fmt(plan.count)}人を調べます。約${fmt(plan.minutes)}分かかります。\nnoteにログインした状態で開いている note.com のページで、1人ずつ公開プロフィールを読みます（途中でやめられます）。${plan.noFollow ? '\n\nフォロー・フォロワーの一覧の記録がないので、今のフォロー・フォロワーも含めて調べます（つながりを記録すると、調べる人が減ります）。' : ''}`,
          buttons: [{ label: '調べる', value: true, kind: 'primary' }, { label: 'やめる', value: false }],
        });
        if (!go) return;
      }
      const r = await chrome.runtime.sendMessage({ type: 'RUN_BLOCK', payload: resume ? { resume: true } : { all: !!($('#blockAll') || {}).checked } });
      if (!r || !r.ok) { $('#blockMeta').textContent = `始められませんでした: ${r && r.error}`; return; }
      if (!r.count) { await render(); return; }
      bpoll();
    } finally {
      await load();
      renderBlockHead();
    }
  }
  async function bpoll() {
    if (R.bpolling) return;
    R.bpolling = true;
    const started = Date.now();
    try {
      while (Date.now() - started < 60 * 60e3) {
        await new Promise((res) => setTimeout(res, 2000));
        if (curTab() !== 'follow') continue;
        await load();
        renderBlockHead();
        const q = R.blockQueue;
        if (!q || q.paused || !q.items.length) break;
      }
    } finally {
      R.bpolling = false;
      render();
      PenFollowView.render(); // よく来てくれる人・できごと・一覧
    }
  }

  /* ---------- 操作 ---------- */
  /** Followverse に渡す中身（⬇ ダウンロードと「Followverse で開く」で同じもの。期間・ブロックした人の扱いは画面で選んだとおり） */
  function buildExport() {
    const span = ($('#relSpan') || {}).value || '0';
    const today = jstTodayStr();
    const from = span === '0' ? '' : (() => { const t = new Date(`${today}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - Number(span) + 1); return t.toISOString().slice(0, 10); })();
    if (!Object.keys(R.arts).length) { penToast('まだ記録がありません。先に、いちばん上の「記録する」で記録してください。'); return null; }
    const l = latest();
    const j = C.exportJson({ me: { urlname: (S.me && S.me.urlname) || '', id: S.me && S.me.id, name: (S.me && S.me.nickname) || '' }, myIcon: R.myIcon, relArticles: R.arts, relPeople: R.people, items: l ? l.items : [], follow: R.follow, followPeople: R.followPeople, followLog: R.followLog, from, to: today, today, blocked: bmode(), blockCheck: R.blockCheck });
    if (!($('#relExportOut') || {}).checked) return j;
    if (!R.outLikes) { penToast('自分からのスキ・コメントの記録がまだありません。先に、いちばん上の「記録する」で「自分からのスキ」を記録するか、「自分からのスキ・コメントも含める」の印を外してください。'); return null; }
    const bs = C.blockedSet(R.arts, R.people, R.blockCheck);
    return O.addToExport(j, { likes: R.outLikes, comments: R.outComments, myComments: S.myComments, outPeople: R.outPeople, followPeople: R.followPeople, fm: C.followMap(R.follow, R.followPeople, R.followLog), hidden: bmode() === 'hide' ? bs : null, blocked: bmode() === 'all' ? bs : null, me: R.outLikes.urlname });
  }

  /** お知らせに添える、フォロー・フォロワーの人数（2026/12/26） */
  const followsNote = (j) => (j.follows ? `・フォロー・フォロワー ${fmt(j.follows.people.length)}人` : '');

  /** Followverse で開く：中身と1回きりの合言葉を Pen の中に置き、Followverse のページを開く（relation-handoff.js） */
  async function handoff() {
    const j = buildExport();
    if (!j) return;
    const r = await chrome.runtime.sendMessage({ type: 'FV_OFFER', payload: { data: j } });
    if (!r || !r.ok) return penToast(`Followverse に渡す用意ができませんでした: ${r && r.error}`);
    await chrome.tabs.create({ url: r.url });
    penToast(`Followverse を開きました。開いたページが2分以内に受け取ります（${fmt(j.people.length)}人・できごと ${fmt(j.events.length)}件${followsNote(j)}）。受け取れなかったときは、もう一度押してください。`);
  }

  function download() {
    const today = jstTodayStr();
    const j = buildExport();
    if (!j) return;
    const name = `pen-relations-${today}.json`;
    downloadBlob(name, new Blob([JSON.stringify(j, null, 1)], { type: 'application/json' }));
    penToast(`⬇ 「${name}」をダウンロードしました（${fmt(j.people.length)}人・できごと ${fmt(j.events.length)}件${followsNote(j)}）。パソコンの「ダウンロード」フォルダに保存されています。`);
  }

  /* ---------- 記事verse my pick（1.2.3。article-export.js） ---------- */
  /** 渡す中身。作れないときはお知らせを出して null */
  async function buildArticles() {
    const l = latest();
    // 「一覧を最後まで読めた印」（listComplete）は画面の読み込み（PenData の view）に無いので、記録そのものから読む
    const [myIcon, bodies, rec] = await Promise.all([NDB.kvGet('myIcon', null), NDB.getAll('bodies'), l ? NDB.get('snapshots', l.date) : null]);
    const snapshot = l && { date: l.date, account: l.account || '', listComplete: !!(rec && rec.listComplete), items: l.items };
    const r = PenArticles.build({ me: S.me, myIcon, snapshot, bodies, today: jstTodayStr() });
    if (!r.ok) { penToast(r.message); return null; }
    return r;
  }
  /** お知らせに添える説明（何本・全部そろっているか） */
  function articlesNote(r) {
    const n = r.data.articles.length;
    const why = { list: '前の版の記録か、記事の一覧を最後まで読めなかった記録です', old: '最新の記録が2日以上前です', skipped: '題名か公開日の分からない記事がありました', max: '1,000本を超えた分は入れていません', size: '大きすぎるので古い記事を外しました' };
    const parts = [`${fmt(n)}本`, `有料かどうか・ハッシュタグは本文を記録した ${fmt(r.info.withBody)}本だけ`];
    const tail = r.data.complete ? '' : `。全部の記事がそろっているかは分かりません（${r.info.reasons.map((k) => why[k]).filter(Boolean).join('・')}）。今日、note を開いて記録すると、そろうことがあります`;
    return `${parts.join('・')}${tail}`;
  }
  async function mypickHandoff() {
    const r = await buildArticles();
    if (!r) return;
    const res = await chrome.runtime.sendMessage({ type: 'FV_ARTICLES_OFFER', payload: { data: r.data } });
    if (!res || !res.ok) return penToast(`記事verse my pick に渡す用意ができませんでした: ${res && res.error}`);
    await chrome.tabs.create({ url: res.url });
    penToast(`記事verse my pick のページを開きました。開いたページが2分以内に受け取ります（${articlesNote(r)}）。受け取れなかったときは、もう一度押してください。`);
  }
  async function mypickDownload() {
    const r = await buildArticles();
    if (!r) return;
    const name = `pen-articles-${jstTodayStr()}.json`;
    downloadBlob(name, new Blob([JSON.stringify(r.data, null, 1)], { type: 'application/json' }));
    penToast(`⬇ 「${name}」をダウンロードしました（${articlesNote(r)}）。パソコンの「ダウンロード」フォルダに保存されています。`);
  }
  ACTIONS['mypick-handoff'] = mypickHandoff;
  ACTIONS['mypick-download'] = mypickDownload;

  ACTIONS['rel-download'] = download;
  ACTIONS['rel-handoff'] = handoff;
  ACTIONS['block-run'] = () => blockStart(false);
  ACTIONS['block-resume'] = () => blockStart(true);
  ACTIONS['block-stop'] = async () => { await chrome.runtime.sendMessage({ type: 'BLOCK_STOP' }); await render(); };
  document.addEventListener('change', async (e) => {
    const t = e.target;
    if (t && (t.id === 'relSort' || t.id === 'relKind')) { R.shown = 20; renderTable(); }
    if (t && t.id === 'relExportOut') S.settings = await PenStore.patchSettings({ relExportOut: t.checked });
    if (t && t.id === 'relBlocked') {
      S.settings = await PenStore.patchSettings({ relBlocked: C.blockedMode(t.value) });
      R.shown = 20; renderTable();
      PenFollowView.render();
    }
  });
  document.addEventListener('input', (e) => { if (e.target && e.target.id === 'relSearch') { R.shown = 20; renderTable(); } });
  document.addEventListener('click', (e) => { if (e.target && e.target.id === 'relMore') { R.shown += 50; renderTable(); }
    if (e.target && e.target.id === 'relBlockedMore') { R.bshown += 50; renderBlocked(); } });
  // 開いたときに読んでいる途中なら、進み具合を出し続ける
  document.addEventListener('pen-tab', (e) => {
    if (e.detail !== 'follow') return;
    if (R.blockQueue && !R.blockQueue.paused && R.blockQueue.items && R.blockQueue.items.length) bpoll();
  });

  return { render, load, R };
})();
