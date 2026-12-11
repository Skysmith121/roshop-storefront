// Help & assistant page (/help). Two separate views, never stacked:
//   Hub view   (/help)                 the RoShop Assistant launcher: topic buttons, Human Support entry and one "Ask something…" bar.
//   Topic view (/help?topic=<slug>)    one focused conversation with the existing rule-based assistant (assistant/core) and one input bar.
// Opening a topic or asking a question is real navigation (history.pushState via go), so Back/Forward and direct links work.
// The conversation itself is the existing assistant; this file only presents it and opens the live chat dialog.
import { h, api, go, state } from "./core.js";
import { newAssistant, runDeepLink } from "./assistant/core/index.js";
import { ico, mascot, openHumanSupport } from "./live-chat.js";
import { mountCustomerBanner } from "./support-session.js";

// [url slug, assistant module id, icon, title]. Slugs are what the hub links to; the module ids and the aliases below keep every older link working.
const TOPICS = [
  ["faq", "customer-service", "book", "Help & FAQ"], ["orders", "orders", "cart", "My Orders"],
  ["payments", "payments", "card", "Payments"], ["account", "account-help", "user", "Account Help"],
  ["apply", "applications", "store", "Open a Shop"], ["track", "tracking", "search", "Track a Request"],
  ["report", "reports", "shield", "Report a Shop"], ["policies", "policies", "doc", "Policies"]
];
const ALIASES = { help: "faq", "customer-service": "faq", "account-help": "account", applications: "apply", shop: "apply", tracking: "track", reports: "report", policy: "policies" };
const ASK = { slug: "ask", id: null, ic: "chat", title: "Ask the assistant" };

/** The topic a ?topic= value names, or null. Accepts slugs, aliases and assistant module ids (premium, shop-owner-help …). */
function findTopic(value) {
  const v = String(value || "").toLowerCase(); if (!v) return null;
  if (v === ASK.slug) return ASK;
  const slug = ALIASES[v] || v, t = TOPICS.find(x => x[0] === slug);
  if (t) return { slug: t[0], id: t[1], ic: t[2], title: t[3] };
  return { slug: v, id: v, ic: "info", title: "Assistant" };
}
const topicHref = slug => "/help?topic=" + encodeURIComponent(slug);
const docsLine = () => h("p", { class: "muted small help-docs" }, "Find more: ", h("a", { href: "/docs" }, "Documentation"), " · ", h("a", { href: "/terms" }, "Terms of Use"), " · ", h("a", { href: "/privacy" }, "Privacy Policy"));

export async function helpPage(show) {
  const params = new URLSearchParams(location.search);
  const deep = params.get("report") ? ["reports", "report"] : params.get("order") ? ["orders", "orders"] : params.get("track") ? ["tracking", "track"] : null;   // ?report=shop:RS… / ?order=SF-… / ?track=APP-…
  const topic = deep ? findTopic(deep[1]) : findTopic(params.get("topic"));
  if (topic) return topicView(show, topic, params, !!deep);
  return hubView(show);
}

