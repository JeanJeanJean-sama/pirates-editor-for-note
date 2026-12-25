/* ============================================================
 * links-record.js — 「つながり」のタブのいちばん上の「記録する」（1.1.0。拡張機能版だけ）
 *  ・フォロー・フォロワー／もらったスキ・コメント／自分からのスキ／自分からのコメント、から選んで、1つのボタンでまとめて記録する
 *  ・選んだもの：設定 linksPick。始める・やめる・続きから：background.js の LINKS_RUN・LINKS_STOP（kv の linksRun）
 *  ・読む順番は content.js の run：フォロー → もらった分 → 自分からの分
 * ============================================================ */
'use strict';

const PenLinksRecord = (() => {
  const L = { polling: false };
  const PICK = { follow: true, received: true, range: 'recent', likes: true, comments: false };
  const pick = () => { const p = { ...PICK, ...((S.settings && S.settings.linksPick) || {}) }; if (p.comments) p.likes = true; return p; };
  const ymd = (at) => { const d = PenRelationCalc.day(at); if (!d) return ''; const [y, m, x] = d.split('-').map(Number); return `${y}/${m}/${x}`; };
  const mins = (sec) => (sec < 60 ? '1分以内' : `約${fmt(Math.round(sec / 60))}分`);
  const SEC = { page: 1.2, article: 2.5 }; // 1回の問い合わせ・もらった分の1記事にかかる秒数の目安

  async function load() {
    const keys = ['linksRun', 'follow', 'followForce', 'followProgress', 'relArticles', 'relQueue', 'relProgress', 'outLikes', 'outComments', 'outQueue', 'outProgress'];
    const v = await Promise.all(keys.map((k) => NDB.kvGet(k, null)));
    keys.forEach((k, i) => { L[k] = v[i]; });
    const acc = S.me && S.me.urlname ? String(S.me.urlname).toLowerCase() : '';
    for (const k of ['follow', 'outLikes']) if (L[k] && acc && String(L[k].urlname).toLowerCase() !== acc) L[k] = null;
  }

  /** それぞれの今のようす：'active'（読んでいる・順番待ち）・'paused'・'failed'・'done'（この回で済んだ）・'' */
  function states() {
    const run = L.linksRun, at = run ? run.at : 0, st = {};
    const fp = L.followProgress || {};
    const fDone = !!(L.follow && run && Date.parse(L.follow.at) >= at);
    st.follow = !run || !run.opts.follow ? (L.followForce ? 'active' : '') : fDone ? 'done' : run.stopped ? 'paused' : fp.failed && fp.at >= at ? 'failed' : L.followForce ? 'active' : '';
    const of = (q, p) => (q ? (q.paused ? 'paused' : 'active') : p && p.finished && run && p.at >= at ? 'done' : '');
    st.received = of(L.relQueue, L.relProgress);
    const o = of(L.outQueue, L.outProgress), stage = L.outQueue && L.outQueue.stage;
    st.likes = L.outQueue && stage === 'comments' ? 'done' : o;
    st.comments = L.outQueue ? (L.outQueue.mode === 'both' ? o : '') : o === 'done' && L.outProgress.mode === 'both' ? 'done' : '';
    const all = Object.values(st);
    return { st, running: all.includes('active'), paused: !all.includes('active') && all.includes('paused') };
  }

  /** 進み具合の言葉（いま読んでいるもの） */
  function nowText(k) {
    const q = k === 'received' ? L.relQueue : L.outQueue;
    const count = () => `${fmt(q.total - q.items.length)} / ${fmt(q.total)}本`;
    if (k === 'follow') { const p = L.followProgress || {}; return p.side ? `${p.side === 'followers' ? 'フォロワー' : 'フォロー'}を読んでいます… ${fmt(p.done)}${p.total != null ? ` / ${fmt(p.total)}` : ''}人` : 'noteで読み始めるのを待っています…'; }
    if (k === 'likes') return L.outProgress && L.outProgress.likes ? `読んでいます… ${fmt(L.outProgress.likes)}本` : 'noteで読み始めるのを待っています…';
    if (k === 'received' && q.plan) return 'noteで読み始めるのを待っています…';
    return `読んでいます… ${count()}（残り ${mins(q.items.length * (k === 'received' ? SEC.article : PenRelationOut.SEC))}）`;
  }
  const failedText = (p) => (p && p.failed ? `（読めなかった記事 ${fmt(p.failed)}本。動作ログを見てください）` : '');

  function lastText(k) {
    if (k === 'follow') return L.follow ? ymd(L.follow.at) : '';
    if (k === 'received') return ymd(Object.values(L.relArticles || {}).map((a) => a.readAt).filter(Boolean).sort().pop());
    if (k === 'likes') return L.outLikes ? ymd(L.outLikes.at) : '';
    return ymd(Object.values(L.outComments || {}).map((a) => a.checkedAt).filter(Boolean).sort().pop());
  }

  /** 時間の目安。まだ数が分からないもの（はじめて読むもの）は unknown に入れる */
  function estimate(p) {
    let sec = 0; const unknown = [];
    if (p.follow) { const t = L.follow && L.follow.totals; if (t) sec += (Math.ceil((t.followers || 0) / 12) + Math.ceil((t.followings || 0) / 12)) * SEC.page; else unknown.push('フォロー・フォロワー'); }
    const l = latest();
    if (p.received) { if (l && l.items.length) sec += PenRelationCalc.plan(l.items, L.relArticles || {}, p.range).length * SEC.article; else unknown.push('もらったスキ・コメント'); }
    if (p.likes) { if (L.outLikes) sec += Math.ceil((Object.keys(L.outLikes.items).length + 1) / 100) * SEC.page; else unknown.push('自分からのスキ'); }
    if (p.comments) { if (L.outLikes) sec += PenRelationOut.commentPlan({ likes: L.outLikes, comments: L.outComments, myComments: S.myComments, me: L.outLikes.urlname, now: Date.now(), share: S.settings.recordMyComments !== false }).length * PenRelationOut.SEC; else unknown.push('自分からのコメント'); }
    return { sec, unknown };
  }

  function draw() {
    if (!$('#linksCard')) return;
    const { st, running, paused } = states(), p = pick();
    const first = Object.keys(st).find((k) => st[k] === 'active');
    const texts = { follow: null, received: L.relProgress, likes: null, comments: L.outProgress };
    for (const k of ['follow', 'received', 'likes', 'comments']) {
      const box = $(`#linksPick-${k}`), last = lastText(k), s = st[k];
      box.checked = !!p[k];
      box.disabled = running || (k === 'likes' && p.comments); // コメントを探すには、スキの一覧が要る
      const rec = last ? `最後の記録：${last}` : 'まだ記録がありません';
      const t = s === 'active' ? (k === first ? nowText(k) : '順番待ち') : s === 'paused' ? `途中でやめました　${rec}` : s === 'failed' ? `読めませんでした（動作ログを見てください）　${rec}` : s === 'done' ? `✓ 終わりました${failedText(texts[k])}　${rec}` : rec;
      const el = $(`#linksState-${k}`);
      el.textContent = t; el.classList.toggle('fl-progress', s === 'active' && k === first);
    }
    $('#linksRange').value = p.range; $('#linksRange').disabled = running;
    $('#linksRun').disabled = running || !(p.follow || p.received || p.likes);
    $('#linksRun').textContent = running ? '記録しています…' : '今すぐ記録する';
    $('#linksStop').hidden = !running; $('#linksResume').hidden = !paused;
    const e = estimate(p), any = p.follow || p.received || p.likes;
    $('#linksEst').textContent = running ? 'noteのページを閉じると止まり、次に開いたときに続きから読みます。' : !any ? '記録するものを選んでください。'
      : e.unknown.length ? `目安 ${e.sec ? `${mins(e.sec)}＋` : ''}はじめて読む分（${e.unknown.join('・')}）` : `目安 ${mins(e.sec)}`;
    if (!running && L.relProgress && L.relProgress.noSnapshot && L.linksRun && L.relProgress.at >= L.linksRun.at) $('#linksState-received').textContent = '毎日の記録がまだ無いので読めませんでした（設定の「noteから記録する」を見てください）';
  }

  async function render() { if (!$('#linksCard')) return; await load(); draw(); if (states().running) poll(); }

  const renderOthers = async () => {
    PenFollowView.render(); PenRelationView.render();
    // コメントのタブも、記録した分で描き直す（未返信・返信への返信・自分がコメントした記事）
    const [unreplied, mine, threads] = await Promise.all([NDB.getAll('unreplied'), NDB.getAll('myComments'), NDB.kvGet('threadReplies', {})]);
    S.unreplied = unreplied; S.myComments = mine; S.threadReplies = Object.values(threads || {}).sort((a, b) => (b.at || '').localeCompare(a.at || ''));
    renderComments();
  };
  async function poll() {
    if (L.polling) return;
    L.polling = true;
    let sig = JSON.stringify(states().st);
    try {
      for (;;) {
        await new Promise((r) => setTimeout(r, 2000));
        if (curTab() !== 'follow') continue;
        await load(); draw();
        const s = states(), now = JSON.stringify(s.st);
        if (!s.running) break;
        if (now !== sig) { sig = now; renderOthers(); } // 1つ終わるごとに、下の画面に出す
      }
    } finally { L.polling = false; renderOthers(); }
  }

  async function start(resume) {
    $('#linksRun').disabled = true;
    const r = await chrome.runtime.sendMessage({ type: 'LINKS_RUN', payload: resume ? { resume: true } : { opts: pick() } });
    await load(); draw();
    if (!r || !r.ok) { $('#linksEst').textContent = `始められませんでした: ${r && r.error}`; return; }
    if (!r.started) penToast('新しく読むものはありませんでした（スキ・コメントの数が前と同じです）。');
    poll();
  }

  ACTIONS['links-run'] = () => start(false);
  ACTIONS['links-resume'] = () => start(true);
  ACTIONS['links-stop'] = async () => { await chrome.runtime.sendMessage({ type: 'LINKS_STOP' }); await load(); draw(); };
  document.addEventListener('change', async (e) => {
    const id = (e.target && e.target.id) || '';
    if (id !== 'linksRange' && !id.startsWith('linksPick-')) return;
    const p = pick();
    if (id === 'linksRange') p.range = e.target.value === 'all' ? 'all' : 'recent'; else p[id.slice(10)] = e.target.checked;
    if (p.comments) p.likes = true;
    S.settings = await PenStore.patchSettings({ linksPick: p });
    draw();
  });

  return { render };
})();
