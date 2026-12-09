const money = n => "₱" + (n / 100).toLocaleString("en-PH", { minimumFractionDigits: 2 });
const NAMES = { "1_month": "1 month", "12_months": "12 months", lifetime: "Lifetime" };
export default {
  id: "premium", label: "Premium Shop",
  keywords: ["premium", "upgrade", "subscription", "activation key", "key", "banner", "custom logo", "unlimited tiers"],
  async start(ctx) {
    ctx.say("Premium belongs to one shop at a time. It adds a Premium Subscriber badge, a custom logo and banner (when file storage is enabled) and unlimited loyalty tiers. It does not make a shop Verified. Free shops stay fully usable.");
    const info = await ctx.api("/api/premium/info");
    const offered = Object.entries(info.prices).filter(([, p]) => p);
    if (!info.salesEnabled || !offered.length) return ctx.say("Premium purchases aren't open right now.");
    ctx.say("Available plans:\n" + offered.map(([k, p]) => `• ${NAMES[k]} — ${money(p)}`).join("\n") + "\n\nHow it works: choose a plan on the Premium page. That opens a private checkout (valid 30 minutes) that shows how to pay. You pay, upload your proof and reference number, and the Platform Owner verifies it. Premium starts when your payment is approved. Follow it under Orders > Premium Activation. I can't approve payments or activate Premium myself.");
    return ctx.link("Open the Premium page", "/premium");
  }
};
