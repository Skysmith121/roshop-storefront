import { qrPanel } from "../../qr.js";

export default {
  id: "payments", label: "Payments",
  keywords: ["payment", "pay", "paid", "proof", "receipt", "gcash", "instructions", "screenshot"],
  async start(ctx, arg) {
    ctx.say("StoreFront does not take payments. You pay the shop directly using its instructions, and the shop confirms it. Some shops may ask for proof of payment when file storage is enabled; proofs are private and are deleted when your order completes.");
    if (!ctx.me) return ctx.link("Log in to see your order's payment instructions", "/login?next=/orders");
    const { orders, proofsEnabled } = await ctx.api("/api/orders/mine");
    const due = orders.filter(o => ["awaiting_payment", "pending", "payment_review"].includes(o.status));
    if (!due.length) return ctx.say("You have no orders waiting for payment.");
    let o = arg && due.find(x => x.reference === arg);
    if (!o) { const id = await ctx.pick("Which order?", due.slice(0, 6).map(x => ({ label: `${x.reference} · ${x.shop_name}`, value: x.id }))); o = due.find(x => x.id === id); }
    ctx.say(`How to pay ${o.shop_name}:\n${o.payment_instructions || "This shop hasn't added instructions yet. Contact the shop using details on its profile."}`);
    if (o.payment_qr) ctx.say(qrPanel({ orderId: o.id, qr: o.payment_qr, shopName: o.shop_name }));
    if (o.proof_required && proofsEnabled) ctx.say("This shop requires payment proof. Upload it on the My orders page (JPEG, PNG, WebP or PDF, up to 3 MB).");
    else ctx.say("Proof upload isn't required for this order. Keep your receipt in case the shop asks for it.");
    ctx.link("Go to my orders", "/orders");
  }
};
