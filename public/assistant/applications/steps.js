// Shared by the /apply page and the assistant so both use the exact same questions and rules (one application system).
import { OFFERINGS, OFFERING_CHOICES, offeringLabel } from "../../core.js";
// The two marketplace offerings (also the marketplace filter chips). Must match OFFERINGS in src/shops.ts.
export const CATS = OFFERINGS;
// What an applicant can pick: either offering, or "Both". Must match CATEGORIES in src/shops.ts.
export const CHOICES = OFFERING_CHOICES;
export const STEPS = [
  { key: "shopName", ask: "Hi! I'll help you apply for a shop. First, what would you like to name your shop?", type: "text", min: 2, max: 60, name: "Shop name" },
  { key: "category", ask: "Great. Which offering will your shop sell? Pick Both if you sell Robux via Plus and In-Game Gifting.", type: "choice", options: CHOICES, display: offeringLabel, name: "Category" },
  { key: "description", ask: "Describe your shop in a few sentences. What makes it special? (at least 20 characters)", type: "long", min: 20, max: 1500, name: "Description" },
  { key: "productsOverview", ask: "What exactly will you offer? Say whether it is Robux via Plus, In-Game Gifting or both, and a short overview is enough.", type: "long", min: 5, max: 600, name: "Products" },
  { key: "contactDetails", ask: "How can customers or our reviewers reach you? (optional — type \"skip\" to leave blank)", type: "text", optional: true, max: 200, name: "Contact" }
];
/** How an answer reads in the review summary (the offering "Both" reads as "Robux via Plus & In-Game Gifting"). */
export const showAnswer = (st, v) => (v ? (st.display ? st.display(v) : v) : "");
export function validateAnswer(st, v) {
  v = v.trim(); if (st.optional && (v === "" || v.toLowerCase() === "skip")) return { v: "" };
  if (st.type === "choice") { const m = st.options.find(o => o.toLowerCase() === v.toLowerCase()); return m ? { v: m } : { err: "Please pick Robux via Plus, In-Game Gifting or Both." }; }
  if (v.length < (st.min || 1)) return { err: `That's a bit short — ${st.name.toLowerCase()} needs at least ${st.min} characters.` };
  if (v.length > st.max) return { err: `Please keep it under ${st.max} characters.` };
  if (st.key === "shopName" && /roshop/i.test(v)) return { err: "Shop names can't contain “RoShop” — that name is reserved for the official platform." };
  return { v };
}
