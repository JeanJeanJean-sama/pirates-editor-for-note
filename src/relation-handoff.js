/* ============================================================
 * relation-handoff.js — Followverse へ「ワンクリックで渡す」（1.1.0 の予定。2026/12/22 利用者の依頼）
 * background.js（importScripts）と dashboard.html と node のテストから使う。
 *
 * 流れ（サーバーを通さず、同じブラウザの中だけで渡す）
 *  1. Pen の画面で「Followverse で開く」を押す → 中身（⬇ ダウンロードと同じ）と、1回きりの合言葉（token）を
 *     kv 'fvHandoff' に置き、Followverse のページを新しいタブで開く。
 *     アドレスの # の後ろに、Pen の拡張機能の番号と合言葉を付ける：#pen-handoff=<拡張機能の番号>.<合言葉>
 *  2. Followverse のページが chrome.runtime.sendMessage(拡張機能の番号, { type: 'PEN_RELATIONS_GET', token }) で頼む
 *     （manifest の externally_connectable で、決めたアドレスのページだけが Pen に話しかけられる）。
 *  3. Pen（background.js）は、頼んできたページのアドレスと合言葉と期限（2分）を確かめ、1回だけ中身を返して消す。
 * 渡したあとの記録は、Followverse を開いたそのブラウザの中だけで使う（Followverse の約束）。
 * ============================================================ */
var PenHandoff = (() => {
  /** 受け渡しの相手（manifest の externally_connectable と同じにする） */
  const URL_FV = 'https://followverse.jeanjeanjean.workers.dev/';
  const ORIGINS = ['https://followverse.jeanjeanjean.workers.dev'];
  /** 試す版だけ：自分のパソコンの中の Followverse（ストアに出すときは manifest とここから外す） */
  const DEV_ORIGIN = /^http:\/\/localhost(:\d{1,5})?$/;
  const TTL_MS = 2 * 60e3;
  const TYPE = 'PEN_RELATIONS_GET';

  const allowedOrigin = (origin) => ORIGINS.includes(String(origin || '')) || DEV_ORIGIN.test(String(origin || ''));

  /** 1回きりの合言葉（英数字32文字） */
  function makeToken() {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  }

  /** Followverse を開くアドレス */
  const openUrl = (extId, token, base = URL_FV) => `${base}#pen-handoff=${extId}.${token}`;

  /**
   * 頼まれた中身を渡してよいか。pending：kv 'fvHandoff'（{ token, at, data }）
   * 戻り値：{ ok: true } または { ok: false, error }（error：'origin'・'none'・'token'・'expired'）
   */
  function check(pending, { origin, token, now = Date.now() }) {
    if (!allowedOrigin(origin)) return { ok: false, error: 'origin' };
    if (!pending || !pending.token) return { ok: false, error: 'none' };
    if (typeof token !== 'string' || token !== pending.token) return { ok: false, error: 'token' };
    if (!(now - pending.at <= TTL_MS)) return { ok: false, error: 'expired' };
    return { ok: true };
  }

  return { URL_FV, ORIGINS, DEV_ORIGIN, TTL_MS, TYPE, allowedOrigin, makeToken, openUrl, check };
})();
if (typeof module !== 'undefined') module.exports = PenHandoff;
