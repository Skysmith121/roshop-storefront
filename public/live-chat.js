// Live human support, client side: shared icons and mascot, the modal shell, and the entry points into a live chat.
// The chat itself no longer lives in a small dialog: a started or resumed chat opens in the dedicated full-size secured session view
// (/support/session/<id>, see support-session.js) for both the customer (Help page) and the agent (Support section of the staff / owner panel).
// Every string from the server is inserted with textContent through h(); nothing here uses innerHTML.
import { h, api, state, toast, go } from "./core.js";

/** The dedicated full-size session route. Access is enforced by the Worker: only the session's customer and the agent handling it. */
export const supportSessionPath = id => "/support/session/" + id;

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
  info: ["M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z", "M12 11v5", "M12 7.8v.1"],
  image: ["M4 5h16v14H4z", "M4 16l5-5 4 4 3-3 4 4", "M9 9.5h.01"],
  download: ["M12 4v11", "M7 11l5 5 5-5", "M5 20h14"]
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

/** Agent: open (or return to) a waiting or active chat from the queue, in the full-size secured session view. */
export function openAgentChat(id) { go(supportSessionPath(id)); }

/** Customer: the "Connect with Human Support" dialog. onAssistant(askRequest) is called for "Back to Assistant" and for the away fallback. */
export function openHumanSupport({ onAssistant } = {}) {
  const body = h("div", { class: "hm-body" });
  const m = openModal(body, { label: "Connect with Human Support" });
  const feature = (name, a, b) => h("li", {}, ico(name, "ico feat"), h("span", {}, a, b ? h("br") : null, b));
  const backBtn = h("button", { class: "button ghost hm-wide", type: "button", onclick: () => { m.close(); onAssistant?.(false); } }, ico("back"), "Back to Assistant");
  const frame = (statusNode, action) => body.replaceChildren(
    h("div", { class: "hm-hero" }, mascot("dots", "mascot hm-mascot"), h("div", {}, h("h2", { class: "hm-title" }, "Connect with ", h("span", { class: "grad" }, "Human Support")), h("p", { class: "muted" }, "You’re about to chat with a RoShop human support agent."))),
    statusNode,
    h("ul", { class: "hm-feats" }, feature("bolt", "Get instant", "assistance"), feature("check", "Friendly &", "professional support"), feature("lock", "Secure chat & images,", "nothing saved")),
    action, h("p", { class: "hm-note" }, ico("info", "ico sm"), "Opens a secured full-screen session. Nothing is saved after it ends."), backBtn);
  // A live chat never stays in this small dialog: it opens in the dedicated full-size secured session view.
  const showChat = id => { m.close(); go(supportSessionPath(id)); };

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
