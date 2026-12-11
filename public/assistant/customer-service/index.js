import { h } from "../../core.js";
import { score } from "../core/engine.js";

export const FAQ = [
  { q: "How do I buy something?", keys: ["buy", "purchase", "checkout", "how order", "place order", "cart"], a: "Open a shop, add products to your cart and choose Review order. You'll see an instant estimate, then the shop's verified total. After you confirm, follow the shop's payment instructions. The shop confirms your payment, prepares your order and marks it completed." },
  { q: "Who sets the prices and discounts?", keys: ["price", "discount", "total", "coupon", "cheaper"], a: "Each shop sets its own prices and discounts. Your browser shows a quick estimate, but the platform's server recalculates the real total. If it differs from the estimate, you're shown the new amount and must confirm again." },
  { q: "How do I pay?", keys: ["pay", "payment", "gcash", "bank", "paid"], a: "StoreFront does not process payments. Each shop lists its own payment instructions after you place an order. Pay the shop directly, and never share your StoreFront password with anyone." },
  { q: "What do the order statuses mean?", keys: ["status", "awaiting", "processing", "pending"], a: "Awaiting Payment: waiting for you to pay. Payment Review: a proof was submitted and the shop is checking it. Processing: the shop confirmed payment and is preparing your order. Completed: finished. Cancelled or Rejected: closed without completion. Refunded: money returned after completion." },
  { q: "What is Verified and what is Premium?", keys: ["verified", "premium", "badge", "checkmark"], a: "Verified is granted manually by the platform. Premium Subscriber means that shop currently has an active Premium plan (custom branding and more loyalty tiers). Buying Premium does not make a shop Verified." },
  { q: "How do loyalty tiers work?", keys: ["loyalty", "tier", "rewards", "points"], a: "Each shop can run its own tiers, based on completed orders, total spending, or both. Only completed orders count, so cancelled, rejected and refunded orders never raise your tier. Your level is separate in every shop." },
  { q: "How do I become a seller?", keys: ["sell", "seller", "open shop", "apply"], a: "Choose Applications in my menu and I'll guide you. The platform reviews each application; shops only appear publicly after approval." },
  { q: "Can I get a refund?", keys: ["refund", "money back", "return"], a: "Refunds are arranged with the shop you bought from. If you can't resolve it, open a dispute from the Orders menu and the platform will review it." },
  { q: "Is my data safe?", keys: ["privacy", "data", "safe", "secure"], a: "We collect only what's needed to run your account and orders. Payment proofs are private, never publicly linked, and are deleted when the order completes." }
];
export function faqAnswer(text) { let best = null, top = 0; for (const f of FAQ) { const s = score(text, f.keys); if (s > top) { top = s; best = f; } } return best; }

/** The existing support request (ticket) flow; also used by Human Support when the team is away. */
export async function contact(ctx) {
  await ctx.needLogin();
  // Respect "Allow Support Requests While Away" before asking for details (the server enforces it too).
  const st = await ctx.api("/api/support-live/status").catch(() => null);
  if (st && st.requestsAllowed === false) return ctx.say("Support requests are paused while our team is away. " + (st.awayMessage || "Please check back later."));
  const subject = await ctx.ask("What is your question about? (a short title)", { validate: v => v.length >= 3 && v.length <= 100 ? { v } : { err: "Please use 3-100 characters." } });
  const message = await ctx.ask("Tell us the details, including any reference numbers.", { long: true, validate: v => v.length >= 10 && v.length <= 1500 ? { v } : { err: "Please write at least 10 characters." } });
  if (!await ctx.confirm("Send this to the platform support team?", "Send", "Cancel")) return ctx.say("Okay, nothing was sent.");
  const r = await ctx.api("/api/support", { method: "POST", body: { kind: "question", subject, message } });
  ctx.say(`Sent. Your support reference is ${r.reference}. You can track it anytime from the Track menu.`);
}

export default {
  id: "customer-service", label: "Help & FAQs",
  keywords: ["help", "question", "support", "contact", "problem", "human", "staff", "faq"],
  async answer(ctx, text) {
    const f = faqAnswer(text);
    if (f) { ctx.say(h("b", {}, f.q)); ctx.say(f.a); return; }
    ctx.say("I'm not sure I understood. Here are common questions, or you can contact the support team.");
    return this.start(ctx);
  },
  async start(ctx, text) {
    if (text) { const f = faqAnswer(text); if (f) { ctx.say(h("b", {}, f.q)); ctx.say(f.a); return; } if (/contact|support|human|staff/.test(ctx.norm(text))) return contact(ctx); }
    const v = await ctx.pick("What would you like to know?", [...FAQ.slice(0, 6).map((f, i) => ({ label: f.q, value: i })), { label: "Contact support", value: "contact" }]);
    if (v === "contact") return contact(ctx);
    ctx.say(FAQ[v].a);
  }
};
