// Live human support, client side: shared icons and mascot, the modal shell, and the ephemeral text-only chat panel.
// Used by the Help page (customer) and the Support section of the staff / owner panel (agent).
// Every string from the server is inserted with textContent through h(); nothing here uses innerHTML.
import { h, api, state, toast } from "./core.js";

const NS = "http://www.w3.org/2000/svg";
const PATHS = {
  book: ["M3 5.5C5.5 4.5 8.5 4.5 12 6.5c3.5-2 6.5-2 9-1V19c-2.5-1-5.5-1-9 1-3.5-2-6.5-2-9-1z", "M12 6.5V20"],
  cart: ["M3 4h2l2.4 11h10.2L20 7H6.2", "M9 20a1 1 0 1 0 0-.01M17 20a1 1 0 1 0 0-.01"],
  card: ["M3 6h18v12H3z", "M3 10h18", "M6.5 15h4"],
  user: ["M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M4.5 21c0-4 3.4-6.5 7.5-6.5s7.5 2.5 7.5 6.5"],
  store: ["M4 9l1.5-5h13L20 9", "M4 9a2.7 2.7 0 0 0 5.3 0 2.7 2.7 0 0 0 5.4 0A2.7 2.7 0 0 0 20 9", "M5.5 11.5V20h13v-8.5", "M10 20v-5h4v5"],
  search: ["M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z", "M20.5 20.5L16 16"],
  shield: ["M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6z", "M12 8v5", "M12 16.2v.1"],
  doc: ["M6 3h9l4 4v14H6z", "M14 3v5h5", "M9 13h6M9 17h6"],
  headset: ["M4 13v-1a8 8 0 0 1 16 0v1", "M4 13h3v5H5a1 1 0 0 1-1-1z", "M20 13h-3v5h2a1 1 0 0 0 1-1z", "M18 18c0 2-2 3-5 3"],
  bolt: ["M13 2L4 14h7l-1 8 9-12h-7z"],
  check: ["M12 3l8 3v6c0 4.5-3.2 7.8-8 9-4.8-1.2-8-4.5-8-9V6z", "M8.5 12l2.5 2.5L15.5 10"],
  lock: ["M6 11h12v9H6z", "M8.5 11V8a3.5 3.5 0 0 1 7 0v3"],
  chat: ["M4 5h16v11H9l-5 4z", "M8.5 10.5h.01M12 10.5h.01M15.5 10.5h.01"],
  plane: ["M21 3L3 10.5l6.5 2.5L12 20z", "M21 3L9.5 13"],
  back: ["M19 12H5", "M11 6l-6 6 6 6"],
  arrow: ["M5 12h14", "M13 6l6 6-6 6"],
  close: ["M6 6l12 12M18 6L6 18"],
  info: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 11v5", "M12 7.8v.1"]
};
export function ico(name, cls = "ico") {
  const s = document.createElementNS(NS, "svg");
  for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "1.8", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true", focusable: "false", class: cls })) s.setAttribute(k, v);
  for (const d of PATHS[name] || []) { const p = document.createElementNS(NS, "path"); p.setAttribute("d", d); s.append(p); }
  return s;
}

