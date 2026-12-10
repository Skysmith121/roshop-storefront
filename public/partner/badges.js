import { h } from "../core.js";

/* Precedence is the order of this list: Verified, Official Partner, Premium. */
const TRUST = [
  { key: "verified", text: "Verified", tip: "Verified by RoShop StoreFront", on: s => !!s.verified },
  { key: "partner", text: "Official Partner", tip: "Official Partner of RoShop StoreFront", on: s => !!(s.officialPartner || s.is_official_partner) },
  { key: "premium", text: "Premium", tip: "Premium Subscriber", on: s => !!s.premium }
];
const icon = (key, alt) => h("img", { class: "trust-icon", src: `/partner/${key}.svg`, alt });
export const trustBadge = key => {
  const t = TRUST.find(x => x.key === key);
  return h("span", { class: `badge trust ${key}`, title: t.tip }, icon(key, ""), t.text);
};
/** Icon + label row for headers. Returns null when no badge applies. */
export const trustRow = s => {
  const on = TRUST.filter(t => t.on(s));
  return on.length ? h("div", { class: "trust-row" }, on.map(t => trustBadge(t.key))) : null;
};
/** Shop name with icon-only badges for listing cards. */
export const trustName = (s, link) => {
  const on = TRUST.filter(t => t.on(s));
  return h("h3", { class: "trust-name" }, link,
    on.map(t => h("span", { class: "trust-mark", title: t.text }, icon(t.key, t.text))));
};
