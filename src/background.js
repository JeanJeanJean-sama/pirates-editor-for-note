/* ============================================================
 * background.js — Service Worker
 *  ・content.js から届いたデータを IndexedDB（拡張機能の保存領域）に保存
 *  ・複数タブで同時に取得処理が走らないよう「ロック」を管理
 *  ・アイコンクリックでダッシュボードを開く（Pirates' Editor for note）
 *  ・未返信コメント数をアイコンのバッジに表示
 * note への通信はすべて content.js（note.com のページ内）で行い、ここでは行わない。
 * ============================================================ */
importScripts('db.js', 'data.js', 'store.js', 'threads.js', 'follow-calc.js', 'relation-calc.js', 'relation-out.js', 'relation-handoff.js', 'article-export.js'); // 保存処理は store.js（Webアプリ版と共通）

chrome.action.onClicked.addListener(() => {
  chrome.tabs.create({ url: chrome.runtime.getURL('src/dashboard.html') });
});

chrome.runtime.onInstalled.addListener(() => { refreshBadge(); cleanupBackfill(); });
chrome.runtime.onStartup.addListener(() => { refreshBadge(); cleanupBackfill(); });

/** v1.0.0：特典「過去の記録を埋める」（0.7.1〜0.8.0）の、取っている途中の一時の記録を片付ける（埋めた記録はそのまま） */
async function cleanupBackfill() {
  try { await PenStore.cleanupBackfill(); } catch (_) { /* 次に起動したとき */ }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handle(msg, sender)
    .then((r) => sendResponse({ ok: true, ...r }))
    .catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
  return true;
});

/* Followverse へワンクリックで渡す（1.1.0。relation-handoff.js）
 * 決めたアドレスのページ（manifest の externally_connectable）からだけ届く。
 * 画面で「Followverse で開く」を押してから2分以内・1回だけ、合言葉が合えば中身を返して消す */