/** The RoShop helper mascot, drawn inline so it needs no image file and follows the theme. bubble: "q" (question mark) or "dots". */
export function mascot(bubble = "q", cls = "mascot") {
  const el = (tag, attrs, ...kids) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); n.append(...kids); return n; };
  const s = el("svg", { viewBox: "0 0 140 130", class: cls, role: "img", "aria-label": "RoShop helper robot" });
  s.append(
    el("path", { d: "M36 104q34-18 68 0v18H36z", fill: "#9cc4ff" }),
    el("circle", { cx: "70", cy: "112", r: "7", fill: "#1d63ff" }),
    el("path", { d: "M20 58a50 50 0 0 1 100 0", fill: "none", stroke: "#2fa8ff", "stroke-width": "7", "stroke-linecap": "round" }),
    el("rect", { x: "10", y: "52", width: "15", height: "32", rx: "7", fill: "#2fa8ff" }),
    el("rect", { x: "115", y: "52", width: "15", height: "32", rx: "7", fill: "#2fa8ff" }),
    el("path", { d: "M122 82q0 20-26 22", fill: "none", stroke: "#2fa8ff", "stroke-width": "4", "stroke-linecap": "round" }),
    el("rect", { x: "24", y: "28", width: "92", height: "72", rx: "32", fill: "#dbe9ff" }),
    el("rect", { x: "34", y: "40", width: "72", height: "46", rx: "22", fill: "#07122e" }),
    el("path", { d: "M50 62q7-10 14 0M76 62q7-10 14 0", fill: "none", stroke: "#4de2ff", "stroke-width": "4.5", "stroke-linecap": "round" }),
    el("path", { d: "M60 72q10 7 20 0", fill: "none", stroke: "#4de2ff", "stroke-width": "3.5", "stroke-linecap": "round" }),
    el("rect", { x: "92", y: "4", width: "40", height: "30", rx: "14", fill: "#1d63ff" }),
    el("path", { d: "M100 32l-4 10 12-8z", fill: "#1d63ff" }),
    bubble === "dots"
      ? el("g", { fill: "#ffffff" }, el("circle", { cx: "103", cy: "19", r: "3" }), el("circle", { cx: "112", cy: "19", r: "3" }), el("circle", { cx: "121", cy: "19", r: "3" }))
      : el("text", { x: "112", y: "27", "text-anchor": "middle", "font-size": "22", "font-weight": "800", fill: "#ffffff", "font-family": "system-ui,sans-serif" }, "?"));
  return s;
}

/** Accessible modal: Escape and the backdrop close it, focus moves in and returns, Tab stays inside. */
export function openModal(content, { label, onClose } = {}) {
  const prev = document.activeElement;
  const closeBtn = h("button", { class: "hm-close", type: "button", "aria-label": "Close" }, ico("close"));
  const box = h("div", { class: "hm-box", role: "dialog", "aria-modal": "true", "aria-label": label || "Dialog", tabindex: "-1" }, closeBtn, content);
  const back = h("div", { class: "hm-backdrop" }, box);
  let closed = false;
  const close = () => { if (closed) return; closed = true; document.removeEventListener("keydown", onKey, true); back.remove(); document.body.classList.remove("hm-open"); try { onClose?.(); } catch { /* ignore */ } prev?.focus?.({ preventScroll: true }); };
  const onKey = e => {
    if (e.key === "Escape") { e.preventDefault(); close(); return; }
    if (e.key !== "Tab") return;
    const f = [...box.querySelectorAll("a[href],button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled])")].filter(x => !x.hidden && x.offsetParent !== null);
    if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  };
  closeBtn.addEventListener("click", close);
  back.addEventListener("mousedown", e => { if (e.target === back) close(); });
  document.addEventListener("keydown", onKey, true);
  document.body.classList.add("hm-open"); document.body.append(back); box.focus({ preventScroll: true });
  return { close, box };
}

const wsUrl = path => `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}${path}`;
const clock = t => new Date(t).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/**
 * One live chat. role "customer" talks to /api/support-live/sessions/<id>/live, role "agent" to /api/admin/support-live/sessions/<id>/live.
 * Text only. Nothing is stored in the browser either: when the chat ends the log is just left on screen until the panel closes.
 * Returns { root, dispose }.
 */
