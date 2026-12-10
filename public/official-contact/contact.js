import { state, api, h, form, say } from "../core.js";

// Same categories the server accepts in src/support.ts (REPORT_CATEGORIES).
const CATS = [["scam_or_fraud", "Scam or fraud"], ["counterfeit_or_stolen", "Counterfeit or stolen goods"], ["prohibited_item", "Prohibited item"], ["misleading_listing", "Misleading listing"], ["harassment", "Harassment"], ["other", "Other"]];

/** "Contact support" and "Report a shop or product" for the official RoShop profile.
 *  Posts straight to the existing /api/support (kind "question") and /api/reports endpoints, so requests land in the
 *  platform's own Support Requests and Reports queues. Nothing here reads or writes anything else. */
export function officialContact() {
  if (state.me?.role === "platform_owner") return null;          // the platform owner never needs to contact themselves
  const box = h("div", { class: "panel stack" }, h("h2", {}, "Need help?"));
  if (!state.me) {
    box.append(h("p", { class: "muted" }, "Log in to contact support or report a shop or product."),
      h("div", { class: "row" }, h("a", { class: "button", href: "/login?next=" + encodeURIComponent(location.pathname) }, "Log in"), h("a", { class: "button ghost", href: "/register" }, "Create account")));
    return box;
  }

  const support = form([
    { name: "subject", label: "Subject", required: true, attrs: { maxlength: "100", minlength: "3" } },
    { name: "message", label: "Message", type: "textarea", required: true, hint: "Include any reference numbers. Don't share passwords or card numbers.", attrs: { maxlength: "1500", minlength: "10", rows: "5" } }
  ], "Send to support", async (d, msg, f) => {
    const r = await api("/api/support", { method: "POST", body: { kind: "question", subject: d.subject, message: d.message } });
    say(msg, `Sent. Your support reference is ${r.reference}. You can track it with that reference.`); f.reset();
  }, { class: "stack" });

  const report = form([
    { name: "targetType", label: "What are you reporting?", type: "select", options: [["shop", "A shop"], ["product", "A product"]] },
    { name: "targetId", label: "Shop ID or product ID", required: true, hint: "A shop ID starts with RS and is shown on its page and profile. A product ID is shown next to “Report this product”.", attrs: { maxlength: "64", minlength: "6", autocomplete: "off", autocapitalize: "none", autocorrect: "off", spellcheck: "false" } },
    { name: "category", label: "What best describes the problem?", type: "select", options: CATS },
    { name: "description", label: "What happened?", type: "textarea", required: true, hint: "At least 10 characters. Don't share passwords or card numbers.", attrs: { maxlength: "1000", minlength: "10", rows: "5" } }
  ], "Submit report", async (d, msg, f) => {
    const r = await api("/api/reports", { method: "POST", body: { targetType: d.targetType, targetId: d.targetId.trim(), category: d.category, description: d.description } });
    say(msg, `Thank you. Report ${r.reference} ${r.duplicate ? "was already open for this target." : "was submitted."} You can track it with that reference.`); f.reset();
  }, { class: "stack" });

  const views = [["support", "Contact support", support], ["report", "Report a shop or product", report]];
  const area = h("div", {});
  const buttons = views.map(([key, text, el]) => {
    const b = h("button", { type: "button", class: "button ghost", "aria-expanded": "false" }, text);
    b.onclick = () => {
      const opening = area.firstChild !== el;
      area.replaceChildren(...(opening ? [el] : []));
      buttons.forEach((x, i) => x.setAttribute("aria-expanded", String(opening && views[i][2] === el)));
      if (opening) el.querySelector("input,select,textarea")?.focus();
    };
    return b;
  });
  box.append(h("div", { class: "row" }, ...buttons), area);
  return box;
}
