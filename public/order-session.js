// RoShop StoreFront — dedicated order session (/orders/<orderId>) for the buyer and the shop (owner or staff).
// Client side only: rendering, the live WebSocket (connect / reconnect / idle pause), countdowns, ephemeral chat and button actions.
// Every rule (who may do what, D1, R2, the Durable Object) is enforced by the Worker. All text is inserted as text nodes (never innerHTML).
// No polling: the order is read once on open, again only after an action or a live push says it changed.
import { state, api, h, money, toast, loading, errorPanel, priceLines } from "./core.js";
import { qrPanel, clearPayUi } from "./qr.js";

const IDLE_MS = 600_000;                 // 10 minutes without interaction: the live connection closes so the order's Durable Object can sleep
const PING_MS = 45_000;                  // keep-alive while connected; answered by the Durable Object without waking it
const CHAT_CAP = 40, CHAT_MAX = 500;
const CLOSE_ORDER_CLOSED = 4100, CLOSE_SESSION_EXPIRED = 4200;
const PAYING = ["pending", "awaiting_payment", "payment_review"];
const ENDED = { cancelled: "Cancelled", rejected: "Rejected", refunded: "Refunded" };
const PROOF_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"], PROOF_MAX = 3 * 1024 * 1024;
const PROOF_EXT = /\.(jpe?g|png|webp|pdf)$/i;
const HIDDEN_GRACE_MS = 20_000;          // a file picker or camera briefly hides the tab on phones; only a longer absence closes the live connection
/** Phones often report an empty or unusual MIME type for gallery photos. The Worker checks the real file content, so the browser only screens obvious mismatches. */
const acceptable = f => PROOF_TYPES.includes(f.type) || (!f.type || f.type === "image/jpg" || f.type === "application/octet-stream") && PROOF_EXT.test(f.name || "") || (!f.type && !f.name);

let current = null;
/** Called by the router before any page renders, so leaving the order view always closes its connection and timers. */
export function stopOrderSession() { if (current) { current.stop(); current = null; } }

const clock = ms => { const s = Math.max(0, Math.ceil(ms / 1000)), m = Math.floor(s / 60); return m >= 1 ? `${m} min ${String(s % 60).padStart(2, "0")} s` : `${s} s`; };
const timeOf = at => new Date(at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
const kb = n => n >= 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(n / 1024)) + " KB";

function stageOf(s) {
  if (s.status === "completed") return { text: "Completed", tone: "ok" };
  if (ENDED[s.status]) return { text: ENDED[s.status], tone: "bad" };
  if (s.status === "processing") return s.ownerCompleted ? { text: "Delivered — waiting for buyer confirmation", tone: "warn" } : { text: "In progress", tone: "warn" };
  if (s.awaitingPrice) return { text: "Waiting for the shop’s final price", tone: "warn" };
  if (s.status === "payment_review") return { text: "Payment under review", tone: "warn" };
  return { text: "Awaiting payment", tone: "warn" };
}

export async function orderSessionPage(show, orderId) {
  stopOrderSession();
  if (!state.me) {
    return show(h("div", { class: "section stack narrow" }, h("h1", {}, "Please log in"), h("p", { class: "muted" }, "Log in to open this order."),
      h("a", { class: "button", href: "/login?next=" + encodeURIComponent(location.pathname) }, "Log in")));
  }
  const first = await api(`/api/orders/${encodeURIComponent(orderId)}/session`);
  const ctl = mount(show, orderId, first);
  current = ctl;
}