export function liveChat({ id, role, onEnded }) {
  const base = role === "agent" ? `/api/admin/support-live/sessions/${id}` : `/api/support-live/sessions/${id}`;
  const status = h("p", { class: "lc-status", role: "status" }, "Connecting…");
  const log = h("div", { class: "lc-log", role: "log", "aria-live": "polite", tabindex: "0" });
  const input = h("input", { class: "lc-input", maxlength: "500", autocomplete: "off", placeholder: "Type a message…", "aria-label": "Message", disabled: true });
  const sendBtn = h("button", { class: "lc-send", type: "submit", "aria-label": "Send message", disabled: true }, ico("plane"));
  const endBtn = h("button", { class: "button sm ghost", type: "button" }, "End chat");
  const form = h("form", { class: "lc-form" }, input, sendBtn);
  const root = h("div", { class: "lc" }, status, log, form, h("div", { class: "lc-foot" }, h("small", { class: "muted" }, "Text only. Nothing is saved after the chat ends."), endBtn));
  let ws = null, over = false, tries = 0, ping = null, canSend = false;
  const pending = new Map();

  const setSend = on => { canSend = on; input.disabled = !on; sendBtn.disabled = !on; };
  const bubble = (m, mine) => {
    const b = h("div", { class: "lc-msg " + (mine ? "me" : "them") }, h("span", { class: "lc-name" }, mine ? "You" : m.name || "Support"), h("span", { class: "lc-text" }, m.text), h("time", { class: "lc-time" }, m.at ? clock(m.at) : ""));
    log.append(b); log.scrollTop = log.scrollHeight; return b;
  };
  const note = text => { log.append(h("div", { class: "lc-note" }, text)); log.scrollTop = log.scrollHeight; };
  const finish = text => {
    if (over) return; over = true; setSend(false); clearInterval(ping);
    note(text || "The chat has ended."); status.textContent = "Chat ended.";
    try { ws?.close(1000, "done"); } catch { /* closed */ }
    endBtn.hidden = true; onEnded?.();
  };

  function connect() {
    try { ws = new WebSocket(wsUrl(base + "/live")); } catch { status.textContent = "Could not connect."; return; }
    ws.addEventListener("open", () => { tries = 0; clearInterval(ping); ping = setInterval(() => { try { if (ws.readyState === 1) ws.send("ping"); } catch { /* closing */ } }, 30000); });
    ws.addEventListener("message", ev => {
      let m; try { m = JSON.parse(ev.data); } catch { return; }          // "pong" keep-alives are not JSON
      if (!m || typeof m !== "object") return;
      if (m.t === "state") {
        const active = m.status === "active";
        status.textContent = role === "agent" ? `Chatting with ${m.customer || "customer"}` : active ? `Connected to RoShop Support${m.agent ? " · " + m.agent : ""}` : "Waiting for an agent to join…";
        setSend(role === "agent" || active); if (!input.disabled) input.focus({ preventScroll: true });
      } else if (m.t === "history" && Array.isArray(m.list)) { log.replaceChildren(); for (const x of m.list) bubble(x, x.from === role); }
      else if (m.t === "msg" && m.m) bubble(m.m, false);
      else if (m.t === "ack" && m.m) { pending.get(m.cid)?.remove(); pending.delete(m.cid); bubble(m.m, true); }
      else if (m.t === "nack") { pending.get(m.cid)?.classList.add("failed"); pending.delete(m.cid); toast(String(m.text || "Message not sent."), true); }
      else if (m.t === "notice" && m.text) note(String(m.text));
      else if (m.t === "ended") finish(String(m.text || "The chat has ended."));
    });
    ws.addEventListener("close", ev => {
      clearInterval(ping); if (over) return;
      if (ev.code === 4300) return finish("The chat has ended.");
      setSend(false);
      if (++tries > 5) { status.textContent = "Connection lost."; return finish("The connection was lost. You can start a new chat."); }
      status.textContent = "Reconnecting…"; setTimeout(() => { if (!over) connect(); }, Math.min(1000 * 2 ** tries, 8000));
    });
  }

  form.addEventListener("submit", e => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text || !canSend || !ws || ws.readyState !== 1) return;
    const cid = Math.random().toString(36).slice(2, 12);
    pending.set(cid, bubble({ text, at: Date.now() }, true)); pending.get(cid).classList.add("pending");
    try { ws.send(JSON.stringify({ t: "msg", cid, text })); } catch { toast("Not connected. Try again in a moment.", true); }
    input.value = "";
  });
  endBtn.addEventListener("click", () => { if (!over && confirm("End this chat for everyone?")) { try { ws?.send(JSON.stringify({ t: "end" })); } catch { finish("The chat has ended."); } } });
  connect();
  return { root, dispose: () => { over = true; clearInterval(ping); try { ws?.close(1000, "left"); } catch { /* closed */ } } };
}

