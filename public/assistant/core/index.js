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
  const launch = h("button", { id: "assistant-launch", class: "assistant-launch", "aria-expanded": "false", "aria-controls": "assistant-panel", onclick: toggle }, "💬 Help");
  function close() { panel.hidden = true; launch.setAttribute("aria-expanded", "false"); launch.focus(); }
  function toggle() {
    if (!panel.hidden) return close();
    if (!widget) { widget = newAssistant(); widget.setOnNavigate(() => { panel.hidden = true; launch.setAttribute("aria-expanded", "false"); });
      panel.append(h("div", { class: "row between" }, h("b", {}, "StoreFront assistant"), h("button", { class: "icon-btn", "aria-label": "Close assistant", onclick: close }, "✕")), widget.root); }
    panel.hidden = false; launch.setAttribute("aria-expanded", "true"); widget.focus();
  }
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !panel.hidden) close(); });
  document.body.append(panel, launch);
}
export async function helpPage(show) {
  const a = newAssistant();
  show(h("div", { class: "section stack narrow" }, h("h1", {}, "Help & assistant"), h("p", { class: "muted" }, "Ask a question or pick a topic. Everything here is rule-based and runs on this site only."), h("div", { class: "panel" }, a.root)));
  runDeepLink(a, new URLSearchParams(location.search));
}
