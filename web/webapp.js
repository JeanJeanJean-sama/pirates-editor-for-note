/* ============================================================
 * webapp.js — Web版だけの処理（dashboard.js / views.js / bodies.js の後に読み込む）
 *  ・ブックマークレット「Penで記録」から渡されたデータの取り込み（URLの # の後ろ）
 *  ・ブラウザに「消さないで」と申請（永続ストレージ）
 *  ・バックアップの共有（Googleドライブ等に保存）とバックアップの催促
 *  ・オフラインで開けるようにする（Service Worker）
 * ============================================================ */
'use strict';

const BACKUP_REMIND_DAYS = 14;

/* ---------- 取り込み ---------- */
async function decodePayload(str) {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '==='.slice((b64.length + 3) % 4));
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text());
}

function toast(text, isError) {
  let el = document.getElementById('penToast');
  if (!el) { el = document.createElement('div'); el.id = 'penToast'; el.className = 'toast'; document.body.appendChild(el); }
  el.textContent = text;
  el.classList.toggle('error', !!isError);
  el.hidden = false;
  clearTimeout(el._t);
  el._t = setTimeout(() => { el.hidden = true; }, 6000);
}

/* ---------- v1.0.0：受け取ったデータの中身を確かめる ----------
 * 「#pen=…」は誰でも作れるので、ブックマークレットが作る形のものだけを取り込む。
 * 形・型・長さ・日付の書き方を見て、リンク（url など）は https:// で始まるものだけを許す。合わなければ何も取り込まない */
const PAYLOAD_MAX_CHARS = 30e6; // 受け取った文字の長さの上限（記事が数千本でも収まる大きさ）
const URL_FIELDS = new Set(['url', 'noteUrl', 'link', 'eyecatch', 'absoluteUrl']);
const BAD_FIELDS = new Set(['__proto__', 'constructor', 'prototype']);
const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isCount = (v) => v == null || (typeof v === 'number' && Number.isFinite(v) && v >= 0);
/** 全体をたどって、型・長さ・リンクを確かめる。合わなければ理由 */
function walkPayload(v, depth = 0, name = '') {
  if (depth > 10) return '入れ子が深すぎる';
  if (v === null || typeof v === 'boolean') return '';
  if (typeof v === 'number') return Number.isFinite(v) ? '' : `${name} が数ではない`;
  if (typeof v === 'string') {
    if (v.length > 20000) return `${name} が長すぎる`;
    if (URL_FIELDS.has(name) && v !== '' && !/^https:\/\//i.test(v)) return `${name} が https:// で始まっていない`;
    return '';
  }
  if (Array.isArray(v)) {
    if (v.length > 100000) return `${name} の数が多すぎる`;
    for (const x of v) { const why = walkPayload(x, depth + 1, name); if (why) return why; }
    return '';
  }
  if (typeof v === 'object') {
    const keys = Object.keys(v);
    if (keys.length > 300) return `${name} の項目が多すぎる`;
    for (const k of keys) {
      if (BAD_FIELDS.has(k)) return `使えない項目（${k}）がある`;
      const why = walkPayload(v[k], depth + 1, k);
      if (why) return why;
    }
    return '';
  }
  return `${name} の型が違う`;
}
/** ブックマークレットが作る形か。合えば ''、合わなければ理由（テストで直接呼べる） */
function checkPayload(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d)) return '形が違う';
  if (d.app !== 'pen-web') return 'Penのデータではない';
  if (d.v !== undefined && d.v !== 1) return '知らない版の形';
  const why = walkPayload(d);
  if (why) return why;
  const me = d.me, sn = d.snapshot;
  if (!me || typeof me.urlname !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(me.urlname)) return 'アカウントの名前が無い・形が違う';
  if (me.nickname != null && typeof me.nickname !== 'string') return '表示名の形が違う';
  if (!isCount(me.followerCount)) return 'フォロワー数の形が違う';
  if (!sn || typeof sn !== 'object' || !isDay(sn.date) || !Array.isArray(sn.items)) return '毎日の記録の形が違う';
  if (!isCount(sn.followerCount)) return '毎日の記録のフォロワー数の形が違う';
  for (const i of sn.items) {
    if (!i || typeof i !== 'object' || typeof i.key !== 'string' || !/^[0-9A-Za-z_-]{0,40}$/.test(i.key)) return '記事のキーの形が違う';
    if (!['imp', 'pv', 'like', 'comment', 'sales'].every((k) => isCount(i[k]))) return '記事の数字の形が違う';
    if (i.title != null && typeof i.title !== 'string') return '記事の題名の形が違う';
  }
  for (const k of ['unreplied', 'myComments', 'threads', 'finals', 'logs', 'threadReplies']) if (d[k] != null && !Array.isArray(d[k])) return `${k} の形が違う`;
  for (const f of d.finals || []) {
    if (!f || !isDay(f.date) || !Array.isArray(f.cols) || !Array.isArray(f.rows)) return '確定の記録の形が違う';
    if (!f.rows.every((r) => Array.isArray(r) && r.length === f.cols.length)) return '確定の記録の行の形が違う';
  }
  for (const t of d.threads || []) if (!t || typeof t.noteKey !== 'string' || !Array.isArray(t.items || [])) return 'やり取りの判定の形が違う';
  for (const l of d.logs || []) if (!l || !['info', 'warn', 'error'].includes(l.level) || typeof l.message !== 'string') return '動作ログの形が違う';
  if (d.perk != null && (typeof d.perk !== 'object' || Array.isArray(d.perk))) return '称号の確認の形が違う';
  if (d.lookAt != null && !isCount(d.lookAt)) return '時刻の形が違う';
  return '';
}

