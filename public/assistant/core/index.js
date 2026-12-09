import { state, api, go, h } from "../../core.js";
import { createAssistant } from "./engine.js";
import customerService from "../customer-service/index.js";
import applications from "../applications/index.js";
import premium from "../premium/index.js";
import tracking from "../tracking/index.js";
import orders from "../orders/index.js";
import payments from "../payments/index.js";
import reports from "../reports/index.js";
import accountHelp from "../account-help/index.js";
import shopOwnerHelp from "../shop-owner-help/index.js";
import policies from "../policies/index.js";

export const modules = [customerService, orders, payments, applications, premium, tracking, reports, accountHelp, shopOwnerHelp, policies];
export function newAssistant() { return createAssistant(modules, { state, api, go }); }

/** Handles /help?report=shop:RS…, ?order=SF-…, ?track=APP-… deep links. */
export function runDeepLink(a, params) {
  if (params.get("report")) return a.runModule("reports", params.get("report"));
  if (params.get("order")) return a.runModule("orders", params.get("order"));
  if (params.get("track")) return a.runModule("tracking", params.get("track"));
  if (params.get("topic")) return a.runModule(params.get("topic"));
}

let widget = null;
export function mountWidget() {
  if (document.querySelector("#assistant-launch")) return;
  const panel = h("section", { id: "assistant-panel", class: "assistant-panel", role: "dialog", "aria-label": "StoreFront assistant", hidden: true });
  const launch = h("button", { id: "assistant-launch", class: "assistant-launch", type: "button", "aria-expanded": "false", "aria-controls": "assistant-panel" }, "💬 Help");
  // One place decides visibility, so the panel, the launcher and aria-expanded can never disagree.
  function setOpen(open, refocus = false) {
    panel.hidden = !open; launch.hidden = open;
    launch.setAttribute("aria-expanded", String(open));
    if (open) widget?.focus(); else if (refocus) launch.focus({ preventScroll: true });
  }
  const closeBtn = h("button", { class: "icon-btn", type: "button", "aria-label": "Close assistant" }, "✕");
  closeBtn.addEventListener("click", e => { e.preventDefault(); e.stopPropagation(); setOpen(false, true); });
  launch.addEventListener("click", () => {
    if (!widget) {
      widget = newAssistant(); widget.setOnNavigate(() => setOpen(false));
      panel.append(h("div", { class: "assistant-head" }, h("b", {}, "StoreFront assistant"), closeBtn), widget.root);
    }
    setOpen(true);
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !panel.hidden) setOpen(false, true); });
  document.body.append(panel, launch);
}
export async function helpPage(show) {
  const a = newAssistant();
  show(h("div", { class: "section stack narrow" }, h("h1", {}, "Help & assistant"), h("p", { class: "muted" }, "Ask a question or pick a topic. Everything here is rule-based and runs on this site only."), h("div", { class: "panel" }, a.root),
    h("p", { class: "muted small help-docs" }, "Read more: ", h("a", { href: "/docs" }, "Documentation"), " · ", h("a", { href: "/terms" }, "Terms of Use"), " · ", h("a", { href: "/privacy" }, "Privacy Policy"))));
  runDeepLink(a, new URLSearchParams(location.search));
}
