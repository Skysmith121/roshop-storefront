export const STATUS_HELP = {
  pending: "Your order was received and is waiting for the shop.",
  awaiting_payment: "Waiting for you to pay using the shop's payment instructions.",
  payment_review: "You submitted proof of payment; the shop is checking it.",
  processing: "The shop confirmed payment and is preparing your order.",
  completed: "The order is finished.",
  cancelled: "The order was cancelled. Reserved stock was released.",
  rejected: "The shop rejected this order.",
  refunded: "The order was refunded."
};
const money = n => "₱" + (n / 100).toLocaleString("en-PH", { minimumFractionDigits: 2 });

export default {
  id: "orders", label: "My orders",
  keywords: ["order", "orders", "delivery", "delivered", "cancel", "dispute", "my purchase", "refund", "item"],
  async start(ctx, arg) {
    await ctx.needLogin();
    const { orders } = await ctx.api("/api/orders/mine");
    if (!orders.length) { ctx.say("You haven't placed any orders yet."); return ctx.link("Browse shops", "/"); }
    const m = /SF-[A-Za-z0-9]{6,12}/i.exec(arg || "");
    let o = m && orders.find(x => x.reference.toUpperCase() === m[0].toUpperCase());
    if (!o) {
      const id = await ctx.pick("Which order do you need help with?", orders.slice(0, 6).map(x => ({ label: `${x.reference} · ${x.shop_name} · ${x.status.replace(/_/g, " ")}`, value: x.id })));
      o = orders.find(x => x.id === id);
    }
    ctx.say(`Order ${o.reference} from ${o.shop_name}\nStatus: ${o.status.replace(/_/g, " ")} — ${STATUS_HELP[o.status] || ""}\nTotal: ${money(o.total_minor)}${o.discount_minor ? ` (includes ${money(o.discount_minor)} savings)` : ""}`);
    const choices = [{ label: "Payment instructions", value: "pay" }, { label: "Open a dispute", value: "dispute" }, { label: "Nothing else", value: "done" }];
    if (["awaiting_payment", "pending", "payment_review"].includes(o.status)) choices.unshift({ label: "Cancel this order", value: "cancel" });
    const v = await ctx.pick("What would you like to do?", choices);
    if (v === "pay") return ctx.start("payments", o.reference);
    if (v === "cancel") {
      if (!await ctx.confirm(`Cancel order ${o.reference}? This can't be undone.`, "Cancel order", "Keep it")) return;
      // The Worker enforces that only the buyer can cancel, and only before payment is confirmed.
      await ctx.api(`/api/orders/${o.id}/status`, { method: "POST", body: { status: "cancelled" } });
      return ctx.say("Your order was cancelled.");
    }
    if (v === "dispute") {
      const message = await ctx.ask("Describe the problem with this order.", { long: true, validate: t => t.length >= 10 ? { v: t } : { err: "Please write at least 10 characters." } });
      const r = await ctx.api("/api/support", { method: "POST", body: { kind: "dispute", subject: `Dispute for ${o.reference}`, message, orderId: o.id } });
      ctx.say(`Dispute opened. Reference ${r.reference}. The platform will review it, and any payment proof for this order is kept until it's resolved.`);
    }
  }
};
