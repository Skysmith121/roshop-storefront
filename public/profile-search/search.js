import { h, api } from "../core.js";

const NS = "http://www.w3.org/2000/svg";
const glass = document.createElementNS(NS, "svg");
for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "aria-hidden": "true", class: "ps-icon" })) glass.setAttribute(k, v);
const path = document.createElementNS(NS, "path");
path.setAttribute("d", "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5 20 20");
glass.append(path);

const input = h("input", { type: "search", maxlength: "40", autocomplete: "off", placeholder: "Search public profiles", "aria-label": "Search public profiles" });
const status = h("p", { class: "muted small", role: "status" });
const list = h("ul", { class: "ps-list" });
const close = h("button", { type: "button", class: "icon-btn", "aria-label": "Close search" }, "✕");
const dialog = h("dialog", { class: "ps-dialog", "aria-label": "Profile search" }, h("div", { class: "ps-head" }, input, close), status, list);
const open = h("button", { type: "button", class: "icon-btn", "aria-label": "Search profiles", title: "Search profiles", "aria-haspopup": "dialog" }, glass);

let timer = 0, token = 0;
const hint = "Type at least 2 characters.";
async function run(q, mine) {
  try {
    const { results } = await api("/api/profile-search?q=" + encodeURIComponent(q));
    if (mine !== token) return;
    status.textContent = results.length ? "" : "No public profiles found.";
    list.replaceChildren(...results.map(r => h("li", {}, h("a", { href: "/profile/" + encodeURIComponent(r.uid), onclick: () => dialog.close() },
      h("span", { class: "ps-name" }, r.name), r.type === "Official" ? h("span", { class: "badge official" }, "Official") : h("span", { class: "badge" }, r.type)))));
  } catch (e) { if (mine === token) status.textContent = e.message; }
}
input.addEventListener("input", () => {
  clearTimeout(timer);
  const q = input.value.trim(), mine = ++token;
  list.replaceChildren();
  status.textContent = q.length < 2 ? hint : "Searching…";
  if (q.length >= 2) timer = setTimeout(run, 300, q, mine);
});
open.onclick = () => { input.value = ""; token++; clearTimeout(timer); list.replaceChildren(); status.textContent = hint; dialog.showModal(); input.focus(); };
close.onclick = () => dialog.close();
dialog.addEventListener("click", e => { if (e.target === dialog) dialog.close(); });
window.addEventListener("popstate", () => dialog.close());

// Sits directly beside the "Aa" display-settings (theme) button; falls back to the start of the header actions if that slot ever moves.
const slot = document.querySelector("#a11y");
if (slot) slot.before(open); else document.querySelector(".top-actions")?.prepend(open);
document.body.append(dialog);
