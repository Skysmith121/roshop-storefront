// RoShop StoreFront — Documentation, Terms of Use and Privacy Policy views.
// Content lives in legal-docs.js, legal-terms.js and legal-privacy.js (loaded only when one of these pages is opened).
// Text is turned into DOM nodes with createElement/createTextNode only (never innerHTML), so the site's strict CSP is untouched.
import { h, go } from "./core.js";

const LOADERS = {
  docs: () => import("./legal-docs.js"),
  terms: () => import("./legal-terms.js"),
  privacy: () => import("./legal-privacy.js")
};
export const LEGAL_LINKS = [["docs", "/docs", "Documentation"], ["terms", "/terms", "Terms of Use"], ["privacy", "/privacy", "Privacy Policy"]];

/* ---------- tiny inline markup: **bold**, `code`, [text](href) ---------- */
const INLINE = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
function scrollToId(id, smooth = true) {
  const el = document.getElementById(id); if (!el) return false;
  el.scrollIntoView({ behavior: smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto", block: "start" });
  el.focus({ preventScroll: true });
  return true;
}
function link(text, href) {
  // Same-site links (/terms, /privacy#s7, #s4) route inside the app and keep their #section; everything else is a normal link.
  if (href.startsWith("#")) return h("a", { href, onclick: e => { e.preventDefault(); if (scrollToId(href.slice(1))) history.replaceState(null, "", location.pathname + href); } }, text);
  if (href.startsWith("/")) return h("a", { href, onclick: e => { e.preventDefault(); go(href); } }, text);
  if (href.startsWith("mailto:")) return h("a", { href }, text);
  return h("a", { href, target: "_blank", rel: "noopener noreferrer" }, text);
}
export const inline = text => String(text).split(INLINE).filter(Boolean).map(part => {
  if (part.startsWith("**")) return h("strong", {}, part.slice(2, -2));
  if (part.startsWith("`")) return h("code", {}, part.slice(1, -1));
  const m = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(part);
  return m ? link(m[1], m[2]) : part;
});

/* ---------- blocks: ["p", text] ["ul", [..]] ["ol", [..]] ["h3", text] ["note", text] ["dl", [[term, text]]] ["table", [headers], [[cells]]] ---------- */
function block(b) {
  const [kind, a, c] = b;
  if (kind === "p") return h("p", {}, inline(a));
  if (kind === "h3") return h("h3", { class: "legal-h3" }, inline(a));
  if (kind === "note") return h("p", { class: "legal-note", role: "note" }, inline(a));
  if (kind === "ul") return h("ul", {}, a.map(t => h("li", {}, inline(t))));
  if (kind === "ol") return h("ol", {}, a.map(t => h("li", {}, inline(t))));
  if (kind === "dl") return h("dl", { class: "legal-dl" }, a.flatMap(([t, d]) => [h("dt", {}, inline(t)), h("dd", {}, inline(d))]));
  if (kind === "table") return h("div", { class: "table-wrap legal-table" }, h("table", {}, h("thead", {}, h("tr", {}, a.map(t => h("th", { scope: "col" }, t)))), h("tbody", {}, c.map(r => h("tr", {}, r.map((t, i) => h(i ? "td" : "th", i ? { "data-label": a[i] } : { scope: "row" }, inline(t))))))));
  throw new Error("Unknown legal block: " + kind);
}

function pageNav(current) {
  return h("nav", { class: "legal-tabs", "aria-label": "RoShop StoreFront information" },
    LEGAL_LINKS.map(([key, href, text]) => h("a", { href, "aria-current": key === current ? "page" : null }, text)));
}

/** Renders one of the three pages. `show` is the router's #app painter. */
export async function legalPage(show, kind) {
  const loader = LOADERS[kind];
  if (!loader) throw new Error("Unknown page.");
  const { default: doc } = await loader();
  document.title = `${doc.title} — RoShop StoreFront`;
  // Sections are numbered by position: section N has the id "sN", which the cross-references in the text rely on.
  const sections = doc.sections.map((s, i) => ({ ...s, n: i + 1, id: "s" + (i + 1) }));
  const toc = h("nav", { class: "panel legal-toc", "aria-label": "Contents" }, h("b", {}, "Contents"),
    h("ol", {}, sections.map(s => h("li", {}, link(s.title, "#" + s.id)))));
  const body = sections.map(s => h("section", { class: "legal-sec", "aria-labelledby": s.id }, h("h2", { id: s.id, tabindex: "-1" }, `${s.n}. ${s.title}`), s.blocks.map(block)));
  show(h("article", { class: "section legal" },
    pageNav(kind),
    h("h1", {}, doc.title),
    h("p", { class: "muted small legal-dates" }, doc.dates.map((d, i) => [i ? " · " : "", d])),
    h("p", { class: "lead legal-lead" }, inline(doc.intro)),
    toc, body,
    h("p", { class: "legal-end muted small" }, inline(doc.outro || "")),
    pageNav(kind)));
  // A shared link such as /terms#s5 lands on its section once the page is drawn.
  if (location.hash.length > 1) scrollToId(decodeURIComponent(location.hash.slice(1)), false);
}
