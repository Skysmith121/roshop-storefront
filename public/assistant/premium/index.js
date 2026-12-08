const money = n => "₱" + (n / 100).toLocaleString("en-PH", { minimumFractionDigits: 2 });
const NAMES = { "1_month": "1 month", "12_months": "12 months", lifetime: "Lifetime" };
export default {
  id: "premium", label: "Premium Shop",
  keywords: ["premium", "upgrade", "subscription", "activation key", "key", "banner", "custom logo", "unlimited tiers"],
  async start(ctx) {
    ctx.say("Premium belongs to one shop at a time. It adds a Premium Subscriber badge, a custom logo and banner (when file storage is enabled) and unlimited loyalty tiers. It does not make a shop Verified. Free shops stay fully usable.");
    await ctx.needLogin();
    const info = await ctx.api("/api/premium/info");
    const offered = Object.entries(info.prices).filter(([, p]) => p);
    if (!info.salesEnabled || !offered.length) return ctx.say("Premium purchases aren't open right now.");
    ctx.say("Available plans:\n" + offered.map(([k, p]) => `• ${NAMES[k]} — ${money(p)}`).join("\n") + "\n\nHow it works: you request a plan, pay manually, the Platform Owner verifies the payment and sends you a one-time activation key, and you redeem it in Upgrade Plan.");
    const { shops } = await ctx.api("/api/shops/mine");
    const own = shops.filter(s => s.status === "active");
    if (!own.length) return ctx.say("You need an approved shop to buy Premium.");
    const mine = (await ctx.api("/api/premium/requests")).requests;
    if (mine.length) ctx.say("Your requests:\n" + mine.slice(0, 5).map(r => `${r.reference} · ${r.shop_name} · ${r.status.replace(/_/g, " ")}`).join("\n"));
    if (!await ctx.confirm("Start a Premium request now?", "Start", "Not now")) return ctx.link("Open Upgrade Plan", `/dashboard/${own[0].id}/upgrade`);
    const shopId = own.length === 1 ? own[0].id : await ctx.pick("Which shop?", own.map(s => ({ label: s.name, value: s.id })));
    const duration = await ctx.pick("Which plan?", offered.map(([k, p]) => ({ label: `${NAMES[k]} — ${money(p)}`, value: k })));
    ctx.say(`Payment instructions:\n${info.paymentInstructions || "The platform has not published instructions yet."}`);
    const paymentMethod = await ctx.ask("Which payment method did you use (or will use)?", { validate: v => v.length >= 2 && v.length <= 80 ? { v } : { err: "Please enter 2-80 characters." } });
    const transactionReference = await ctx.ask("Transaction reference (optional).", { optional: true });
    if (!await ctx.confirm("Submit this request?", "Submit", "Cancel")) return;
    const r = await ctx.api("/api/premium/requests", { method: "POST", body: { targetType: "shop", targetId: shopId, duration, paymentMethod, transactionReference } });
    ctx.say(`Request ${r.reference} submitted (Pending Approval). I can't approve it or create keys — the Platform Owner does that after verifying your payment.`);
  }
};
