// Help & assistant page (/help): assistant hero card with topic buttons, the Human Support entry and the rule-based conversation.
// The conversation itself is the existing assistant (assistant/core); this file only presents it and opens the live chat dialog.
import { h, api } from "./core.js";
import { newAssistant, runDeepLink } from "./assistant/core/index.js";
import { ico, mascot, openHumanSupport } from "./live-chat.js";

const TOPICS = [
  ["customer-service", "book", "Help & FAQ"], ["orders", "cart", "My Orders"],
  ["payments", "card", "Payments"], ["account-help", "user", "Account Help"],
  ["applications", "store", "Open a Shop"], ["tracking", "search", "Track a Request"],
  ["reports", "shield", "Report a Shop"], ["policies", "doc", "Policies"]
];

export async function helpPage(show) {
  const a = newAssistant();
  const convo = h("section", { class: "help-convo panel", hidden: true, "aria-label": "Conversation" }, a.root);
  const reveal = () => { if (convo.hidden) convo.hidden = false; convo.scrollIntoView({ behavior: "smooth", block: "start" }); };
  const topic = id => { reveal(); a.runModule(id); };
  const ask = text => { reveal(); a.submit(text); };

  const humanSub = h("small", {}, "Talk to our support team for more complex issues.");
  const escalate = h("button", { class: "button help-escalate", type: "button" }, ico("headset"), "Escalate to Human Support", ico("arrow"));
  escalate.addEventListener("click", () => openHumanSupport({ onAssistant: wantsRequest => { reveal(); if (wantsRequest) a.runModule("customer-service", "contact"); } }));

  const input = h("input", { class: "help-input", name: "q", maxlength: "1500", autocomplete: "off", placeholder: "Ask something…", "aria-label": "Ask the assistant" });
  const send = h("button", { class: "help-send", type: "submit", "aria-label": "Send" }, ico("plane"));
  const askForm = h("form", { class: "help-ask", onsubmit: e => { e.preventDefault(); const v = input.value.trim(); if (!v) return; input.value = ""; ask(v); } }, input, send);

  show(h("div", { class: "section help-hub" },
    h("a", { class: "help-back", href: "/" }, ico("back"), "Back to Home"),
    h("header", { class: "help-top" }, h("h1", {}, "Help & assistant"), h("p", { class: "muted" }, "Ask a question or pick a topic. Everything here is rule-based and runs on this site only.")),
    h("section", { class: "help-card" },
      h("div", { class: "help-intro" }, mascot("q"), h("div", {}, h("div", { class: "row help-name" }, h("h2", {}, "RoShop Assistant"), h("span", { class: "help-online" }, h("i", { "aria-hidden": "true" }), "Online")), h("p", {}, "Hi! I’m your RoShop Assistant. How can I help you today?"))),
      h("div", { class: "help-grid" }, TOPICS.map(([id, ic, text]) => h("button", { class: "help-topic", type: "button", onclick: () => topic(id) }, ico(ic, "ico topic-ico"), h("span", {}, text)))),
      h("div", { class: "help-human" }, ico("headset", "ico lg"), h("div", { class: "grow" }, h("b", {}, "Need Human Support?"), humanSub), escalate),
      h("div", { class: "help-or", role: "separator" }, h("span", {}, "OR")),
      askForm),
    convo,
    h("p", { class: "muted small help-docs" }, "Find more: ", h("a", { href: "/docs" }, "Documentation"), " · ", h("a", { href: "/terms" }, "Terms of Use"), " · ", h("a", { href: "/privacy" }, "Privacy Policy"))));

  // Whether people are around right now; only changes the one line under "Need Human Support?".
  api("/api/support-live/status").then(s => { humanSub.textContent = s.online ? "Our team is online now. Chat live for more complex issues." : "Our team is away. You can still send a support request."; }).catch(() => {});
  const params = new URLSearchParams(location.search);
  if (params.get("report") || params.get("order") || params.get("track") || params.get("topic")) { convo.hidden = false; runDeepLink(a, params); }
}
