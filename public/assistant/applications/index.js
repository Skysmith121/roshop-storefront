import { STEPS, validateAnswer, showAnswer } from "./steps.js";

export default {
  id: "applications", label: "Open a shop",
  keywords: ["apply", "application", "open shop", "start shop", "become seller", "sell", "seller", "register shop"],
  async start(ctx) {
    await ctx.needLogin();
    const mine = (await ctx.api("/api/applications/mine")).applications;
    const open = mine.filter(a => ["pending_approval", "under_review", "requires_changes"].includes(a.status));
    const fix = open.find(a => a.status === "requires_changes");
    if (fix) { ctx.say(`Your application "${fix.shop_name}" needs changes: ${fix.review_note}`); ctx.link("Update and resubmit", "/apply/" + fix.tracking_ref); return; }
    if (open.length) ctx.say(`You have ${open.length} open application${open.length > 1 ? "s" : ""}: ${open.map(a => `${a.shop_name} (${a.tracking_ref}, ${a.status.replace(/_/g, " ")})`).join("; ")}.`);
    if (!await ctx.confirm("Would you like to start a new shop application?", "Start", "Not now")) return;
    const ans = {}; const startedAt = Date.now();
    for (const st of STEPS) {
      ans[st.key] = st.type === "choice" ? await ctx.pick(st.ask, st.options.map(c => ({ label: c, value: c })))
        : await ctx.ask(st.ask, { long: st.type === "long", optional: st.optional, validate: v => validateAnswer(st, v) });
    }
    ctx.say("Here's your application:\n" + STEPS.map(s => `${s.name}: ${showAnswer(s, ans[s.key]) || "—"}`).join("\n"));
    if (!await ctx.confirm("Submit this application? Nothing is sent until you confirm.", "Submit", "Cancel")) return ctx.say("Okay, nothing was submitted.");
    // The Worker validates and saves. Only the Platform Owner can approve.
    const r = await ctx.api("/api/applications", { method: "POST", body: { ...ans, website: "", elapsed: Date.now() - startedAt } });
    ctx.say(`Application saved ✔ Tracking reference: ${r.trackingReference}. Status: Pending Approval. The Platform Owner will review it.`);
  }
};
