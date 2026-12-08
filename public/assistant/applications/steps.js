// Shared by the /apply page and the assistant so both use the exact same questions and rules (one application system).
export const CATS = ["Gaming", "Digital Goods", "Fashion", "Food & Drinks", "Electronics", "Services", "Art & Collectibles", "Home & Living", "Other"];
export const STEPS = [
  { key: "shopName", ask: "Hi! I'll help you apply for a shop. First, what would you like to name your shop?", type: "text", min: 2, max: 60, name: "Shop name" },
  { key: "category", ask: "Great. Which category fits your shop best?", type: "choice", options: CATS, name: "Category" },
  { key: "description", ask: "Describe your shop in a few sentences. What makes it special? (at least 20 characters)", type: "long", min: 20, max: 1500, name: "Description" },
  { key: "productsOverview", ask: "What will you be selling? A short overview is enough.", type: "long", min: 5, max: 600, name: "Products" },
  { key: "contactDetails", ask: "How can customers or our reviewers reach you? (optional — type \"skip\" to leave blank)", type: "text", optional: true, max: 200, name: "Contact" }
];
export function validateAnswer(st, v) {
  v = v.trim(); if (st.optional && (v === "" || v.toLowerCase() === "skip")) return { v: "" };
  if (st.type === "choice") return CATS.includes(v) ? { v } : { err: "Please pick one of the categories." };
  if (v.length < (st.min || 1)) return { err: `That's a bit short — ${st.name.toLowerCase()} needs at least ${st.min} characters.` };
  if (v.length > st.max) return { err: `Please keep it under ${st.max} characters.` };
  if (st.key === "shopName" && /roshop/i.test(v)) return { err: "Shop names can't contain “RoShop” — that name is reserved for the official platform." };
  return { v };
}
