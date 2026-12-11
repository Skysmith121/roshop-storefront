// RoShop StoreFront — dedicated, full-size secured live support session (/support/session/<sessionId>), for the customer and the support agent.
// Replaces the small chat dialog. The Worker decides who may open a session (only its customer, or the agent handling it); this file only draws it.
//   - Text goes over the session's WebSocket (/api/support-live/sessions/<id>/live or /api/admin/support-live/sessions/<id>/live).
//   - Images are shrunk here (max 1200 px, re-encoded, so camera metadata is dropped), POSTed to the session's authenticated image endpoint and shown
//     through it. They live only inside the session's Durable Object and are wiped with the chat. Nothing is stored in the browser either.
// Every string from the server is inserted with textContent through h(); nothing here uses innerHTML.
import { h, api, state, toast, go } from "./core.js";
import { ico, supportSessionPath } from "./live-chat.js";

const MAX_DIM = 1200, MSG_MAX = 500, PING_MS = 30_000, MAX_TRIES = 15;
const CLOSE_ENDED = 4300, CLOSE_LEFT = 4400;   // keep in step with src/support-live.ts
const FOOT_TEXT = "Ephemeral session. Messages and images are wiped when the chat ends.";
const wsUrl = path => `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}${path}`;
const clock = t => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const kb = n => n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";
const homeOf = role => role === "agent" ? "/owner/support" : "/help";
const homeName = role => role === "agent" ? "Support panel" : "Help";
const isAgentCandidate = () => state.me?.role === "platform_owner" || !!state.platformStaff?.permissions?.includes("live_support");
const readAsDataURL = blob => new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => bad(new Error("That file could not be read.")); r.readAsDataURL(blob); });

let current = null;
/** Called by the router before any page renders, so leaving the session view closes its connection and timers (the chat itself stays open on the server). */
export function stopSupportSession() { if (current) { current.stop(); current = null; } }

/* ---------------- "Active Live Support Session" banner for /help and /owner/support ---------------- */
export function sessionBanner(id, role, who) {
  return h("section", { class: "ss-banner", role: "status", "aria-label": "Active live support session" },
    h("span", { class: "ss-banner-dot", "aria-hidden": "true" }),
    h("div", { class: "ss-banner-text" }, h("b", {}, "Active Live Support Session"),
      h("small", {}, role === "agent" ? `Your chat with ${who || "a customer"} is still open.` : "Your secured live chat with RoShop Support is still open.")),
    h("a", { class: "button", href: supportSessionPath(id) }, "Return to Session →"));
}
/** Customer side: fills the slot with the banner when this account has a chat that is still open. */
export function mountCustomerBanner(slot) {
  if (!state.me) return;
  api("/api/support-live/mine").then(r => { if (r?.id && slot.isConnected) slot.replaceChildren(sessionBanner(r.id, "customer")); }).catch(() => {});
}

/* ---------------- page ---------------- */
const notice = (title, text, role) => h("div", { class: "section stack narrow" }, h("h1", {}, title), h("p", { class: "muted" }, text),
  h("a", { class: "button", href: homeOf(role || "customer") }, role === "agent" ? "Back to the support panel" : "Back to Help"));

export async function supportSessionPage(show, sid) {
  stopSupportSession();
  document.title = "Secured RoShop Support Session";
  if (!state.me) {
    return show(h("div", { class: "section stack narrow" }, h("h1", {}, "Please log in"), h("p", { class: "muted" }, "Log in with the account that is in this support session."),
      h("a", { class: "button", href: "/login?next=" + encodeURIComponent(location.pathname) }, "Log in")));
  }
  let role = null, info = null;
  try { info = await api(`/api/support-live/sessions/${sid}`); role = "customer"; } catch (e) { if (e.status !== 404) throw e; }
  if (!role && isAgentCandidate()) { try { info = await api(`/api/admin/support-live/sessions/${sid}`); role = "agent"; } catch (e) { if (e.status !== 404) throw e; } }
  if (!role) return show(notice("Session not available", "This chat has ended, or you do not have access to it.", isAgentCandidate() ? "agent" : "customer"));
  if (role === "agent" && info.takenByOther) return show(notice("Chat already taken", "Another agent is already handling this chat.", "agent"));
  current = mount(show, sid, role, info);
}

