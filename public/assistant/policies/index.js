const POLICIES = {
  rules: "Marketplace rules: list only items you're allowed to sell, describe them honestly, and fulfil paid orders. Scams, counterfeit or stolen goods, prohibited items and harassment can lead to removal of listings, suspension or account action by the platform.",
  refunds: "Refunds & disputes: refunds are arranged between buyer and shop. If that fails, the buyer can open a dispute on the order and the platform reviews it. Sellers can appeal moderation decisions through a support request.",
  proofs: "Payment proofs: private and never reachable through a public link. Deleted when the order completes. For cancelled, rejected or refunded orders they're kept up to 30 days, longer only while a dispute is open.",
  privacy: "Privacy: we keep only what's needed for accounts, shops and orders. Your recovery PIN is stored as a hash. The official RoShop profile never reveals who runs the platform.",
  premium: "Premium & Verified: Premium is paid, per shop and lasts for its plan (or lifetime). Verified is granted manually by the platform. Suspending Premium never suspends the shop or removes Verified, and your products and orders stay.",
  assistant: "About this assistant: it is rule-based and runs only on this site. It can't approve applications, grant Premium, create keys, suspend anyone or give staff access. It can only show you your own records."
};
export default {
  id: "policies", label: "Policies",
  keywords: ["policy", "policies", "rules", "terms", "privacy", "allowed", "prohibited", "retention"],
  async start(ctx, arg) {
    let key = Object.keys(POLICIES).find(k => arg && ctx.norm(arg).includes(k));
    if (!key) key = await ctx.pick("Which policy?", [["rules", "Marketplace rules"], ["refunds", "Refunds & disputes"], ["proofs", "Payment proofs"], ["privacy", "Privacy"], ["premium", "Premium & Verified"], ["assistant", "About this assistant"]].map(([v, l]) => ({ label: l, value: v })));
    ctx.say(POLICIES[key]);
  }
};