/* ---------------- Hub view: launcher only ---------------- */
function hubView(show) {
  const humanSub = h("small", {}, "Talk to our support team for more complex issues.");
  const escalate = h("button", { class: "button help-escalate", type: "button" }, ico("headset"), "Escalate to Human Support", ico("arrow"));
  // "Chat with the assistant instead" from the Human Support dialog opens the topic view with the contact-support flow.
  escalate.addEventListener("click", () => openHumanSupport({ onAssistant: wantsRequest => { state.helpStart = wantsRequest ? { module: "customer-service", arg: "contact" } : null; go(topicHref("faq")); } }));

  const input = h("input", { class: "help-input", name: "q", maxlength: "1500", autocomplete: "off", placeholder: "Ask something…", "aria-label": "Ask the assistant", enterkeyhint: "send" });
  const send = h("button", { class: "help-send", type: "submit", "aria-label": "Send" }, ico("plane"));
  const askForm = h("form", { class: "help-ask", onsubmit: e => { e.preventDefault(); const v = input.value.trim(); if (!v) return; state.helpStart = { ask: v }; go(topicHref(ASK.slug)); } }, input, send);

  const liveSlot = h("div", { class: "ss-slot" });   // "Active Live Support Session" banner, filled only when this account has a chat still open
  show(h("div", { class: "section help-hub" },
    h("a", { class: "help-back", href: "/" }, ico("back"), "Back to Home"),
    liveSlot,
    h("header", { class: "help-top" }, h("h1", {}, "Help & assistant"), h("p", { class: "muted" }, "Ask a question or pick a topic. Everything here is rule-based and runs on this site only.")),
    h("section", { class: "help-card" },
      h("div", { class: "help-intro" }, mascot("q"), h("div", {}, h("div", { class: "row help-name" }, h("h2", {}, "RoShop Assistant"), h("span", { class: "help-online" }, h("i", { "aria-hidden": "true" }), "Online")), h("p", {}, "Hi! I’m your RoShop Assistant. How can I help you today?"))),
      h("div", { class: "help-grid" }, TOPICS.map(([slug, , ic, text]) => h("a", { class: "help-topic", href: topicHref(slug) }, ico(ic, "ico topic-ico"), h("span", {}, text)))),
      h("div", { class: "help-human" }, ico("headset", "ico lg"), h("div", { class: "grow" }, h("b", {}, "Need Human Support?"), humanSub), escalate),
      h("div", { class: "help-or", role: "separator" }, h("span", {}, "OR")),
      askForm),
    docsLine()));

  mountCustomerBanner(liveSlot);
  // Whether people are around right now; only changes the one line under "Need Human Support?".
  api("/api/support-live/status").then(s => { humanSub.textContent = s.online ? "Our team is online now. Chat live for more complex issues." : "Our team is away. You can still send a support request."; }).catch(() => {});
}

/* ---------------- Topic view: one focused conversation ---------------- */
function topicView(show, topic, params, isDeepLink) {
  const a = newAssistant();
  const start = state.helpStart; state.helpStart = null;   // one-shot hand-off from the hub (a typed question, or the contact-support flow)

  const humanLink = h("button", { class: "help-human-link", type: "button" }, ico("headset"), "Escalate to Human Support");
  humanLink.addEventListener("click", () => openHumanSupport({ onAssistant: wantsRequest => { if (wantsRequest) a.runModule("customer-service", "contact"); a.focus(); } }));
  const restart = h("button", { class: "chip", type: "button", onclick: () => rerun() }, "Restart this topic");
  const hubLink = h("a", { class: "chip", href: "/help" }, "All topics");
  const quick = h("div", { class: "help-quick", role: "group", "aria-label": "Quick actions" }, topic.id && restart, hubLink);

  const liveSlot = h("div", { class: "ss-slot" });
  show(h("div", { class: "section help-hub help-focus" },
    h("a", { class: "help-back", href: "/help" }, ico("back"), "Back to Topics"),
    liveSlot,
    h("header", { class: "help-topic-head" },
      h("span", { class: "help-topic-badge", "aria-hidden": "true" }, ico(topic.ic, "ico lg")),
      h("div", {}, h("h1", {}, topic.title), h("p", { class: "muted" }, "RoShop Assistant · rule-based, runs on this site only")),
      humanLink),
    h("section", { class: "help-convo panel", "aria-label": topic.title + " conversation" }, quick, a.root),
    docsLine()));

  mountCustomerBanner(liveSlot);
  function rerun() { a.runModule(topic.id); a.focus(); }
  // Hand-off from the hub first, then ?report= / ?order= / ?track= deep links, then the topic's own flow. A free question (ask) starts from the assistant's menu.
  if (start?.module) a.runModule(start.module, start.arg);
  else if (start?.ask) a.submit(start.ask);
  else if (isDeepLink) runDeepLink(a, params);
  else if (topic.id) a.runModule(topic.id);
  a.focus();
}