function mount(show, sid, role, info) {
  const base = role === "agent" ? `/api/admin/support-live/sessions/${sid}` : `/api/support-live/sessions/${sid}`;
  const S = { status: info.status, agent: info.agent || null, customer: info.customer || null, conn: "connecting", over: false, stopped: false, tries: 0, peerAway: false,
    imgUsed: 0, imgMax: 10, imgBytes: 2 * 1024 * 1024, draft: null, preparing: false, uploading: false, pinned: true };
  const pending = new Map(), seen = new Set(), peer = role === "agent" ? "customer" : "agent";
  let ws = null, ping = 0, retry = 0;

  /* ---- layout ---- */
  const leaveLabel = h("span", {}, "Leave");
  const leaveBtn = h("button", { class: "ss-leave", type: "button", "aria-label": "Leave the session view. The chat stays open." }, ico("back"), leaveLabel);
  const sub = h("p", { class: "ss-sub" });
  const pillText = h("span", {}), pill = h("span", { class: "ss-pill", role: "status", "aria-live": "polite" }, h("i", { "aria-hidden": "true" }), pillText);
  const endBtn = h("button", { class: "button danger ss-end", type: "button" }, "End chat");
  const bar = h("header", { class: "ss-bar" }, leaveBtn,
    h("div", { class: "ss-titlebox" }, h("h1", { class: "ss-title" }, ico("lock", "ico ss-lock"), h("span", {}, "Secured RoShop Support Session")), sub), pill, endBtn);

  const feed = h("div", { class: "ss-feed", role: "log", "aria-live": "polite", "aria-label": "Support chat messages", tabindex: "0" });
  const jump = h("button", { class: "ss-jump", type: "button", hidden: true }, "Newer messages ↓");

  const fileInput = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", hidden: true, tabindex: "-1", "aria-hidden": "true" });
  const attachBtn = h("button", { class: "ss-attach", type: "button", "aria-label": "Attach an image" }, ico("image"));
  const input = h("input", { class: "ss-input", maxlength: String(MSG_MAX), autocomplete: "off", placeholder: "Type a message…", "aria-label": "Message", enterkeyhint: "send", disabled: true });
  const sendBtn = h("button", { class: "ss-send", type: "submit", "aria-label": "Send message", disabled: true }, ico("plane"));
  const strip = h("div", { class: "ss-strip", hidden: true });
  const meter = h("small", { class: "ss-meter" });
  const form = h("form", { class: "ss-form" }, attachBtn, input, sendBtn);
  const composer = h("div", { class: "ss-composer" }, h("div", { class: "ss-inner" }, strip, form,
    h("div", { class: "ss-foot" }, h("small", { class: "muted" }, FOOT_TEXT), meter)), fileInput);
  const view = h("div", { class: "ss-view", role: "region", "aria-label": "Secured RoShop Support Session" }, bar, feed, jump, composer);
  show(view);
  document.body.classList.add("ss-open");

  /* ---- helpers ---- */
  const scrollEnd = () => { feed.scrollTop = feed.scrollHeight; jump.hidden = true; };
  const nearBottom = () => feed.scrollHeight - feed.scrollTop - feed.clientHeight < 140;
  feed.addEventListener("scroll", () => { S.pinned = nearBottom(); if (S.pinned) jump.hidden = true; }, { passive: true });
  jump.addEventListener("click", () => { S.pinned = true; scrollEnd(); });
  const place = (node, mine) => { feed.append(node); if (S.pinned || mine) { S.pinned = true; scrollEnd(); } else jump.hidden = false; };
  const note = text => { place(h("div", { class: "ss-note" }, text), false); };
  const imgUrl = (id, download = false) => `${base}/images/${encodeURIComponent(id)}${download ? "?download=1" : ""}`;

  /* ---- keep the view inside the visible area when a phone keyboard opens ---- */
  const vv = window.visualViewport;
  const fit = () => { if (!vv) return; view.style.height = vv.height + "px"; view.style.top = vv.offsetTop + "px"; if (S.pinned) scrollEnd(); };
  vv?.addEventListener("resize", fit); vv?.addEventListener("scroll", fit); fit();


  function statusInfo() {
    if (S.over) return ["Chat ended", "off"];
    if (S.conn === "lost") return ["Offline", "bad"];
    if (S.conn !== "open") return [S.conn === "connecting" ? "Connecting…" : "Reconnecting…", "warn"];
    if (role === "customer") {
      if (S.status !== "active") return ["Waiting for agent...", "warn"];
      if (S.peerAway) return ["Agent reconnecting…", "warn"];
      return [`Connected • ${S.agent || "Agent"}`, "ok"];
    }
    if (S.peerAway) return ["Customer reconnecting…", "warn"];
    return [`Connected • ${S.customer || "Customer"}`, "ok"];
  }
  function paint() {
    const [text, tone] = statusInfo();
    pillText.textContent = text; pill.dataset.tone = tone;
    sub.textContent = role === "customer"
      ? `You: ${state.me?.username || "customer"} · Support: ${S.agent || "waiting for an agent"}`
      : `Customer: ${S.customer || "…"} · You: ${S.agent || "agent"}`;
    const live = !S.over && S.conn === "open", can = live && (role === "agent" || S.status === "active");
    const busy = S.uploading || S.preparing, full = S.imgUsed >= S.imgMax;
    input.disabled = !can || S.uploading; sendBtn.disabled = !can || busy; attachBtn.disabled = !can || busy || full;
    attachBtn.title = full ? `Image limit reached (${S.imgMax})` : "Attach an image";
    input.placeholder = can ? (S.draft ? "Add a caption (optional)…" : "Type a message…") : S.over ? "This chat has ended" : role === "customer" && live && S.status !== "active" ? "Waiting for an agent to join…" : "Reconnecting…";
    meter.textContent = `Images ${S.imgUsed}/${S.imgMax}`;
    endBtn.hidden = S.over;
    leaveLabel.textContent = S.over ? "Back to " + homeName(role) : "Leave";
  }

  /* ---- message bubbles ---- */
  function imageNode(m, mine) {
    const img = h("img", { class: "ss-img", src: imgUrl(m.img.id), alt: `Image from ${mine ? "you" : m.name || "support"}`, loading: "lazy", decoding: "async" });
    if (m.img.w && m.img.h) { img.setAttribute("width", String(m.img.w)); img.setAttribute("height", String(m.img.h)); }
    img.addEventListener("load", () => { if (S.pinned) scrollEnd(); });
    img.addEventListener("error", () => { const gone = h("div", { class: "ss-img-gone" }, "Image no longer available."); img.replaceWith(gone); btn.disabled = true; });
    const btn = h("button", { class: "ss-imgbtn", type: "button", "aria-label": "Open image full size" }, img);
    btn.addEventListener("click", () => openLightbox(m.img.id));
    return btn;
  }
  function bubble(m) {
    const mine = m.from === role;
    const b = h("div", { class: "ss-msg " + (mine ? "me" : "them"), "data-id": m.id }, h("span", { class: "ss-name" }, mine ? "You" : m.name || "Support"),
      m.img && imageNode(m, mine), m.text && h("span", { class: "ss-text" }, m.text), h("time", { class: "ss-time" }, m.at ? clock(m.at) : ""));
    place(b, mine); return b;
  }
  /** One path for every message (history excepted), so a message that arrives twice (upload reply + live push, a second tab) shows once. */
  function accept(m, cid) {
    const p = cid && pending.get(cid); if (p) { p.remove(); pending.delete(cid); }
    if (!m || !m.id || seen.has(m.id)) return;
    seen.add(m.id); bubble(m);
  }
  const localBubble = (text, img) => {
    const b = h("div", { class: "ss-msg me pending" }, h("span", { class: "ss-name" }, "You"),
      img && h("div", { class: "ss-imgbtn" }, h("img", { class: "ss-img", src: img.dataUrl, alt: "Image being sent", width: String(img.w), height: String(img.h) })),
      text && h("span", { class: "ss-text" }, text), h("time", { class: "ss-time" }, "Sending…"));
    place(b, true); return b;
  };

  /* ---- lightbox: tap an image to enlarge, download while the session is active ---- */
  let lightbox = null;
  function closeLightbox() { if (!lightbox) return; document.removeEventListener("keydown", lightbox.onKey, true); lightbox.el.remove(); lightbox = null; }
  function openLightbox(id) {
    if (S.over) return;
    closeLightbox();
    const big = h("img", { class: "ss-lb-img", src: imgUrl(id), alt: "Full size image" });
    const closeBtn = h("button", { class: "ss-lb-btn", type: "button", "aria-label": "Close image" }, ico("close"));
    const dl = h("a", { class: "ss-lb-btn", href: imgUrl(id, true), download: "roshop-support-image", "aria-label": "Download image" }, ico("download"), h("span", {}, "Download"));
    const stage = h("div", { class: "ss-lb-stage" }, big);
    const el = h("div", { class: "ss-lightbox", role: "dialog", "aria-modal": "true", "aria-label": "Image preview" }, h("div", { class: "ss-lb-bar" }, h("small", {}, "Tap the image to zoom"), h("span", { class: "row" }, dl, closeBtn)), stage);
    const onKey = e => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeLightbox(); } };
    closeBtn.addEventListener("click", closeLightbox);
    stage.addEventListener("click", e => { if (e.target === stage) closeLightbox(); });
    big.addEventListener("click", () => el.classList.toggle("zoom"));
    big.addEventListener("error", () => { closeLightbox(); toast("That image is no longer available.", true); });
    document.addEventListener("keydown", onKey, true);
    lightbox = { el, onKey }; view.append(el); closeBtn.focus({ preventScroll: true });
  }

  /* ---- image preparation: decode, shrink to MAX_DIM, re-encode as JPEG (also drops camera metadata) ---- */
  async function decode(file) {
    if (typeof createImageBitmap === "function") {
      try { const bmp = await createImageBitmap(file); return { src: bmp, w: bmp.width, h: bmp.height, done: () => bmp.close?.() }; } catch { /* fall back to an <img> */ }
    }
    const url = await readAsDataURL(file);     // data: URLs are allowed by the site's CSP; blob: URLs are not
    const img = new Image(); img.decoding = "async";
    await new Promise((ok, bad) => { img.onload = ok; img.onerror = () => bad(new Error("That file could not be read as an image.")); img.src = url; });
    return { src: img, w: img.naturalWidth, h: img.naturalHeight, done() {} };
  }
  async function prepareImage(file) {
    const okType = /^image\/(png|jpe?g|webp)$/.test(file.type) || (!file.type && /\.(png|jpe?g|webp)$/i.test(file.name || ""));
    if (!okType) throw new Error("Only PNG, JPEG or WebP images can be sent.");
    if (file.size > 30 * 1024 * 1024) throw new Error("That image is too large to prepare on this device. Choose a smaller one.");
    const d = await decode(file);
    try {
      if (!d.w || !d.h) throw new Error("That file could not be read as an image.");
      const scale = Math.min(1, MAX_DIM / Math.max(d.w, d.h));
      let w = Math.max(1, Math.round(d.w * scale)), ph = Math.max(1, Math.round(d.h * scale)), q = 0.85, blob = null;
      for (let i = 0; i < 5; i++) {
        const c = document.createElement("canvas"); c.width = w; c.height = ph;
        const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, w, ph); g.imageSmoothingQuality = "high"; g.drawImage(d.src, 0, 0, w, ph);
        blob = await new Promise(r => c.toBlob(r, "image/jpeg", q));
        c.width = c.height = 0;                      // release the canvas memory straight away (low-end phones)
        if (blob && blob.size <= S.imgBytes) break;
        q = Math.max(0.5, q - 0.12); w = Math.max(1, Math.round(w * 0.85)); ph = Math.max(1, Math.round(ph * 0.85));
      }
      if (!blob || blob.size > S.imgBytes) throw new Error("That image is still over 2 MB after shrinking. Try a smaller screenshot.");
      return { blob, dataUrl: await readAsDataURL(blob), w, h: ph };
    } finally { d.done(); }
  }
  function clearDraft() { S.draft = null; strip.hidden = true; strip.replaceChildren(); }
  async function attach(file) {
    if (!file || S.preparing || S.uploading) return;
    if (S.imgUsed >= S.imgMax) return toast(`This session has reached its limit of ${S.imgMax} images.`, true);
    S.preparing = true; paint();
    strip.hidden = false; strip.replaceChildren(h("span", { class: "spinner" }), h("span", { class: "muted small" }, "Preparing image…"));
    try {
      const d = await prepareImage(file); if (S.over || S.stopped) return;
      S.draft = d;
      const rm = h("button", { class: "ss-strip-x", type: "button", "aria-label": "Remove image" }, ico("close"));
      rm.addEventListener("click", () => { clearDraft(); paint(); input.focus({ preventScroll: true }); });
      strip.replaceChildren(h("img", { class: "ss-thumb", src: d.dataUrl, alt: "Selected image preview" }), h("span", { class: "ss-strip-meta" }, h("b", {}, "Image ready"), h("small", { class: "muted" }, `${d.w}×${d.h} · ${kb(d.blob.size)}`)), rm);
    } catch (e) { clearDraft(); toast(e.message || "That image could not be prepared.", true); }
    finally { S.preparing = false; paint(); }
  }

  /* ---- sending ---- */
  const newCid = () => Math.random().toString(36).slice(2, 12);
  async function sendImage(caption) {
    const d = S.draft, cid = newCid();
    S.uploading = true; paint();
    const el = localBubble(caption, d); pending.set(cid, el);
    try {
      const q = new URLSearchParams({ cid, w: String(d.w), h: String(d.h) }); if (caption) q.set("caption", caption);
      const r = await api(`${base}/images?${q}`, { method: "POST", form: d.blob, headers: { "content-type": "image/jpeg" } });
      if (typeof r.imgUsed === "number") S.imgUsed = r.imgUsed;
      accept(r.m, cid); clearDraft(); input.value = "";
    } catch (e) { el.remove(); pending.delete(cid); toast(e.message || "The image could not be sent.", true); }
    finally { S.uploading = false; paint(); if (!S.over) input.focus({ preventScroll: true }); }
  }
  form.addEventListener("submit", e => {
    e.preventDefault();
    if (S.over || input.disabled || S.uploading || S.preparing) return;
    const text = input.value.trim();
    if (S.draft) return void sendImage(text);
    if (!text || !ws || ws.readyState !== 1) return;
    const cid = newCid();
    pending.set(cid, localBubble(text, null));
    try { ws.send(JSON.stringify({ t: "msg", cid, text })); } catch { pending.get(cid)?.remove(); pending.delete(cid); toast("Not connected. Try again in a moment.", true); return; }
    input.value = "";
  });
  attachBtn.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", () => { const f = fileInput.files?.[0]; fileInput.value = ""; if (f) attach(f); });
  input.addEventListener("paste", e => { const f = [...(e.clipboardData?.files || [])].find(x => x.type.startsWith("image/")); if (f) { e.preventDefault(); attach(f); } });

  /* ---- ending ---- */
  function wipeScreen() {
    closeLightbox(); clearDraft();
    for (const b of feed.querySelectorAll(".ss-imgbtn")) b.replaceWith(h("div", { class: "ss-img-gone" }, "Image removed. The session has ended."));
  }
  function finish(text) {
    if (S.over) return;
    S.over = true; S.conn = "closed"; clearInterval(ping); clearTimeout(retry);
    for (const el of pending.values()) el.remove(); pending.clear();
    wipeScreen();
    note(text || "The chat has ended.");
    place(h("div", { class: "ss-ended" }, h("b", {}, "This session has ended."), h("p", { class: "muted" }, "Messages and images have been wiped. Nothing from this chat is stored."),
      h("a", { class: "button", href: homeOf(role) }, "Back to " + homeName(role))), false);
    try { ws?.close(1000, "done"); } catch { /* closed */ }
    paint();
  }
  endBtn.addEventListener("click", () => {
    if (S.over || !confirm("End this chat for everyone? Messages and images will be wiped.")) return;
    try { ws.send(JSON.stringify({ t: "end" })); } catch { finish("The chat has ended."); }
  });
  leaveBtn.addEventListener("click", () => go(homeOf(role)));

  /* ---- connection ---- */
  function lost() {
    S.conn = "lost"; paint();
    const reBtn = h("button", { class: "button sm", type: "button" }, "Reconnect");
    const row = h("div", { class: "ss-note" }, "The connection was lost. ", reBtn);
    reBtn.addEventListener("click", () => { row.remove(); S.tries = 0; connect(); });
    place(row, false);
  }
  function connect() {
    if (S.over || S.stopped) return;
    clearTimeout(retry);
    if (ws) { const old = ws; ws = null; try { old.close(1000, "replaced"); } catch { /* closed */ } }   // a socket that is replaced must not stay joined to the room
    S.conn = S.tries ? "reconnecting" : "connecting"; paint();
    let sock; try { sock = new WebSocket(wsUrl(base + "/live")); } catch { S.tries += 1; return again(); }
    ws = sock;
    sock.addEventListener("open", () => {
      if (ws !== sock) return;
      S.tries = 0; S.conn = "open"; clearInterval(ping);
      ping = setInterval(() => { try { if (sock.readyState === 1) sock.send("ping"); } catch { /* closing */ } }, PING_MS);
      paint();
    });
    sock.addEventListener("message", ev => { if (ws === sock) onMessage(ev.data); });
    sock.addEventListener("close", ev => {
      if (ws !== sock) return;
      clearInterval(ping);
      if (S.over || S.stopped) return;
      if (ev.code === CLOSE_ENDED) return finish("The chat has ended.");
      S.tries += 1; again();
    });
  }
  function again() {
    S.conn = "reconnecting"; paint();
    if (S.tries === 3) api(base).catch(e => { if (e.status === 404) finish("This chat has ended or is no longer available."); });   // a chat that no longer exists never reconnects
    if (S.tries > MAX_TRIES) return lost();
    retry = setTimeout(connect, Math.min(1000 * 2 ** (S.tries - 1), 8000));
  }
  function onMessage(raw) {
    let m; try { m = JSON.parse(raw); } catch { return; }          // "pong" keep-alives are not JSON
    if (!m || typeof m !== "object") return;
    if (m.t === "state") {
      S.status = m.status; S.agent = m.agent || S.agent; if (m.customer) S.customer = m.customer;
      if (typeof m.imgUsed === "number") S.imgUsed = m.imgUsed;
      if (typeof m.imgMax === "number") S.imgMax = m.imgMax;
      if (typeof m.imgBytes === "number") S.imgBytes = m.imgBytes;
      paint(); if (!input.disabled && matchMedia("(pointer:fine)").matches) input.focus({ preventScroll: true });
    } else if (m.t === "history" && Array.isArray(m.list)) {
      feed.replaceChildren(); seen.clear(); pending.clear(); S.pinned = true;
      for (const x of m.list) { seen.add(x.id); bubble(x); }
      scrollEnd();
    } else if (m.t === "msg" && m.m) { if (typeof m.imgUsed === "number") S.imgUsed = m.imgUsed; accept(m.m, m.cid); paint(); }
    else if (m.t === "ack" && m.m) accept(m.m, m.cid);
    else if (m.t === "nack") { pending.get(m.cid)?.classList.add("failed"); pending.delete(m.cid); toast(String(m.text || "Message not sent."), true); }
    else if (m.t === "presence") { if (m[peer] === true && S.peerAway) { S.peerAway = false; paint(); } }
    else if (m.t === "notice" && m.text) {
      if (m.kind === peer + "_away") { S.peerAway = true; paint(); } else if (m.kind === peer + "_back") { S.peerAway = false; paint(); }
      note(String(m.text));
    } else if (m.t === "ended") finish(String(m.text || "The chat has ended."));
  }
  // A phone that slept or lost signal reconnects the moment it can, rather than waiting out the back-off.
  const wake = () => { if (S.over || S.stopped || S.conn === "open" || S.conn === "connecting") return; S.tries = 0; connect(); };
  const onVisible = () => { if (document.visibilityState === "visible") wake(); };
  document.addEventListener("visibilitychange", onVisible); window.addEventListener("online", wake);

  paint(); connect();
  setTimeout(() => { if (!S.over && !S.stopped && !input.disabled) input.focus({ preventScroll: true }); }, 60);   // after the router has finished focusing the page

  return { stop() {
    S.stopped = true; clearInterval(ping); clearTimeout(retry); closeLightbox();
    document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("online", wake);
    vv?.removeEventListener("resize", fit); vv?.removeEventListener("scroll", fit);
    document.body.classList.remove("ss-open");
    // Leaving the view on purpose is not a dropped connection: the room is told so, and keeps the chat open for the other side.
    try { ws?.close(S.over ? 1000 : CLOSE_LEFT, "left"); } catch { /* closed */ }
  } };
}
