const TOPICS = {
  products: "Products: add a name, price and stock (leave stock empty for unlimited). Hidden products stay in your records but disappear from your shop. Products hidden by moderation show a badge and can only be restored by the platform.",
  orders: "Orders: Awaiting Payment → confirm payment (Processing) → mark Completed. You can reject or cancel before completion; stock is released. A completed order can later be refunded. Completed orders update your customers' loyalty.",
  loyalty: "Loyalty tiers are off by default. Pick completed orders, spending, or both (both = customers must meet both). Free shops can have 4 tiers; Premium has unlimited. Cancelled, rejected and refunded orders never count.",
  discounts: "Discounts: percent or fixed, for the whole order or one product, with an optional minimum purchase and start/end dates (UTC). When several apply, the customer gets the single best one, then any loyalty tier discount on top. The server always recalculates the final total.",
  profile: "Shop Profile: name, description, offering (Robux via Plus, In-Game Gifting or Both), built-in logo and brand color. Premium shops can add a custom logo and banner once the platform enables file storage; if Premium ends, the built-ins return automatically.",
  payments: "Settings: set payment instructions customers see after ordering, and pause orders if needed. If the platform has enabled file storage you can require payment proof; proofs are private and deleted when you complete the order.",
  premium: "Upgrade Plan: request a plan, pay as instructed, and the Platform Owner issues a single-use key that only works for your shop. Premium is per shop and is separate from Verified."
};
export default {
  id: "shop-owner-help", label: "Shop owner guide",
  keywords: ["dashboard", "my shop", "add product", "inventory", "stock", "tiers", "owner guide", "shop owner", "settings"],
  async start(ctx, arg) {
    let key = Object.keys(TOPICS).find(k => arg && ctx.norm(arg).includes(k));
    if (!key) key = await ctx.pick("Which part of the dashboard?", [["products", "Products"], ["orders", "Orders"], ["loyalty", "Loyalty tiers"], ["discounts", "Discounts"], ["profile", "Shop profile"], ["payments", "Payments & settings"], ["premium", "Premium"]].map(([v, l]) => ({ label: l, value: v })));
    ctx.say(TOPICS[key]);
    if (ctx.me) ctx.link("Open my dashboard", "/dashboard");
  }
};
