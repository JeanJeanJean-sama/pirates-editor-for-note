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
 *
 * 1.2.3：記事verse my pick（2026/12/27 Followverse からの依頼。article-export.js）
 *  「my pick を作る」を押す → 記事の一覧と合言葉を kv 'fvArticles' に置き、
 *  https://followverse.jeanjeanjean.workers.dev/mypick/#pen-articles=<拡張機能の番号>.<合言葉> を開く。
 *  Followverse は { type: 'PEN_ARTICLES_GET', token } で頼む。確かめ方・2分・1回だけ・エラーは上と同じ。
 *  2つの受け渡しは、合言葉と置き場所を分ける（片方の合言葉で、もう片方の中身は渡さない）。
 *  受け取った一覧は、本人が Followverse の画面で確かめて押したときだけ、公開ページのために Followverse のサーバーに置かれる
 *  （Pen 自身はサーバーに送らない）。
 * ============================================================ */
var PenHandoff = (() => {
  /** 受け渡しの相手（manifest の externally_connectable と同じにする） */
  const URL_FV = 'https://followverse.jeanjeanjean.workers.dev/';
  const ORIGINS = ['https://followverse.jeanjeanjean.workers.dev'];
  /** 1.2.0：試す版のための自分のパソコンの中の Followverse（http://localhost）は、ストアに出すので外した */
  const TTL_MS = 2 * 60e3;
  const TYPE = 'PEN_RELATIONS_GET';
  /** 1.2.3：受け渡しの種類ごとの、頼みの type・Pen の中の置き場所（kv）・アドレスの # の名前・開くページ */
  const KINDS = {
    relations: { type: 'PEN_RELATIONS_GET', kv: 'fvHandoff', hash: 'pen-handoff', path: '', dataKind: 'followverse-relations' },
    articles: { type: 'PEN_ARTICLES_GET', kv: 'fvArticles', hash: 'pen-articles', path: 'mypick/', dataKind: 'followverse-articles' },
  };
  /** 頼みの type → 種類の名前（知らない type は ''） */
  const kindOfType = (type) => Object.keys(KINDS).find((k) => KINDS[k].type === type) || '';

  const allowedOrigin = (origin) => ORIGINS.includes(String(origin || ''));

  /** 1回きりの合言葉（英数字32文字） */
  function makeToken() {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  }

  /** Followverse を開くアドレス */
  const openUrl = (extId, token, base = URL_FV, kind = 'relations') => `${base}${KINDS[kind].path}#${KINDS[kind].hash}=${extId}.${token}`;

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

  return { URL_FV, ORIGINS, TTL_MS, TYPE, KINDS, kindOfType, allowedOrigin, makeToken, openUrl, check };
})();
if (typeof module !== 'undefined') module.exports = PenHandoff;
