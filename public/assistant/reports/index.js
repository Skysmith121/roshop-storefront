const CATS = [["scam_or_fraud", "Scam or fraud"], ["counterfeit_or_stolen", "Counterfeit or stolen goods"], ["prohibited_item", "Prohibited item"], ["misleading_listing", "Misleading listing"], ["harassment", "Harassment"], ["other", "Other"]];
export default {
  id: "reports", label: "Report a shop or product",
  keywords: ["report", "scam", "fraud", "suspicious", "fake", "counterfeit", "abuse"],
  async start(ctx, arg) {
    await ctx.needLogin();
    ctx.say("Reports go to the platform team for review. A report does not automatically suspend anything.");
    let targetType, targetId;
    const m = /^(shop|product):(\S+)$/.exec(arg || "");
    if (m) [, targetType, targetId] = m;
    else {
      targetType = await ctx.pick("What are you reporting?", [{ label: "A shop", value: "shop" }, { label: "A product", value: "product" }]);
      targetId = await ctx.ask(targetType === "shop" ? "Enter the shop's ID (starts with RS, shown on its page and profile)." : "Open the product's shop and use “Report this product” next to it. Or paste the product ID here.", { validate: v => v.length >= 6 ? { v } : { err: "That looks too short." } });
    }
    const category = await ctx.pick("What best describes the problem?", CATS.map(([v, l]) => ({ label: l, value: v })));
    const description = await ctx.ask("Describe what happened (at least 10 characters). Don't include passwords or card numbers.", { long: true, validate: v => v.length >= 10 && v.length <= 1000 ? { v } : { err: "Please write 10-1000 characters." } });
    if (!await ctx.confirm("Submit this report?", "Submit", "Cancel")) return ctx.say("Okay, nothing was sent.");
    const r = await ctx.api("/api/reports", { method: "POST", body: { targetType, targetId, category, description } });
    ctx.say(`Thank you. Report ${r.reference} ${r.duplicate ? "was already open for this target." : "was submitted."} You can track it with that reference.`);
  }
};