/** Agent: open a waiting or active chat from the queue. */
export function openAgentChat(id, customer) {
  const chat = liveChat({ id, role: "agent" });
  return openModal(h("div", { class: "hm-body" }, h("h2", {}, "Live chat" + (customer ? " · " + customer : "")), chat.root), { label: "Live support chat", onClose: chat.dispose });
}

/** Customer: the "Connect with Human Support" dialog. onAssistant(askRequest) is called for "Back to Assistant" and for the away fallback. */
export function openHumanSupport({ onAssistant } = {}) {
  const body = h("div", { class: "hm-body" });
  let chat = null;
  const m = openModal(body, { label: "Connect with Human Support", onClose: () => chat?.dispose() });
  const feature = (name, a, b) => h("li", {}, ico(name, "ico feat"), h("span", {}, a, b ? h("br") : null, b));
  const backBtn = h("button", { class: "button ghost hm-wide", type: "button", onclick: () => { m.close(); onAssistant?.(false); } }, ico("back"), "Back to Assistant");
  const frame = (statusNode, action) => body.replaceChildren(
    h("div", { class: "hm-hero" }, mascot("dots", "mascot hm-mascot"), h("div", {}, h("h2", { class: "hm-title" }, "Connect with ", h("span", { class: "grad" }, "Human Support")), h("p", { class: "muted" }, "You’re about to chat with a RoShop human support agent."))),
    statusNode,
    h("ul", { class: "hm-feats" }, feature("bolt", "Get instant", "assistance"), feature("check", "Friendly &", "professional support"), feature("lock", "Text-only chat,", "nothing saved")),
    action, h("p", { class: "hm-note" }, ico("info", "ico sm"), "No permanent chat transcript after the session ends."), backBtn);
  const showChat = id => { chat = liveChat({ id, role: "customer", onEnded: () => {} }); body.replaceChildren(h("h2", { class: "hm-title sm" }, "Live chat with RoShop Support"), chat.root); };

  (async () => {
    body.replaceChildren(h("div", { class: "loading" }, h("span", { class: "spinner" }), "Checking support availability…"));
    let st = null, mine = null;
    try { st = await api("/api/support-live/status"); } catch { /* treated as away below */ }
    if (state.me) { try { mine = (await api("/api/support-live/mine")).id; } catch { /* no chat to resume */ } }
    if (mine) return showChat(mine);
    if (!st?.online) {
      const away = h("div", { class: "hm-status away" }, ico("headset", "ico lg"), h("div", {}, h("b", {}, "Support is Away"), h("p", {}, st?.awayMessage || "Live chat is not available right now.")));
      const act = st?.requestsAllowed === false ? h("p", { class: "muted small" }, "Support requests are paused while the team is away.")
        : h("button", { class: "button hm-wide", type: "button", onclick: () => { m.close(); onAssistant?.(true); } }, "Send a support request", ico("arrow"));
      return frame(away, act);
    }
    const on = h("div", { class: "hm-status" }, ico("headset", "ico lg"), h("div", {}, h("b", { class: "ok-text" }, "● Support is Online"), h("p", {}, "Our team is ready to help you in real time.")));
    if (!state.me) return frame(on, h("a", { class: "button hm-wide", href: "/login?next=" + encodeURIComponent("/help") }, "Log in to start a live chat", ico("arrow")));
    const start = h("button", { class: "button hm-wide hm-cta", type: "button" }, ico("chat"), "Start Live Chat", ico("arrow"));
    start.addEventListener("click", async () => {
      if (start.disabled) return; start.disabled = true;
      try { const r = await api("/api/support-live/sessions", { method: "POST", body: {} }); showChat(r.id); }
      catch (e) { toast(e.message, true); start.disabled = false; if (e.data?.away) { m.close(); onAssistant?.(true); } }
    });
    frame(on, start);
  })();
  return m;
}