chrome.runtime.onMessageExternal.addListener((msg, sender, sendResponse) => {
  (async () => {
    // 1.2.3：PEN_RELATIONS_GET（スキ・コメントをくれた人）と PEN_ARTICLES_GET（記事verse my pick の記事の一覧）。合言葉と置き場所は種類ごとに分ける
    const kind = msg && PenHandoff.kindOfType(msg.type);
    if (!kind) return { ok: false, error: 'type' };
    const K = PenHandoff.KINDS[kind];
    const origin = sender.origin || (sender.url ? new URL(sender.url).origin : '');
    const pending = await NDB.kvGet(K.kv, null);
    const c = PenHandoff.check(pending, { origin, token: msg.token });
    if (!c.ok) {
      if (c.error === 'expired') await NDB.kvSet(K.kv, null);
      return c;
    }
    await NDB.kvSet(K.kv, null); // 1回だけ
    if (kind === 'articles') await PenStore.appendLog('info', `Followverse（${origin}）の記事verse my pick に、自分の記事の一覧を渡しました（${(pending.data.articles || []).length}本）`);
    else await PenStore.appendLog('info', `Followverse（${origin}）に、スキ・コメントをくれた人の記録を渡しました（${(pending.data.people || []).length}人）`);
    return { ok: true, data: pending.data };
  })().then(sendResponse, (e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
  return true;
});

/** 保存の前の最後の見張り：直近の確認が「記録するアカウント」と違えば保存しない（v0.6.0 ⑫） */
const GUARDED = new Set(['SAVE_FINAL', 'FINAL_CANDIDATES', 'CUSTOM_FIX_CANDIDATES', 'SAVE_ME', 'SAVE_SNAPSHOT', 'SAVE_UNREPLIED', 'SAVE_MY_COMMENTS', 'SAVE_THREAD_REPLIES', 'SAVE_THREADS', 'SAVE_BODY', 'SAVE_FOLLOW', 'SAVE_REL', 'SAVE_BLOCK', 'SAVE_OUT_LIKES', 'SAVE_OUT_COMMENT', 'SAVE_QUICK', 'SAVE_MAGAZINES']);
const GUARDED_KV = new Set(['perk']);
let claimChain = Promise.resolve();
async function accountName() { const a = await NDB.kvGet('recordAccount', null); return a ? a.urlname : ''; }

async function handle(msg, sender) {
  const p = msg.payload || {};
  if ((GUARDED.has(msg.type) || (msg.type === 'SET_KV' && GUARDED_KV.has(p.key))) && !(await PenStore.gateOk())) {
    throw new Error('ACCOUNT_MISMATCH: 記録するアカウントと違うため記録しませんでした');
  }
  switch (msg.type) {
    case 'ACCOUNT_CHECK': { const r = await PenStore.checkAccount(p.me); await refreshBadge(); return r; }

    case 'GET_STATE': return { state: await PenStore.getState() };

    case 'ACQUIRE_LOCK': {
      const lock = await NDB.kvGet('lock', null);
      const now = Date.now();
      const tabId = sender.tab ? sender.tab.id : -1;
      if (lock && lock.until > now && lock.tabId !== tabId) return { granted: false };
      await NDB.kvSet('lock', { tabId, until: now + (p.ttlMs || 5 * 60e3) });
      return { granted: true };
    }
    case 'RELEASE_LOCK': await NDB.kvSet('lock', null); return {};

    case 'SAVE_ME': await PenStore.saveMe(p); return {};

    case 'SAVE_SNAPSHOT': await PenStore.saveSnapshot(PenStore.stamp(p.snapshot, await accountName())); return {};

    case 'SAVE_UNREPLIED': { const a = await accountName(); await PenStore.saveUnreplied(p.records.map((r) => PenStore.stamp(r, a))); await refreshBadge(); return {}; }

    case 'SAVE_MY_COMMENTS': { const a = await accountName(); await PenStore.saveMyComments(p.records.map((r) => PenStore.stamp(r, a))); return {}; }

    case 'SET_KV': await NDB.kvSet(p.key, p.value); return {};

    // 1.2.0 ひと目の画面：記録するアカウントのものだけ（GUARDED で見張る）
    case 'SAVE_QUICK': {
      const acc = await accountName();
      if (!acc || String(p.quick && p.quick.urlname).toLowerCase() !== String(acc).toLowerCase()) return { ok: false, error: '記録するアカウントと違うため記録しませんでした' };
      await NDB.kvSet('quick', p.quick); return { ok: true };
    }
    case 'SAVE_MAGAZINES': {
      const acc = await accountName();
      if (!acc || String(p.magazines && p.magazines.urlname).toLowerCase() !== String(acc).toLowerCase()) return { ok: false, error: '記録するアカウントと違うため記録しませんでした' };
      await NDB.kvSet('magazines', p.magazines); return { ok: true };
    }
    case 'RUN_QUICK': await NDB.kvSet('quickForce', true); return runNow(false);

    case 'SAVE_THREAD_REPLIES': await PenStore.saveThreadReplies(p.items); await refreshBadge(); return {};

    case 'SAVE_THREADS': await PenStore.saveThreads(p.noteKey, p.items); await refreshBadge(); return {};

    case 'LOG': await PenStore.appendLog(p.level, p.message); return {};

    // v0.6.2 M：前の日の記録の確定
    case 'FINAL_CANDIDATES': {
      const r = await PenStore.finalCandidates(p.today, p.max || 30, p.minDate || '');
      if (r.tooOld) await PenStore.appendLog('info', `1か月より前の記録 ${r.tooOld}日分は確定しませんでした（noteは古い日の「その日の終わり」の数字を返さないため。今の数字のままです）`);
      for (const x of r.skipped) await PenStore.appendLog('warn', `${x.date} の記録は確定しませんでした（${x.reason}）`);
      return { dates: r.dates };
    }
    case 'SAVE_FINAL': {
      const r = await PenStore.finalizeSnapshot(p.date, p.items, { statUpdatedAt: p.statUpdatedAt, refix: !!p.refix });
      if (r.done && r.missing.length) await PenStore.appendLog('warn', `${p.date} の確定：noteの答えに無い記事が ${r.missing.length}件あったので、Penの数字を残しました（${r.missing.slice(0, 3).join('、')}${r.missing.length > 3 ? ' など' : ''}）`);
      if (r.done && r.smaller.length) await PenStore.appendLog('warn', `${p.date} の確定：noteの数字がPenの記録より小さい記事が ${r.smaller.length}件ありました。noteの数字を使いました（${r.smaller.slice(0, 3).join('、')}${r.smaller.length > 3 ? ' など' : ''}）`);
      return r;
    }
    // v0.7.1：10月からの誤った記録の直し
    case 'CUSTOM_FIX_CANDIDATES': {
      const r = await PenStore.customFixCandidates(p.today, p.max || 30);
      for (const x of r.skipped) await PenStore.appendLog('warn', `${x.date} の記録は直しませんでした（${x.reason}）`);
      return { dates: r.dates };
    }
    case 'CUSTOM_FIX_FAIL': {
      const giveUp = await PenStore.customFixFailed(p.date);
      if (giveUp) await PenStore.appendLog('warn', `${p.date} の記録は、3回続けて直せなかったので、今の数字のままにしました（${p.reason || ''}）`);
      return { giveUp };
    }
    case 'FINAL_FAIL': {
      const giveUp = await PenStore.finalFailed(p.date);
      if (giveUp) await PenStore.appendLog('warn', `${p.date} の記録は、3回続けて確定できなかったので、今の数字のままにしました（${p.reason || ''}）`);
      return { giveUp };
    }

    // v0.6.2 K：通知の1ページ目を読む番か（タブが複数あっても順番に聞くので、1回だけ true になる）
    case 'CLAIM_QUICK_NOTICE': { const r = claimChain.then(() => PenStore.claimQuickNotice(p.everyMs)); claimChain = r.catch(() => {}); return r; }

    case 'RUN_NOW': return runNow(true);

    case 'SAVE_BODY': await PenStore.saveBody(PenStore.stamp(p.record, await accountName())); return {};

    case 'RUN_BODIES': {
      // p.keys: 保存したい記事キーの配列（ダッシュボードで「保存」を押したもの）
      const q = await NDB.kvGet('bodyQueue', []);
      await NDB.kvSet('bodyQueue', [...new Set([...q, ...(p.keys || [])])]);
      return runNow(false);
    }

    case 'RUN_PERK': await NDB.kvSet('perkForce', true); return runNow(false);

    // フォロー・フォロワーの一覧（試作・1.0.0 の後に入れる予定）。follow-calc.js
    case 'FOLLOW_STATE': { const [f, force] = await Promise.all([NDB.kvGet('follow', null), NDB.kvGet('followForce', false)]); return { stop: await NDB.kvGet('followStop', false), date: f && String(f.urlname).toLowerCase() === String(await accountName()).toLowerCase() ? f.date : '', force: !!force }; }
    case 'RUN_FOLLOW': await NDB.kvSet('followStop', false); await NDB.kvSet('followForce', true); await NDB.kvSet('followProgress', { requested: true, at: Date.now() }); return runNow(false);
    case 'SAVE_FOLLOW': {
      const [prev, people, logs, daily] = await Promise.all([NDB.kvGet('follow', null), NDB.kvGet('followPeople', {}), NDB.kvGet('followLog', []), NDB.kvGet('followDaily', {})]);
      const r = PenFollowCalc.merge(prev, p.got, people);
      await NDB.txMulti(['kv'], 'readwrite', ({ kv }) => {
        kv.put(r.follow, 'follow');
        kv.put(r.people, 'followPeople');
        kv.put(PenFollowCalc.addLog(logs, r.events), 'followLog');
        kv.put({ ...daily, [r.follow.date]: r.daily }, 'followDaily');
        kv.put(false, 'followForce');
      });
      return { events: r.events.length };
    }

    // 関係性の記録（1.1.0）。relation-calc.js。読む予定（relQueue）の先頭から1記事ずつ content.js が読む
    // 「記録する」（links-record.js）：選んだものをまとめて始める・やめる
    case 'LINKS_RUN': return linksStart(p || {});
    case 'LINKS_STOP': return linksStop();
    case 'RUN_RELATION': return relationStart(p || {});
    case 'FV_OFFER': { // 画面の「Followverse で開く」：渡す中身と合言葉を置く（2分・1回だけ）
      if (!p || !p.data || p.data.kind !== 'followverse-relations') throw new Error('渡す中身の形が違います');
      const token = PenHandoff.makeToken();
      await NDB.kvSet('fvHandoff', { token, at: Date.now(), data: p.data });
      return { token, url: PenHandoff.openUrl(chrome.runtime.id, token) };
    }
    case 'FV_ARTICLES_OFFER': { // 1.2.3 画面の「my pick を作る」：記事の一覧と合言葉を置く（2分・1回だけ。置き場所は FV_OFFER と別）
      const why = PenArticles.invalid(p && p.data);
      if (why) throw new Error(`渡す中身の形が違います（${why}）`);
      const token = PenHandoff.makeToken();
      await NDB.kvSet(PenHandoff.KINDS.articles.kv, { token, at: Date.now(), data: p.data });
      return { token, url: PenHandoff.openUrl(chrome.runtime.id, token, PenHandoff.URL_FV, 'articles') };
    }
    case 'REL_STOP': {
      const q = await NDB.kvGet('relQueue', null);
      if (q) await NDB.kvSet('relQueue', { ...q, paused: true });
      await NDB.kvSet('relForce', false);
      await NDB.kvSet('relProgress', { stopped: true, done: q ? q.total - q.items.length : 0, total: q ? q.total : 0, at: Date.now() });
      return {};
    }
    case 'REL_NEXT': {
      const q = await NDB.kvGet('relQueue', null);
      if (!q || q.paused) { await NDB.kvSet('relForce', false); return { end: true }; }
      if (q.plan) { // 入れたばかりで毎日の記録が無かったとき：その記録が済んだここで、読む記事を決める
        const snap = (await PenStore.getState()).latestSnapshot, acc = await accountName();
        if (!acc || !snap || !snap.items.length) {
          await NDB.txMulti(['kv'], 'readwrite', ({ kv }) => { kv.put(null, 'relQueue'); kv.put(false, 'relForce'); kv.put({ finished: true, noSnapshot: true, done: 0, total: 0, at: Date.now() }, 'relProgress'); });
          return { end: true };
        }
        const items = PenRelationCalc.plan(snap.items, await NDB.kvGet('relArticles', {}), q.range);
        await NDB.kvSet('relQueue', { ...q, plan: false, urlname: acc, total: items.length, items });
        return handle(msg, sender);
      }
      if (String(q.urlname).toLowerCase() !== String(await accountName()).toLowerCase()) return { end: true, other: true };
      if (!q.items.length) {
        await NDB.txMulti(['kv'], 'readwrite', ({ kv }) => { kv.put(null, 'relQueue'); kv.put(false, 'relForce'); kv.put({ finished: true, done: q.total, total: q.total, failed: q.failed || 0, at: Date.now() }, 'relProgress'); });
        return { end: true, finished: true, total: q.total, failed: q.failed || 0 };
      }
      return { item: q.items[0], done: q.total - q.items.length, total: q.total };
    }
    case 'SAVE_REL': {
      const [q, arts, people] = await Promise.all([NDB.kvGet('relQueue', null), NDB.kvGet('relArticles', {}), NDB.kvGet('relPeople', {})]);
      if (!q || !q.items.length || q.items[0].key !== p.key) return { skipped: true };
      const items = q.items.slice(1);
      const failed = (q.failed || 0) + (p.error ? 1 : 0);
      await NDB.txMulti(['kv'], 'readwrite', ({ kv }) => {
        if (p.got) {
          const r = PenRelationCalc.mergeArticle(people, { ...p.got, like: q.items[0].like, comment: q.items[0].comment });
          kv.put({ ...arts, [p.key]: r.article }, 'relArticles');
          kv.put({ ...people, ...r.people }, 'relPeople');
        }
        kv.put({ ...q, items, failed }, 'relQueue');
        kv.put({ done: q.total - items.length, total: q.total, key: p.key, failed, at: Date.now() }, 'relProgress');
      });
      return { left: items.length };
    }

    // 自分がスキ・コメントした人（1.1.0）。relation-out.js。スキの一覧をまとめて読み、続けて記事を1本ずつ読んで自分のコメントを探す
    case 'RUN_OUT': return outStart(p || {});
    case 'OUT_STOP': {
      const q = await NDB.kvGet('outQueue', null);
      if (q) await NDB.kvSet('outQueue', { ...q, paused: true });
      await NDB.kvSet('outForce', false);
      return {};
    }
    case 'OUT_NEXT': {
      const q = await NDB.kvGet('outQueue', null);
      if (!q || q.paused) { await NDB.kvSet('outForce', false); return { end: true }; }
      if (!q.urlname) { const acc = await accountName(); if (!acc) return { end: true }; q.urlname = acc; await NDB.kvSet('outQueue', q); } // 入れたばかりのとき
      if (String(q.urlname).toLowerCase() !== String(await accountName()).toLowerCase()) return { end: true, other: true };
      if (q.stage === 'likes') return { stage: 'likes' };
      if (!q.items.length) return outFinish(q);
      return { item: q.items[0] };
    }
    case 'SAVE_OUT_LIKES': {
      const [q, oldPeople, comments] = await Promise.all([NDB.kvGet('outQueue', null), NDB.kvGet('outPeople', {}), NDB.kvGet('outComments', {})]);
      if (!q || q.stage !== 'likes') return { skipped: true };
      const rec = PenRelationOut.likesRecord({ urlname: q.urlname, got: p.got, at: new Date().toISOString() });
      const items = q.mode === 'likes' ? [] : PenRelationOut.commentPlan({ likes: rec.likes, comments, myComments: await NDB.getAll('myComments'), me: q.urlname, now: Date.now(), share: await shareMine() });
      await NDB.txMulti(['kv'], 'readwrite', ({ kv }) => {
        kv.put(rec.likes, 'outLikes');
        kv.put({ ...oldPeople, ...rec.people }, 'outPeople');
        kv.put({ ...q, stage: 'comments', items, total: items.length }, 'outQueue');
      });
      return { likes: Object.keys(rec.likes.items).length, comments: items.length };
    }
    case 'SAVE_OUT_COMMENT': {
      const [q, oc] = await Promise.all([NDB.kvGet('outQueue', null), NDB.kvGet('outComments', {})]);
      if (!q || !q.items.length || q.items[0].key !== p.key) return { skipped: true };
      const it = q.items[0];
      const share = !!p.got && await shareMine();
      if (share && (p.got.list || []).length) { // コメントのタブの「自分がコメントした記事」にも入れる（同じコメントは1件にまとまる）
        const [likes, outPeople] = await Promise.all([NDB.kvGet('outLikes', null), NDB.kvGet('outPeople', {})]);
        const recs = PenRelationOut.myRecords({ key: it.key, who: it.who, author: (outPeople[it.who] || {}).urlname, like: likes && likes.items[it.key], got: p.got, now: new Date().toISOString() });
        await PenStore.saveMyComments(recs.map((r) => PenStore.stamp(r, q.urlname)));
      }
      await NDB.txMulti(['kv'], 'readwrite', ({ kv }) => {
        // 読めなかった（エラー）記事は記録しない（次にまた探す）
        if (p.got) kv.put({ ...oc, [it.key]: PenRelationOut.commentEntry(it, p.got, new Date().toISOString(), share) }, 'outComments');
        kv.put({ ...q, items: q.items.slice(1), failed: (q.failed || 0) + (p.error ? 1 : 0) }, 'outQueue');
      });
      return { left: q.items.length - 1 };
    }

    // ブロックした人を調べる（1.1.0）。relation-calc.js の blockTargets。調べる予定（blockQueue）の先頭から1人ずつ content.js が読む
    case 'BLOCK_PLAN': { const t = await blockPlan(p || {}); return { count: t.items.length, minutes: PenRelationCalc.blockMinutes(t.items.length), noAccount: t.noAccount, noFollow: t.noFollow }; }
    case 'RUN_BLOCK': return blockStart(p || {});
    case 'BLOCK_STOP': {
      const q = await NDB.kvGet('blockQueue', null);
      if (q) await NDB.kvSet('blockQueue', { ...q, paused: true });
      await NDB.kvSet('blockForce', false);
      await NDB.kvSet('blockProgress', { stopped: true, done: q ? q.total - q.items.length : 0, total: q ? q.total : 0, at: Date.now(), ...(p && p.reason ? { reason: String(p.reason).slice(0, 200) } : {}) });
      return {};
    }
    case 'BLOCK_NEXT': {
      const q = await NDB.kvGet('blockQueue', null);
      if (!q || q.paused) { await NDB.kvSet('blockForce', false); return { end: true }; }
      if (String(q.urlname).toLowerCase() !== String(await accountName()).toLowerCase()) return { end: true, other: true };
      if (!q.items.length) {
        const found = Object.values(await NDB.kvGet('blockCheck', {})).filter((c) => c && c.blocked && Date.parse(c.checkedAt) >= Date.parse(q.startedAt)).length;
        const done = { finished: true, done: q.total, total: q.total, failed: q.failed || 0, missing: q.missing || 0, found, at: Date.now() };
        await NDB.txMulti(['kv'], 'readwrite', ({ kv }) => { kv.put(null, 'blockQueue'); kv.put(false, 'blockForce'); kv.put(done, 'blockProgress'); });
        return { end: true, ...done };
      }
      return { item: q.items[0], done: q.total - q.items.length, total: q.total };
    }
    case 'SAVE_BLOCK': {
      const [q, bc] = await Promise.all([NDB.kvGet('blockQueue', null), NDB.kvGet('blockCheck', {})]);
      if (!q || !q.items.length || q.items[0].id !== p.id) return { skipped: true };
      const items = q.items.slice(1);
      const failed = (q.failed || 0) + (p.error ? 1 : 0), missing = (q.missing || 0) + (p.got && p.got.missing ? 1 : 0);
      await NDB.txMulti(['kv'], 'readwrite', ({ kv }) => {
        // 読めなかった（エラー）人は記録しない（次にまた調べる）。退会などで無い人は「読めなかった」として記録し、30日は調べ直さない
        if (p.got) kv.put({ ...bc, [q.items[0].id]: PenRelationCalc.blockEntry(q.items[0], p.got, new Date().toISOString()) }, 'blockCheck');
        kv.put({ ...q, items, failed, missing }, 'blockQueue');
        kv.put({ done: q.total - items.length, total: q.total, failed, missing, at: Date.now() }, 'blockProgress');
      });
      if (p.got && p.got.blocked) await dropBlockedPending(p.id);
      return { left: items.length };
    }

    case 'CLEAR_BODY_QUEUE': await NDB.kvSet('bodyQueue', []); return {};

    case 'REFRESH_BADGE': await refreshBadge(); return {};

    case 'RUN_DONE': {
      // 「今すぐ取得」のために開いたタブなら閉じる
      const autoTabId = await NDB.kvGet('autoTabId', null);
      if (sender.tab && sender.tab.id === autoTabId) {
        await NDB.kvSet('autoTabId', null);
        chrome.tabs.remove(sender.tab.id).catch(() => {});
      }
      return {};
    }

    default: throw new Error(`unknown message: ${msg.type}`);
  }
}

/** 関係性の記録を始める（1.1.0）。range：'recent'（最近の50本）・'all'。resume：止めたところから */
async function relationStart(p, go = true) {
  const q = await NDB.kvGet('relQueue', null);
  const acc = await accountName();
  if (p.resume && q && q.items.length && String(q.urlname).toLowerCase() === String(acc).toLowerCase()) {
    await NDB.kvSet('relQueue', { ...q, paused: false });
  } else {
    const state = await PenStore.getState();
    const snap = state.latestSnapshot;
    if (!snap || !snap.items.length) return { count: 0, noSnapshot: true };
    if (!acc) return { count: 0, noAccount: true };
    const items = PenRelationCalc.plan(snap.items, await NDB.kvGet('relArticles', {}), p.range === 'all' ? 'all' : 'recent');
    if (!items.length) { await NDB.kvSet('relProgress', { finished: true, done: 0, total: 0, at: Date.now() }); return { count: 0 }; }
    await NDB.kvSet('relQueue', { urlname: acc, range: p.range === 'all' ? 'all' : 'recent', startedAt: new Date().toISOString(), total: items.length, items, failed: 0, paused: false });
  }
  await NDB.kvSet('relForce', true);
  const cur = await NDB.kvGet('relQueue', null);
  await NDB.kvSet('relProgress', { requested: true, done: cur.total - cur.items.length, total: cur.total, at: Date.now() });
  // 読み終わるまで待たずに返す（画面は relQueue・relProgress を見て進み具合を出す）
  if (go) runNow(false).catch((e) => PenStore.appendLog('warn', `スキ・コメントをくれた人の記録を始められませんでした: ${e.message}`));
  return { count: cur.items.length };
}

/** ブロックしたかを調べる人を選ぶ（1.1.0）。all：全員を調べ直す */
async function blockPlan(p) {
  const acc = await accountName();
  if (!acc) return { items: [], noAccount: true };
  const [follow, followPeople, relPeople, blockCheck] = await Promise.all([NDB.kvGet('follow', null), NDB.kvGet('followPeople', {}), NDB.kvGet('relPeople', {}), NDB.kvGet('blockCheck', {})]);
  // ほかのアカウントのつながりの記録は使わない（今のフォロー・フォロワーを除けないので、前の人も分からない）
  const mine = follow && String(follow.urlname).toLowerCase() === String(acc).toLowerCase() ? follow : null;
  const items = PenRelationCalc.blockTargets({ follow: mine, followPeople: mine ? followPeople : {}, relPeople, blockCheck, me: acc, now: Date.now(), all: !!p.all });
  return { items, acc, noFollow: !mine };
}

/** 見つけた自分のコメントを、コメントのタブにも記録するか（設定の「自分のコメントを記録する」） */
async function shareMine() { return (await PenStore.getState()).settings.recordMyComments !== false; }

/** ブロックした人だと分かったら、その人のコメントを「未返信」から外す（1.1.0） */
async function dropBlockedPending(id) {
  let n = 0;
  for (const u of await NDB.getAll('unreplied')) {
    const keep = (u.pending || []).filter((c) => PenRelationCalc.pid(c.byUrlname) !== id);
    if (keep.length !== (u.pending || []).length) { n++; await NDB.put('unreplied', { ...u, pending: keep }); }
  }
  if (n) await refreshBadge();
}

/**
 * 「記録する」（1.1.0。links-record.js）：選んだものの印と読む予定を作り、note のページで1回だけ動かす
 * p：{ opts:{ follow, received, range, likes, comments } } か { resume: true }。kv linksRun：{ opts, at, stopped }
 */
async function linksStart(p) {
  let follow = false, need = false;
  if (p.resume) {
    const [run, f, rq, oq] = await Promise.all(['linksRun', 'follow', 'relQueue', 'outQueue'].map((k) => NDB.kvGet(k, null)));
    // フォロー・フォロワーは途中からは読めないので、済んでいなければ始めから
    if (run) { follow = !!run.stopped && run.opts.follow && !(f && Date.parse(f.at) >= run.at); await NDB.kvSet('linksRun', { ...run, stopped: false }); }
    if (rq) { await NDB.kvSet('relQueue', { ...rq, paused: false }); await NDB.kvSet('relForce', true); need = true; }
    if (oq) { await NDB.kvSet('outQueue', { ...oq, paused: false }); await NDB.kvSet('outForce', true); need = true; }
  } else {
    const o = p.opts || {};
    const opts = { follow: !!o.follow, received: !!o.received, range: o.range === 'all' ? 'all' : 'recent', likes: !!(o.likes || o.comments), comments: !!o.comments };
    await NDB.kvSet('linksRun', { opts, at: Date.now(), stopped: false });
    // 前に途中でやめた予定は片付ける（読み終えた分は記録してあるので、次は残りだけになる）
    for (const k of ['relQueue', 'outQueue']) await NDB.kvSet(k, null);
    for (const k of ['relForce', 'outForce', 'followForce']) await NDB.kvSet(k, false);
    follow = opts.follow;
    if (opts.received) {
      const r = await relationStart({ range: opts.range }, false);
      if (r.count) need = true;
      else if (r.noSnapshot || r.noAccount) { // 入れたばかり：毎日の記録が先に動くので、そのあとで読む記事を決める（REL_NEXT）
        await NDB.kvSet('relQueue', { urlname: '', plan: true, range: opts.range, startedAt: new Date().toISOString(), total: 0, items: [], failed: 0, paused: false });
        await NDB.kvSet('relForce', true); need = true;
      }
    }
    if (opts.likes) {
      const mode = opts.comments ? 'both' : 'likes';
      const r = await outStart({ mode }, false);
      if (r.noAccount) { await NDB.kvSet('outQueue', { urlname: '', mode, stage: 'likes', total: 0, items: [], failed: 0, paused: false }); await NDB.kvSet('outProgress', null); await NDB.kvSet('outForce', true); }
      need = true;
    }
  }
  await NDB.kvSet('followStop', false);
  if (follow) { await NDB.kvSet('followForce', true); await NDB.kvSet('followProgress', { requested: true, at: Date.now() }); need = true; }
  if (need) runNow(false).catch((e) => PenStore.appendLog('warn', `つながりの記録を始められませんでした: ${e.message}`));
  return { started: need };
}
async function linksStop() {
  const run = await NDB.kvGet('linksRun', null);
  if (run) await NDB.kvSet('linksRun', { ...run, stopped: true });
  await NDB.kvSet('followStop', true); // 読んでいる途中のフォロー・フォロワーも止める（content.js の checkFollow）
  await NDB.kvSet('followForce', false);
  for (const [k, f] of [['relQueue', 'relForce'], ['outQueue', 'outForce']]) {
    const q = await NDB.kvGet(k, null);
    if (q) await NDB.kvSet(k, { ...q, paused: true });
    await NDB.kvSet(f, false);
  }
  return {};
}

/** 自分がスキ・コメントした人を読み始める（1.1.0）。mode：'likes'＝スキだけ・'both'＝コメントも探す。resume：止めたところから */
async function outStart(p, go = true) {
  const acc = await accountName();
  if (!acc) return { noAccount: true };
  const q = await NDB.kvGet('outQueue', null);
  if (p.resume && q && String(q.urlname).toLowerCase() === String(acc).toLowerCase()) await NDB.kvSet('outQueue', { ...q, paused: false });
  else await NDB.kvSet('outQueue', { urlname: acc, mode: p.mode === 'likes' ? 'likes' : 'both', stage: 'likes', total: 0, items: [], failed: 0, paused: false });
  await NDB.kvSet('outProgress', null);
  await NDB.kvSet('outForce', true);
  if (go) runNow(false).catch((e) => PenStore.appendLog('warn', `自分がスキ・コメントした人を読み始められませんでした: ${e.message}`));
  return { started: true };
}
async function outFinish(q) {
  const likes = await NDB.kvGet('outLikes', null);
  const done = { finished: true, mode: q.mode, likes: likes ? Object.keys(likes.items).length : 0, total: q.total, failed: q.failed || 0, at: Date.now() };
  await NDB.txMulti(['kv'], 'readwrite', ({ kv }) => { kv.put(null, 'outQueue'); kv.put(false, 'outForce'); kv.put(done, 'outProgress'); });
  return { end: true, ...done };
}

/** ブロックした人を調べ始める（1.1.0）。resume：止めたところから */
async function blockStart(p) {
  const q = await NDB.kvGet('blockQueue', null);
  const acc = await accountName();
  if (p.resume && q && q.items.length && String(q.urlname).toLowerCase() === String(acc).toLowerCase()) {
    await NDB.kvSet('blockQueue', { ...q, paused: false });
  } else {
    const t = await blockPlan(p);
    if (t.noAccount) return { count: 0, noAccount: true };
    if (!t.items.length) { await NDB.kvSet('blockProgress', { finished: true, done: 0, total: 0, at: Date.now() }); return { count: 0 }; }
    await NDB.kvSet('blockQueue', { urlname: acc, all: !!p.all, startedAt: new Date().toISOString(), total: t.items.length, items: t.items, failed: 0, missing: 0, paused: false });
  }
  await NDB.kvSet('blockForce', true);
  const cur = await NDB.kvGet('blockQueue', null);
  await NDB.kvSet('blockProgress', { requested: true, done: cur.total - cur.items.length, total: cur.total, at: Date.now() });
  runNow(false).catch((e) => PenStore.appendLog('warn', `ブロックした人を調べ始められませんでした: ${e.message}`));
  return { count: cur.items.length };
}

/** 「今すぐ取得」：開いている note タブで実行。なければ note のダッシュボードを裏で開く */
async function runNow(forceAll) {
  if (forceAll) await NDB.kvSet('forceRun', true);
  const tabs = await chrome.tabs.query({ url: 'https://note.com/*' });
  for (const t of tabs) {
    try {
      await chrome.tabs.sendMessage(t.id, { type: 'RUN', force: !!forceAll });
      return { via: 'existing-tab' };
    } catch (_) { /* content script 未注入のタブは飛ばす */ }
  }
  // note のトップページは読み込み時に認証トークンを用意するので、そこで取得する（完了後に自動で閉じる）
  const tab = await chrome.tabs.create({ url: 'https://note.com/', active: false });
  await NDB.kvSet('autoTabId', tab.id);
  return { via: 'new-tab' };
}

async function refreshBadge() {
  try {
    // 別のアカウントでログイン中だったので記録しなかったとき：「!」で気づけるようにする（v0.6.0 ⑫）
    const mm = await NDB.kvGet('accountMismatch', null);
    if (mm) {
      await chrome.action.setBadgeText({ text: '!' });
      await chrome.action.setBadgeBackgroundColor({ color: '#b35c00' });
      await chrome.action.setTitle({ title: `Pirates' Editor for note：別のアカウント（@${mm.urlname}）でログイン中だったので記録しませんでした。記録するのは @${mm.expected} です。` });
      return;
    }
    await chrome.action.setTitle({ title: "Pirates' Editor for note を開く" });
    const n = await PenStore.unrepliedCount();
    await chrome.action.setBadgeText({ text: n > 0 ? String(n > 99 ? '99+' : n) : '' });
    await chrome.action.setBadgeBackgroundColor({ color: '#e34948' });
  } catch (_) { /* noop */ }
}