function mount(show, orderId, snap) {
  const S = { snap, session: null, chat: [], presence: null, conn: "off", note: "", stopped: false, uploads: new Map(), mainSig: "" };
  const base = `/api/orders/${encodeURIComponent(orderId)}`;
  document.title = `Order ${snap.reference} — RoShop StoreFront`;

  /* ---------- layout: the order column is rebuilt on change; the live column (chat log, composer) persists ---------- */
  const head = h("header", { class: "osn-head" }), track = h("div", { class: "osn-track-wrap" }), main = h("div", { class: "osn-main stack" });
  const liveState = h("p", { class: "osn-live-state", role: "status", "aria-live": "polite" });
  const resumeBtn = h("button", { class: "button sm ghost", type: "button", hidden: true, onclick: () => { S.note = ""; activity(true); } }, "Resume live session");
  const presenceEl = h("p", { class: "muted small osn-presence" });
  const sessionEl = h("p", { class: "muted small" });
  const log = h("ol", { class: "osn-log", role: "log", "aria-live": "polite", "aria-label": "Order chat messages" });
  const chatEmpty = h("p", { class: "muted small osn-log-empty" }, "No messages in this session yet.");
  const input = h("input", { class: "osn-input", type: "text", maxlength: String(CHAT_MAX), autocomplete: "off", placeholder: "Write a short message", "aria-label": "Message" });
  const sendBtn = h("button", { class: "button sm", type: "submit" }, "Send");
  const composer = h("form", { class: "osn-compose", onsubmit: e => { e.preventDefault(); sendChat(); } }, input, sendBtn);
  const live = h("aside", { class: "osn-live panel", "aria-label": "Live order chat" },
    h("div", { class: "row between" }, h("h2", {}, "Order chat"), liveState),
    presenceEl, sessionEl, resumeBtn, chatEmpty, log, composer,
    h("p", { class: "muted small" }, "Messages last only while this live session is open. They are never saved and clear when everyone leaves or the session ends."));
  const root = h("section", { class: "section osn" }, head, track, h("div", { class: "osn-grid" }, main, live));
  show(root);

  /* ---------- painting ---------- */
  function paint() {
    const s = S.snap, st = stageOf(s), shopSide = s.role === "shop";
    head.replaceChildren(
      h("a", { class: "small", href: shopSide ? "/dashboard" : "/orders", onclick: e => { if (history.length > 1) { e.preventDefault(); history.back(); } } }, shopSide ? "Back to orders" : "Back to my orders"),
      h("div", { class: "row between osn-title" },
        h("div", { class: "stack osn-title-text" }, h("h1", {}, `Order ${s.reference}`),
          h("p", { class: "muted" }, shopSide ? `Placed by ${s.customer} at ${s.shop.name}` : `From ${s.shop.name}`)),
        h("span", { class: "badge osn-stage " + st.tone }, st.text)));
    track.replaceChildren(progress(s));
    // The order column is rebuilt only when what it shows has changed. A live push that changes nothing (for example a reconnect after the
    // phone's file picker hid the tab) must never wipe a file the person has just chosen.
    const now = Date.now(), cap = S.session?.expiresAt ?? Infinity;
    const sig = JSON.stringify([s.status, s.paymentStatus, s.ownerCompleted, s.buyerReceived, s.closed, s.awaitingPrice, s.totalMinor, s.paymentProofCount,
      (s.payment?.proofs || []).map(p => p.id), s.payment?.proofsEnabled, s.can, (s.deliveryProofs || []).filter(p => Math.min(p.expiresAt, cap) > now).map(p => [p.id, Math.min(p.expiresAt, cap)])]);
    if (sig !== S.mainSig) {
      S.mainSig = sig;
      main.replaceChildren(...[closedBanner(s), summary(s), s.role === "buyer" ? buyerPanel(s) : shopPanel(s), deliveryProofs(s)].filter(Boolean));
    }
    paintLive();
    tick();
  }

  function progress(s) {
    const paid = ["processing", "completed", "refunded"].includes(s.status) || s.paymentStatus === "approved";
    const steps = [
      ["Order placed", true],
      ["Payment confirmed", paid],
      ["Shop marked it delivered", !!s.ownerCompleted],
      ["Buyer confirmed receipt", !!s.buyerReceived],
    ];
    const nextAt = steps.findIndex(x => !x[1]);
    return h("ol", { class: "osn-track", "aria-label": "Order progress" }, steps.map(([t, done], i) =>
      h("li", { class: "osn-step" + (done ? " done" : i === nextAt && !s.closed ? " now" : ""), "aria-current": i === nextAt && !s.closed ? "step" : null },
        h("span", { class: "osn-dot", "aria-hidden": "true" }, done ? "✓" : String(i + 1)), h("span", {}, t))));
  }

  function closedBanner(s) {
    if (!s.closed) return null;
    if (s.status === "completed") return h("div", { class: "notice good", role: "status" }, h("b", {}, "Order completed. "), "The shop delivered it and the buyer confirmed receipt. This session is closed.");
    return h("div", { class: "notice err", role: "status" }, h("b", {}, `Order ${ENDED[s.status].toLowerCase()}. `), "This session is closed.");
  }

  function summary(s) {
    return h("div", { class: "panel" }, h("h2", {}, "Order details"),
      s.recipient && h("p", { class: "small" }, "Delivering to: ", h("b", {}, s.recipient.displayName || s.recipient.username), s.recipient.displayName ? ` (@${s.recipient.username})` : ""),
      h("ul", { class: "osn-items" }, (s.items || []).map(x => h("li", { class: "row between small" }, h("span", {}, `${x.quantity} × ${x.name}`), h("span", {}, money(x.line_total_minor))))),
      // Same itemized lines the checkout card showed: Subtotal, Shop Discount, Loyalty Tier Discount, Shop / Platform Promo.
      priceLines({ subtotalMinor: s.subtotalMinor, discountMinor: s.discountMinor, breakdown: s.breakdown }),
      h("div", { class: "row between" }, h("b", {}, s.awaitingPrice ? "Estimated total" : "Total"), h("b", { class: "order-amount" }, money(s.totalMinor))));
  }

  const actionBtn = (text, status, opts = {}) => h("button", { class: "button" + (opts.sm ? " sm" : "") + (opts.danger ? " danger" : opts.ghost ? " ghost" : ""), type: "button",
    disabled: S.snap.closed || undefined, onclick: e => setStatus(e.currentTarget, status, opts.ask, opts.done) }, text);

  function buyerPanel(s) {
    if (s.closed) return null;
    if (s.status === "processing" && s.ownerCompleted) {
      return h("div", { class: "panel osn-confirm" }, h("h2", {}, "Did you receive your order?"),
        h("p", {}, "The shop marked this order delivered. Check what you received, then confirm. The order closes once you confirm."),
        h("div", { class: "row" }, actionBtn("Order received", "completed", { ask: "Confirm you received this order? This closes the order.", done: "Thanks. Your order is complete." })));
    }
    if (s.status === "processing") return h("div", { class: "notice", role: "status" }, h("b", {}, "The shop is working on your order. "), "You will see it here the moment they mark it delivered.");
    if (s.awaitingPrice) return h("div", { class: "notice", role: "status" }, h("b", {}, "Waiting for the shop. "), "The shop confirms your final price first. Payment details appear here once it is set.");
    const pay = s.payment || {}, canProof = pay.proofsEnabled && ["awaiting_payment", "payment_review"].includes(s.status);
    return h("div", { class: "panel" }, h("h2", {}, "Pay for this order"),
      h("p", { class: "osn-instructions" }, pay.instructions || "This shop has not added payment instructions yet. Use the chat to ask how to pay."),
      pay.qr && (S.qr ??= qrPanel({ orderId, qr: pay.qr, shopName: s.shop.name })),
      pay.proofs?.length ? h("p", { class: "small" }, pay.proofs.length === 1 ? "1 payment proof submitted. The shop will review it." : `${pay.proofs.length} payment proofs submitted. The shop will review them.`) : null,
      canProof && uploader("payment", { label: s.status === "payment_review" ? "Add another payment proof" : pay.proofRequired ? "Upload your payment proof (required)" : "Upload your payment proof (optional)",
        send: f => { const fd = new FormData(); fd.append("orderId", orderId); fd.append("file", f); return api("/api/payment-proofs", { method: "POST", form: fd }).then(() => clearPayUi()); },
        done: "Proof uploaded. The shop will review it." }),
      h("div", { class: "row" }, actionBtn("Cancel order", "cancelled", { sm: true, danger: true, ask: "Cancel this order?", done: "Order cancelled." })));
  }

  function shopPanel(s) {
    if (s.closed) return null;
    const can = s.can || {};
    if (!can.update) return h("div", { class: "notice small" }, "You can view this order but not change it.");
    const pay = s.payment || {};
    const proofs = pay.proofs?.length ? h("div", { class: "stack" }, h("b", {}, pay.proofs.length === 1 ? "Payment proof" : `${pay.proofs.length} payment proofs`),
      h("div", { class: "proof-grid" }, pay.proofs.map((p, i) => fileLink(`/api/payment-proofs/${encodeURIComponent(p.id)}`, p.mimeType, `Payment proof ${i + 1}`)))) : null;
    if (PAYING.includes(s.status)) {
      return h("div", { class: "panel" }, h("h2", {}, s.status === "payment_review" ? "Review the payment" : "Waiting for payment"),
        s.awaitingPrice && h("div", { class: "notice warn small" }, "Set the final price from the shop dashboard before confirming payment."),
        proofs || h("p", { class: "muted small" }, "No payment proof submitted yet."),
        h("div", { class: "row" }, actionBtn("Confirm payment", "processing", { done: "Payment confirmed." }),
          actionBtn("Reject", "rejected", { danger: true, ask: "Reject this order?", done: "Order rejected." }),
          actionBtn("Cancel", "cancelled", { danger: true, ask: "Cancel this order?", done: "Order cancelled." })));
    }
    if (s.status === "processing") {
      return h("div", { class: "panel" }, h("h2", {}, s.ownerCompleted ? "Delivered — waiting for buyer confirmation" : "Deliver this order"),
        s.ownerCompleted ? h("p", { class: "small" }, "You marked this order delivered. It stays open until the buyer confirms they received it.")
          : h("p", { class: "small" }, "When the buyer has their order, mark it delivered. The order closes once the buyer confirms receipt."),
        pay.proofsEnabled && uploader("delivery", { label: "Send a delivery proof to the buyer", hint: "The buyer sees it right away. It is removed automatically after 1 hour.",
          send: f => { const fd = new FormData(); fd.append("file", f); return api(`${base}/delivery-proof`, { method: "POST", form: fd }); }, done: "Delivery proof sent." }),
        h("div", { class: "row" }, !s.ownerCompleted && actionBtn("Completed / Delivered", "completed", { ask: "Mark this order as delivered? The buyer will be asked to confirm receipt.", done: "Marked delivered. Waiting for the buyer." }),
          actionBtn("Cancel order", "cancelled", { sm: true, danger: true, ask: "Cancel this order?", done: "Order cancelled." })));
    }
    return null;
  }

  function deliveryProofs(s) {
    const now = Date.now(), cap = S.session?.expiresAt ?? Infinity;
    const list = (s.deliveryProofs || []).map(p => ({ ...p, until: Math.min(p.expiresAt, cap) })).filter(p => p.until > now);
    if (s.closed || (!list.length && s.status !== "processing")) return null;
    return h("div", { class: "panel" }, h("h2", {}, "Delivery proof"),
      list.length ? h("div", { class: "proof-grid" }, list.map((p, i) => h("figure", { class: "proof-item osn-proof" },
        fileLink(`/api/delivery-proofs/${encodeURIComponent(p.id)}`, p.mimeType, `Delivery proof ${i + 1}`),
        h("figcaption", { class: "small" }, h("span", { class: "badge warn osn-validity" }, "Available for ", h("span", { "data-exp": String(p.until) }, clock(p.until - now)))))))
        : h("p", { class: "muted small" }, s.role === "buyer" ? "No delivery proof yet. If the shop sends one, it appears here and stays available for 1 hour." : "No delivery proof sent yet."));
  }

  function fileLink(src, mime, name) {
    if (mime === "application/pdf") return h("a", { class: "button sm ghost", href: src, target: "_blank", rel: "noopener" }, `Open ${name} (PDF)`);
    const img = h("img", { class: "proof-img", src, alt: name, loading: "lazy", decoding: "async" });
    const a = h("a", { class: "osn-thumb", href: src, target: "_blank", rel: "noopener", "aria-label": `Open ${name} full size` }, img);
    img.addEventListener("error", () => a.replaceWith(h("p", { class: "muted small" }, `${name} is no longer available.`)));
    return a;
  }

  /** One uploader per kind, kept across repaints so a chosen file survives live updates. */
  function uploader(key, opts) {
    const kept = S.uploads.get(key);
    if (kept) { kept.setLabel(opts.label); return kept.el; }
    const made = buildUploader(opts);
    S.uploads.set(key, made);
    return made.el;
  }
  function buildUploader({ label, hint, send, done }) {
    let file = null;
    const msg = h("p", { class: "form-msg", role: "status", "aria-live": "polite" });
    const nameEl = h("span", { class: "small" });
    const btn = h("button", { class: "button sm", type: "button", disabled: true }, "Upload");
    const titleEl = h("b", {}, label);
    const pick = h("input", { type: "file", class: "proof-input", accept: "image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf", "aria-label": label });
    pick.addEventListener("change", () => {
      const f = pick.files[0];
      if (!f) return;                                  // picker dismissed: keep whatever was chosen before
      file = null; btn.disabled = true; nameEl.textContent = "";
      if (!acceptable(f)) { msg.className = "form-msg err"; msg.textContent = "Use a JPEG, PNG, WebP or PDF."; return; }
      if (f.size > PROOF_MAX) { msg.className = "form-msg err"; msg.textContent = `That file is ${kb(f.size)}. The limit is 3 MB.`; return; }
      file = f; btn.disabled = S.snap.closed; nameEl.textContent = `${f.name} (${kb(f.size)})`; msg.textContent = "";
    });
    btn.addEventListener("click", async () => {
      if (!file) return;
      activity(); btn.disabled = true; msg.className = "form-msg"; msg.textContent = "Uploading…";
      try {
        await send(file);
        file = null; pick.value = ""; nameEl.textContent = ""; msg.className = "form-msg good"; msg.textContent = done;
        toast(done); await refresh();
      }
      catch (e) { btn.disabled = false; msg.className = "form-msg err"; msg.textContent = e.message; }
    });
    const el = h("div", { class: "proof-box stack" }, h("label", { class: "proof-zone" }, titleEl, h("small", { class: "muted" }, hint || "JPEG, PNG, WebP or PDF, up to 3 MB"), pick),
      h("div", { class: "row" }, nameEl, btn), msg);
    return { el, setLabel: t => { titleEl.textContent = t; pick.setAttribute("aria-label", t); } };
  }

  async function setStatus(btn, status, ask, done) {
    activity();
    if (ask && !confirm(ask)) return;
    btn.disabled = true;
    try { await api(`${base}/status`, { method: "POST", body: { status } }); toast(done || "Order updated."); await refresh(); }
    catch (e) { toast(e.message, true); btn.disabled = false; if (e.status === 409) await refresh(); }
  }

  /* ---------- live column ---------- */
  const CONN_TEXT = { off: "Off", connecting: "Connecting…", live: "Live", paused: "Paused", closed: "Session closed", unavailable: "Live updates unavailable" };
  function paintLive() {
    const s = S.snap;
    liveState.textContent = CONN_TEXT[S.conn] || "";
    liveState.className = "osn-live-state badge " + (S.conn === "live" ? "ok" : S.conn === "closed" ? "bad" : "warn");
    resumeBtn.hidden = !(S.conn === "paused" && !s.closed);
    const other = s.role === "buyer" ? "shop" : "buyer";
    presenceEl.textContent = S.conn !== "live" ? (S.note || (s.closed ? "This order is closed, so the live session has ended." : "Live updates and chat resume when you interact with this page."))
      : S.presence?.[other] ? (other === "shop" ? "The shop is viewing this order." : "The buyer is viewing this order.") : (other === "shop" ? "The shop is not viewing this order right now." : "The buyer is not viewing this order right now.");
    sessionEl.replaceChildren(...(S.session && S.session.expiresAt > Date.now() && S.conn === "live" && !s.closed ? ["Live session ends in ", h("span", { "data-exp": String(S.session.expiresAt) }, clock(S.session.expiresAt - Date.now()))] : []));
    const off = s.closed || S.conn !== "live";
    input.disabled = s.closed; sendBtn.disabled = off;
    input.placeholder = s.closed ? "Chat is off for closed orders" : "Write a short message";
    chatEmpty.hidden = S.chat.length > 0;
  }
  function msgEl(m) {
    const mine = m.from === S.snap.role;
    const who = mine ? "You" : m.from === "shop" ? `Shop (${m.name})` : `Buyer (${m.name})`;
    return h("li", { class: "osn-msg" + (mine ? " mine" : "") }, h("span", { class: "osn-msg-meta small muted" }, `${who}, ${timeOf(m.at)}`), h("p", { class: "osn-msg-text" }, m.text));
  }
  function paintChat() { log.replaceChildren(...S.chat.map(msgEl)); chatEmpty.hidden = S.chat.length > 0; log.scrollTop = log.scrollHeight; }
  function addChat(m) {
    if (!m || typeof m.text !== "string") return;
    S.chat.push(m); if (S.chat.length > CHAT_CAP) { S.chat.splice(0, S.chat.length - CHAT_CAP); return paintChat(); }
    log.append(msgEl(m)); chatEmpty.hidden = true; log.scrollTop = log.scrollHeight;
  }
  function sendChat() {
    const text = input.value.trim().slice(0, CHAT_MAX);
    if (!text || S.snap.closed) return;
    activity();
    if (!ws || ws.readyState !== WebSocket.OPEN) { toast("Reconnecting. Send your message again in a moment.", true); return; }
    ws.send(JSON.stringify({ t: "chat", text })); input.value = "";
  }

  /* ---------- countdowns (display only; no network) ---------- */
  let tickT = 0;
  function tick() {
    clearTimeout(tickT); tickT = 0;
    if (S.stopped) return;
    const els = root.querySelectorAll("[data-exp]"), now = Date.now();
    let lapsed = false;
    for (const el of els) { const left = Number(el.dataset.exp) - now; if (left <= 0) lapsed = true; else el.textContent = clock(left); }
    if (lapsed) { paint(); return; }                 // an expired proof or session leaves the screen; the Worker already refuses to serve it
    if (els.length && !document.hidden) tickT = setTimeout(tick, 1000);
  }

  /* ---------- refresh from the Worker (on open, after an action, or when a live push says the order changed) ---------- */
  let refreshing = null, again = false;
  async function refresh() {
    if (refreshing) { again = true; return refreshing; }
    refreshing = (async () => {
      do {
        again = false;
        try { S.snap = await api(`${base}/session`); }
        catch (e) { if (e.status === 404) { S.stopped = true; teardown(); show(errorPanel(e)); return; } toast(e.message, true); }
      } while (again);
      if (S.stopped) return;
      if (S.snap.closed) disconnect("closed"); else if (!S.snap.liveEnabled) { S.conn = "unavailable"; }
      paint();
    })();
    try { await refreshing; } finally { refreshing = null; }
  }

  /* ---------- live connection: hibernation-friendly, closes after 10 minutes idle or when hidden ---------- */
  let ws = null, retryT = 0, pingT = 0, idleT = 0, tries = 0, lastAct = Date.now(), reason = null;
  const setConn = c => { S.conn = c; paintLive(); };

  function connect() {
    if (S.stopped || ws || S.snap.closed || !S.snap.liveEnabled || document.hidden) return;
    clearTimeout(retryT); reason = null; setConn("connecting");
    let sock;
    try { sock = new WebSocket(`${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}${base}/live`); }
    catch { setConn("paused"); S.note = "Live updates could not start. Tap Resume to try again."; return paintLive(); }
    ws = sock;
    sock.addEventListener("open", () => { if (ws !== sock) return; tries = 0; S.note = ""; setConn("live"); schedulePing(); armIdle(); });
    sock.addEventListener("message", e => { if (ws === sock) onMessage(e.data); });
    sock.addEventListener("close", e => { if (ws !== sock) return; ws = null; clearTimeout(pingT); clearTimeout(idleT); onClose(e.code); });
  }
  function disconnect(why) {
    reason = why; clearTimeout(retryT); clearTimeout(pingT); clearTimeout(idleT);
    const sock = ws; ws = null;
    if (sock && sock.readyState <= WebSocket.OPEN) { try { sock.close(1000, why); } catch { /* already closing */ } }
    S.chat = []; paintChat();                       // ephemeral: a paused or closed session does not keep its chat
    setConn(why === "closed" ? "closed" : why === "leave" ? "off" : "paused");
  }
  function onClose(code) {
    S.chat = []; paintChat();
    if (S.stopped || reason) return;
    if (code === CLOSE_ORDER_CLOSED) { setConn("closed"); refresh(); return; }
    if (code === CLOSE_SESSION_EXPIRED) {
      S.session = null; S.note = "The live session ended after 1 hour and any delivery proof was removed. Tap Resume to start a new one.";
      reason = "expired"; setConn("paused"); refresh(); return;
    }
    if (document.hidden || Date.now() - lastAct >= IDLE_MS) { reason = "idle"; setConn("paused"); return; }
    tries += 1;
    if (tries === 3) refresh();                      // repeated failures: the order may have closed or access changed
    if (tries > 6) { reason = "lost"; S.note = "The live connection was lost. Tap Resume to try again."; setConn("paused"); return; }
    setConn("connecting");
    retryT = setTimeout(connect, Math.min(30_000, 1000 * 2 ** (tries - 1)));
  }
  function onMessage(raw) {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.t !== "string") return;
    if (m.t === "state" && m.state) {
      const prev = S.snap, next = m.state;
      S.session = m.session || null;
      const changed = ["status", "paymentStatus", "awaitingPrice", "paymentProofCount", "ownerCompleted", "buyerReceived", "closed", "totalMinor"].some(k => prev[k] !== next[k]);
      S.snap = { ...prev, ...next };
      if (changed && prev.status) { lastAct = Date.now(); refresh(); } else paint();
    } else if (m.t === "chat_history") { S.chat = Array.isArray(m.list) ? m.list.slice(-CHAT_CAP) : []; paintChat(); }
    else if (m.t === "chat") { lastAct = Date.now(); addChat(m.m); }
    else if (m.t === "presence") { S.presence = m.roles || null; paintLive(); }
    else if (m.t === "expired") { S.session = null; S.snap = { ...S.snap, deliveryProofs: [] }; paint(); toast("The live session ended after 1 hour. Delivery proof was removed."); }
    else if (m.t === "closed") { refresh(); }
    else if (m.t === "notice" && typeof m.text === "string") toast(m.text, true);
  }
  function schedulePing() {
    clearTimeout(pingT);
    pingT = setTimeout(() => { if (ws?.readyState === WebSocket.OPEN) { try { ws.send("ping"); } catch { /* closing */ } schedulePing(); } }, PING_MS);
  }
  function armIdle() {
    clearTimeout(idleT);
    idleT = setTimeout(() => { if (Date.now() - lastAct >= IDLE_MS) disconnect("idle"); else armIdle(); }, Math.max(1000, IDLE_MS - (Date.now() - lastAct)));
  }
  /** Any interaction keeps the session alive; after a pause it reconnects. */
  function activity(force = false) {
    lastAct = Date.now();
    if (S.stopped || S.snap.closed) return;
    if (!ws && (force || reason === "idle" || reason === "hidden" || reason === "expired" || reason === "lost")) { tries = 0; connect(); }
  }

  const onAct = () => activity();
  let hideT = 0;
  const onVis = () => {
    clearTimeout(hideT);
    if (document.hidden) hideT = setTimeout(() => { if (document.hidden) disconnect("hidden"); }, HIDDEN_GRACE_MS);
    else { activity(); tick(); }
  };
  const onHide = () => disconnect("hidden");
  for (const ev of ["click", "keydown", "pointerdown", "focusin"]) document.addEventListener(ev, onAct, true);
  window.addEventListener("focus", onAct);
  document.addEventListener("visibilitychange", onVis);
  window.addEventListener("pagehide", onHide);
  input.addEventListener("input", onAct);

  function teardown() {
    for (const ev of ["click", "keydown", "pointerdown", "focusin"]) document.removeEventListener(ev, onAct, true);
    window.removeEventListener("focus", onAct);
    document.removeEventListener("visibilitychange", onVis);
    window.removeEventListener("pagehide", onHide);
    clearTimeout(tickT); clearTimeout(hideT);
  }

  if (!snap.liveEnabled && !snap.closed) S.conn = "unavailable";
  if (snap.closed) S.conn = "closed";
  paint(); paintChat();
  connect();

  return { stop() { if (S.stopped) return; S.stopped = true; disconnect("leave"); teardown(); } };
}
