// DC島 — Discord Embedded App SDK 接線（M1）
// 三模式：本機 / ?mock=1 / 真Discord(iframe 有 frame_id)
// SDK 優先載入自家託管的單檔 bundle（client/vendor/），失敗才退回 esm.sh（需 Portal 的 /sdk 對應）。

export async function hookDiscord() {
  const S = window.S;
  if (!S) return 'no-state';
  const q = new URLSearchParams(location.search);
  const beacon = (tag, extra) => {
    try {
      fetch('/api/log', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tag, extra: extra ?? null }) });
    } catch { /* 信標失敗不影響本體 */ }
  };

  // ---- mock：僅本機測 DC 分支 ----
  if (q.get('mock') === '1') {
    applyUser({ name: '撲馬（Mock）', id: 'mock-0000', discord: true });
    return 'mock';
  }

  // ---- 真的 Discord ----
  if (!q.has('frame_id')) return 'local';
  beacon('dc-enter', '有 frame_id');
  // 登入失敗的處理（2026-11-30，使用者：更新推版斷線後整場變訪客、成績也記成訪客）：
  //   玩家在授權視窗按取消／拒絕（authorize 這一步失敗）＝玩家的決定，維持訪客、不重試、不再跳視窗；
  //   其他失敗（載入 SDK、/api/config、/api/token、authenticate；多半是網路中斷或剛好推版）→ 開場快速重試 3 次，還是不行就變訪客，
  //   之後每 15 秒在背景再試（最多 BG_TRIES 次），成功就換回 Discord 身分。畫面左下角有常駐的「訪客模式」標示（登入成功就消失）。
  const QUICK_TRIES = 3, BG_TRIES = 20, BG_MS = 15000;
  let sdk = null, clientId = null, declined = false;
  const badge = document.createElement('div');
  badge.style.cssText = 'position:fixed;left:8px;bottom:8px;z-index:60;padding:3px 9px;border-radius:10px;background:rgba(40,30,20,.82);color:#ffd9a0;font:12px sans-serif;border:1px solid #c9a24a;display:none;cursor:pointer';
  document.body.appendChild(badge);
  const showBadge = txt => { badge.textContent = txt; badge.style.display = txt ? '' : 'none'; };
  const connect = async () => {   // 完整登入一次；成功回 tok，失敗丟錯（authorize 被拒的錯誤帶 declined）
    if (!sdk) {
      let DiscordSDK;
      try {
        ({ DiscordSDK } = await import('/vendor/embedded-app-sdk-2.5.0.bundle.mjs'));
        beacon('sdk-imported', 'vendor');
      } catch (e1) {
        beacon('sdk-vendor-failed', String(e1 && e1.message || e1));
        ({ DiscordSDK } = await import('/sdk/@discord/embedded-app-sdk@2.5.0/es2022/embedded-app-sdk.bundle.mjs'));
        beacon('sdk-imported', 'esm.sh');
      }
      clientId = q.get('client_id') || (await (await fetch('/api/config')).json()).client_id;
      if (!clientId) throw new Error('缺少 client_id');
      const d = new DiscordSDK(clientId);
      await d.ready();
      sdk = d;
      beacon('sdk-ready');
    }
    // PKCE 授權：只請求 identify（多加 scope 會讓每次啟動都跳授權畫面）；prompt: 'none'：已授權過就不跳畫面
    let code;
    try {
      ({ code } = await sdk.commands.authorize({ client_id: clientId, response_type: 'code', prompt: 'none', scope: ['identify'] }));
    } catch (e) { e.declined = true; throw e; }
    if (!code) throw new Error('authorize 未回 code');
    const tok = await fetch('/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, client_id: clientId }),
    }).then(r => r.json());
    if (!tok.access_token) throw new Error('token 兌換失敗: ' + JSON.stringify(tok).slice(0, 180));
    if (!tok.user) throw new Error('伺服器未回傳使用者資料');   // 名字由 /api/token 一併回傳，沙盒內不用再打外部網址
    return tok;
  };
  const finish = async (tok, late) => {
    await sdk.commands.authenticate({ access_token: tok.access_token, client_id: clientId });
    beacon(late ? 'late-login-ok' : 'after-authenticate');
    applyUser({ name: tok.user.name, id: tok.user.id, discord: true, sdk, session: tok.session }, late);
    showBadge('');
    // 憑證（12 小時）過期後重連，伺服器的 me 會回 auth:false → net.js 呼叫這裡重新授權拿新憑證再送 hello。
    // 同一時間只跑一次、失敗後 60 秒內不重試（避免伺服器一直拒絕時無限重試）
    let reauthing = false, reauthAt = 0;
    S.reauth = async () => {
      if (reauthing || Date.now() - reauthAt < 60000) return;
      reauthing = true; reauthAt = Date.now();
      try {
        const t = await connect();
        S.session = t.session || null;
        beacon('reauth-ok');
        S.net?.hello?.();
      } catch (e) {
        beacon('reauth-fail', String(e && e.message || e));
        window.toast?.('Discord 身分已過期，重新開啟活動即可恢復', 4000);
      } finally { reauthing = false; }
    };
  };
  let last = null;
  for (let i = 0; i < QUICK_TRIES; i++) {
    try { await finish(await connect(), false); return 'discord'; }
    catch (e) {
      last = e; beacon(e.declined ? 'dc-declined' : 'dc-retry', `${i + 1}/${QUICK_TRIES} ${String(e && e.message || e)}`);
      if (e.declined) break;
      if (i < QUICK_TRIES - 1) await new Promise(r => setTimeout(r, 1500 * (i + 1)));
    }
  }
  declined = !!last?.declined;
  beacon('dc-fail', String(last && last.stack || last && last.message || last));
  console.warn('Discord init failed:', last);
  window.toast?.('未完成 Discord 授權，先進入訪客模式：等級只存在這台裝置、不會同步，打島主一律以 Lv 1 計算；成績也會記成「訪客」', 6000);
  // 背景重試（不是玩家拒絕才會）；點標示可以手動再試一次（玩家主動點，被拒過的也再問一次）
  let tries = 0, busy = false, timer = 0;
  const retry = async manual => {
    if (busy || S.discordUser) return;
    busy = true; showBadge('正在連線 Discord…');
    try { await finish(await connect(), true); clearInterval(timer); }
    catch (e) {
      beacon(e.declined ? 'dc-declined' : 'dc-bg-fail', String(e && e.message || e));
      declined = !!e.declined;
      showBadge(declined ? '訪客模式（未授權 Discord）· 點此重新授權' : '訪客模式（Discord 連線失敗）· 點此重試');
      if (declined && !manual) clearInterval(timer);
    } finally { busy = false; }
  };
  badge.onclick = () => { tries = 0; clearInterval(timer); retry(true).then(() => { if (!S.discordUser && !declined) timer = setInterval(tick, BG_MS); }); };
  const tick = () => { if (++tries > BG_TRIES) { clearInterval(timer); return; } retry(false); };
  showBadge(declined ? '訪客模式（未授權 Discord）· 點此重新授權' : '訪客模式（Discord 連線失敗，重試中）· 點此重試');
  if (!declined) timer = setInterval(tick, BG_MS);
  return 'discord-failed:' + (last && last.message || last);
}

function applyUser(u, late) {
  const S = window.S;
  if (!S) return;
  S.discordUser = u;
  S.session = u.session || null;      // 伺服器簽發的身分憑證，連線時用 hello 出示
  S.net?.hello?.();                   // 連線比 Discord 授權早完成時，補送一次
  const me = S.players && S.players[0];
  if (me) me.name = u.name || '未命名';
  window.toast?.(late ? `🏠 已連上 Discord，歡迎回來 ${u.name}` : `🏠 ${u.name} 上島囉（Discord 身分）`, 3200);
}