async function importFromHash() {
  const m = location.hash.match(/^#pen=([A-Za-z0-9_-]+)$/);
  if (!m) return;
  if (m[1].length > PAYLOAD_MAX_CHARS) { history.replaceState(null, '', location.pathname + location.search); toast('受け取ったデータが大きすぎるので、取り込みませんでした。', true); return; }
  history.replaceState(null, '', location.pathname + location.search); // データをURLに残さない
  let data;
  try {
    data = await decodePayload(m[1]);
  } catch (e) {
    toast(`データを読み込めませんでした（${e.message}）。もう一度「Penで記録」をタップしてください。`, true);
    return;
  }
  const bad = checkPayload(data);
  if (bad) {
    await PenStore.appendLog('warn', `受け取ったデータの中身が「Penで記録」の形と違ったので、何も取り込みませんでした（${bad}）`);
    await load();
    toast(`Penのデータではありませんでした（${bad}）。何も取り込んでいません。`, true);
    return;
  }

  // 記録するアカウントの確認（v0.6.0 ⑫）：違うアカウントのデータは何も取り込まない
  const chk = await PenStore.checkAccount(data.me);
  if (!chk.ok) {
    await PenStore.appendLog('warn', `別のアカウント（@${data.me.urlname}）でログイン中だったので記録しませんでした（記録するアカウントは @${chk.account.urlname}）`);
    await load();
    toast(`別のアカウント（@${data.me.urlname}）でログイン中だったので記録しませんでした。記録するのは @${chk.account.urlname} です。`, true);
    return;
  }
  const acc = chk.account.urlname;
  const custom = data.via === 'custom'; // v0.7.1 のブックマークレット（CUSTOM で取った数字）
  const st = (r) => PenStore.stamp(r, acc);
  await PenStore.saveMe(data.me);
  // v1.0.0：おかしな答え（記事数が大きく減った・PV が減った）は記録しない（store.js の oddCheck）。ほかのものは取り込む
  let refused = '';
  try { await PenStore.saveSnapshot(st(data.snapshot)); } catch (e) {
    if (!/^ODD_ANSWER:/.test(String(e && e.message))) throw e;
    refused = String(e.message).replace(/^ODD_ANSWER:\s*/, '');
    await PenStore.appendLog('warn', `noteの答えが前の記録と比べておかしかったので、今日の記録はしませんでした（${refused}）。次に「Penで記録」を押したときに、もう一度聞きます`);
  }
  if (data.unreplied && data.unreplied.length) await PenStore.saveUnreplied(data.unreplied.map(st));
  if (data.myComments && data.myComments.length) await PenStore.saveMyComments(data.myComments.map(st));
  // v0.6.2 M：前の日の記録の確定（Web版に記録がある日だけ。記録のない日は作らない）
  if (data.finals && data.finals.length) {
    const meta = new Map([...(data.snapshot.items || []).map((i) => [i.key, i]), ...data.finals.flatMap((f) => (f.arts || []).map((a) => [a.key, a]))]);
    let fin = 0, fixed = 0;
    for (const f of data.finals) {
      const ci = Object.fromEntries((f.cols || []).map((c, i) => [c, i]));
      const items = (f.rows || []).map((r) => { const k = r[ci.key], m = meta.get(k) || {}; return { key: k, title: m.title || '', url: m.url || '', status: m.status || '', publishedAt: m.publishedAt || '', imp: r[ci.imp] || 0, pv: r[ci.pv] || 0, like: r[ci.like] || 0, comment: r[ci.comment] || 0, sales: r[ci.sales] || 0 }; });
      const cur = await NDB.get('snapshots', f.date);
      // v0.7.1：新しいブックマークレット（CUSTOM）の答えなら、10/1 からの ALL で記録した日を、確定済みでも直す
      const refix = custom && cur && f.date >= PenStore.CUSTOM_FIX_FROM && !PenStore.isCustom(cur);
      if (!cur || (cur.final && !refix)) continue;
      const why = PenStore.finalBlock(cur, acc, new Map((await NDB.getAll('articles')).map((a) => [a.key, a])));
      if (why) { await PenStore.appendLog('warn', `${f.date} の記録は確定しませんでした（${why}）`); continue; }
      const r = await PenStore.finalizeSnapshot(f.date, items, { statUpdatedAt: f.statUpdatedAt, refix, source: custom ? 'note-custom' : 'note-day-end' });
      if (!r.done) continue;
      if (refix && f.date >= PenStore.CUSTOM_FIX_FROM) fixed++; else fin++;
      if (r.missing.length) await PenStore.appendLog('warn', `${f.date} の確定：noteの答えに無い記事が ${r.missing.length}件あったので、Penの数字を残しました`);
      if (r.smaller.length) await PenStore.appendLog('warn', `${f.date} の確定：noteの数字がPenの記録より小さい記事が ${r.smaller.length}件ありました。noteの数字を使いました`);
    }
    if (fin) await PenStore.appendLog('info', `前の日の記録を確定しました（${fin}日分）`);
    if (fixed) await PenStore.appendLog('info', `10月からの記録を、noteの正しい累計で直しました（${fixed}日分）`);
  }
  if (data.lookAt) await NDB.kvSet('lastCommentLookAt', data.lookAt); // v0.6.2 K：最後にコメントを確かめた時刻
  if (data.threadReplies && data.threadReplies.length) await PenStore.saveThreadReplies(data.threadReplies); // 0.6.1 までのブックマークレット
  for (const t of data.threads || []) await PenStore.saveThreads(t.noteKey, t.items); // v0.6.2 J：やり取りの判定の結果
  if (data.perk) await NDB.kvSet('perk', data.perk);
  for (const l of data.logs || []) await PenStore.appendLog(l.level, l.message);
  if (!refused) await PenStore.appendLog('info', `記録を取り込みました（${data.snapshot.items.length}記事）`);
  await requestPersist();
  await load();
  if (window.PenPerks) await window.PenPerks.reload();
  await NDB.kvSet('collectorOutdated', !!(data.cid && self.PEN_COLLECTOR && data.cid !== self.PEN_COLLECTOR));
  showCollectorNotice();
  if (refused) toast(`noteの答えがおかしかったので、今日の記録はしませんでした（${refused}）。少し時間をおいて、もう一度「Penで記録」を押してください。`, true);
  else toast(`記録しました（${data.snapshot.items.length}記事${data.unreplied ? `、コメント確認 ${data.unreplied.length}記事` : ''}）`);
}

/* ---------- 永続ストレージ ---------- */
async function requestPersist() {
  try {
    if (navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch (_) { /* noop */ }
}

/* ---------- バックアップ ---------- */
async function markBackedUp() {
  await NDB.kvSet('lastBackupAt', Date.now());
  renderBackupBanner();
}

async function shareBackup() {
  const name = `pen-backup-${jstDate()}.json`;
  const { blob } = await PenBackup.blob({ appVersion: penVersion(), source: 'pen-web' });
  const file = new File([blob], name, { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'Penのバックアップ' });
      await markBackedUp();
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return; // 共有をキャンセル
    }
  }
  downloadBlob(name, blob);
  await markBackedUp();
}

async function renderBackupBanner() {
  const el = $('#backupBanner');
  if (!el) return;
  const [last, snaps] = await Promise.all([NDB.kvGet('lastBackupAt', 0), NDB.getAllKeys('snapshots')]);
  const days = last ? Math.floor((Date.now() - last) / 864e5) : null;
  if (!snaps.length || (days != null && days < BACKUP_REMIND_DAYS)) { el.hidden = true; return; }
  el.innerHTML = `<p><b>バックアップをおすすめします</b>　${days == null ? 'まだバックアップしていません。' : `最後のバックアップから${days}日たちました。`}</p>
    <p class="hint">スマホのデータは、ブラウザの「Cookieとサイトデータ」の削除や機種変更で消えてしまいます。</p>
    <p><button class="btn primary" data-action="share-backup">バックアップを共有（ドライブなどに置く）</button></p>`;
  el.hidden = false;
}

/* ---------- 起動 ---------- */
ACTIONS['share-backup'] = shareBackup;
const origBackup = ACTIONS['json-backup'];
ACTIONS['json-backup'] = async (btn) => { await origBackup(btn); await markBackedUp(); };
ACTIONS['run-now'] = () => { window.open('https://note.com/', '_blank', 'noopener'); toast('noteのページで「Penで記録」をタップしてください。'); };
$$('.importFileAlt').forEach((i) => i.addEventListener('change', (e) => { if (e.target.files[0]) importBackup(e.target.files[0]); e.target.value = ''; }));
/** ブックマークレットが古い本体のままなら、登録し直しを案内する */
async function showCollectorNotice() {
  const outdated = await NDB.kvGet('collectorOutdated', false);
  let el = document.getElementById('collectorNotice');
  if (!outdated) { if (el) el.remove(); return; }
  if (!el) {
    el = document.createElement('div');
    el.id = 'collectorNotice'; el.className = 'card banner';
    el.innerHTML = '<p><b>「Penで記録」の新しい版があります。</b>いまの登録のままでも記録はできますが、新しい機能や修正を使うには、コードを登録し直してください。</p><p><a class="btn primary" href="install.html">登録のしかたを開く</a></p>';
    const ov = document.getElementById('tab-overview');
    ov.insertBefore(el, ov.firstChild);
  }
}

addEventListener('hashchange', importFromHash);

(async () => {
  await importFromHash();
  renderBackupBanner();
  showCollectorNotice();
  PenWeb.updateTitle();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
