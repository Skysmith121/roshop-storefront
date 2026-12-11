// Locally hosted, rule-based assistant engine. No AI model, no external service, not a Discord bot.
// It only guides conversations and calls the same Worker APIs the website uses. The Worker decides what each
// signed-in user may see or do; the assistant can never approve, grant, issue keys, suspend, or act as an admin.
import { h } from "../../core.js";

export class Cancelled extends Error {}
const ALLOWED = [/^\/api\/(applications|reports|support|track|support-live\/status|premium\/(info|requests)|orders\/(mine|[^/]+\/(status|items))|shops\/mine|marketplace\/(shops|stats)|auth\/me)/];

export const norm = t => String(t).toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
export function score(text, words) { const t = " " + norm(text) + " "; return words.reduce((a, w) => a + (t.includes(" " + w + " ") || (w.length > 4 && t.includes(w)) ? 1 : 0), 0); }

export function createAssistant(modules, env) {
  const { state, api, go } = env;
  const log = h("div", { class: "chat", role: "log", "aria-live": "polite", tabindex: "0" });
  const chips = h("div", { class: "chips", role: "group", "aria-label": "Quick replies" });
  const input = h("input", { "aria-label": "Type a message", placeholder: "Ask me anything about StoreFront…", maxlength: "1500", autocomplete: "off" });
  const long = h("textarea", { "aria-label": "Type your answer", maxlength: "1500", hidden: true });
  let waiter = null, busy = false, onNavigate = () => {};

  const scroll = () => { log.scrollTop = log.scrollHeight; };
  const bubble = (cls, ...c) => { const b = h("div", { class: "bubble " + cls }, ...c); log.append(b); scroll(); return b; };
  const say = (...parts) => bubble("bot", ...parts);
  const user = t => bubble("me", t);
  const link = (label, href) => say(h("a", { href, onclick: () => onNavigate() }, label));
  const setChips = list => chips.replaceChildren(...list.map(c => h("button", { class: "chip", type: "button", onclick: c.onclick }, c.label)));

  function waitInput(opts) { return new Promise((resolve, reject) => { waiter = { resolve, reject, opts }; (opts.long ? long : input).hidden = false; (opts.long ? input : long).hidden = true; (opts.long ? long : input).focus({ preventScroll: true }); }); }
  async function ask(prompt, opts = {}) {
    say(prompt); if (opts.optional) setChips([{ label: "Skip", onclick: () => submit("skip") }]);
    for (;;) {
      const raw = await waitInput(opts); const v = raw.trim();
      if (opts.optional && (v === "" || norm(v) === "skip")) { setChips([]); return ""; }
      const r = opts.validate ? opts.validate(v) : { v };
      if (r.err) { say(r.err); continue; }
      setChips([]); return r.v;
    }
  }
  async function pick(prompt, options) {
    say(prompt);
    return new Promise((resolve, reject) => { waiter = { resolve: raw => { const o = options.find(x => norm(x.label) === norm(raw)); o ? resolve(o.value) : say("Please choose one of the options."); return !!o; }, reject, choice: true };
      setChips(options.map(o => ({ label: o.label, onclick: () => submit(o.label) }))); });
  }
  const confirm = (prompt, yes = "Yes", no = "No") => pick(prompt, [{ label: yes, value: true }, { label: no, value: false }]);

  function guardedApi(path, opts) {
    if (!ALLOWED.some(r => r.test(path))) throw new Error("The assistant is not allowed to do that.");
    return api(path, opts);
  }
  async function needLogin() {
    if (state.me) return;
    say("You need to be logged in for this. I can only show you your own information after you log in.");
    link("Log in", "/login?next=" + encodeURIComponent(location.pathname + location.search)); link("Create an account", "/register"); throw new Cancelled();
  }
  const ctx = { say, link, ask, pick, confirm, api: guardedApi, needLogin, go, get me() { return state.me; }, Cancelled, norm, score, menu: () => showMenu(), start: (id, arg) => runModule(id, arg) };

  function showMenu() { setChips(modules.filter(m => m.label).map(m => ({ label: m.label, onclick: () => submit(m.label) }))); }
  async function runFlow(fn) {
    busy = true; setChips([]);
    try { await fn(); } catch (e) { if (!(e instanceof Cancelled)) say(e.message || "Something went wrong.", " You can try again or pick another topic."); }
    finally { busy = false; waiter = null; input.hidden = false; long.hidden = true; showMenu(); }
  }
  const runModule = (id, arg) => runFlow(() => modules.find(m => m.id === id).start(ctx, arg));

  function route(text) {
    const n = norm(text);
    if (!n) return;
    if (/^(hi|hello|hey|help|menu|start)$/.test(n)) { say("Hi! I'm the StoreFront assistant. What can I help with?"); return showMenu(); }
    const byLabel = modules.find(m => m.label && norm(m.label) === n); if (byLabel) return runModule(byLabel.id);
    let best = null, top = 0;
    for (const m of modules) { const s = score(text, m.keywords || []); if (s > top) { top = s; best = m; } }
    if (best) return runModule(best.id, text);
    const faq = modules.find(m => m.id === "customer-service");
    return runFlow(() => faq.answer(ctx, text));
  }
  function submit(text) {
    text = String(text).trim(); if (!text) return;
    user(text); input.value = ""; long.value = "";
    if (waiter) {
      const w = waiter;
      if (/^(cancel|stop|menu|quit|exit)$/i.test(text) && !w.choice) { waiter = null; setChips([]); say("Okay, cancelled."); return w.reject(new Cancelled()); }
      if (w.choice) { if (w.resolve(text)) waiter = null; return; }
      waiter = null; return w.resolve(text);
    }
    if (!busy) route(text);
  }
  const form = h("form", { class: "stack", onsubmit: e => { e.preventDefault(); submit(long.hidden ? input.value : long.value); } }, input, long, h("div", { class: "row" }, h("button", { class: "button sm", type: "submit" }, "Send"), h("button", { class: "button sm ghost", type: "button", onclick: () => submit("menu") }, "Menu")));
  const root = h("div", { class: "assistant stack" }, log, chips, form);
  say("Hi! I'm the StoreFront assistant — a built-in helper, not an AI model. I can guide you through applications, orders, payments, Premium, reports and more. I can't approve anything or act as staff; the platform decides that.");
  showMenu();
  return { root, ctx, runModule, submit, setOnNavigate: f => { onNavigate = f; }, focus: () => input.focus() };
}
