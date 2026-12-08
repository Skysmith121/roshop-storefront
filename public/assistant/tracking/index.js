const KIND = { application: "Shop application", premium_request: "Premium request", order: "Order", report: "Report", support: "Support request" };
export default {
  id: "tracking", label: "Track a request",
  keywords: ["track", "status of", "where is", "reference", "tracking", "check status"],
  async start(ctx, arg) {
    await ctx.needLogin();
    const m = /[A-Za-z]{2,4}-[A-Za-z0-9]{6,12}/.exec(arg || "");
    const ref = m ? m[0] : await ctx.ask("Enter your reference (for example APP-…, PREM-…, SF-…, RPT-… or SUP-…).", { validate: v => /^[A-Za-z]{2,4}-[A-Za-z0-9]{6,12}$/.test(v) ? { v } : { err: "That doesn't look like a reference." } });
    try {
      const t = await ctx.api("/api/track/" + encodeURIComponent(ref));
      ctx.say(`${KIND[t.kind] || "Request"}: ${t.title}\nStatus: ${String(t.status).replace(/_/g, " ")}${t.note ? "\nNote: " + t.note : ""}\nLast update: ${t.updated_at} UTC`);
    } catch { ctx.say("I couldn't find that reference under your account. Check for typos. I can only show your own records."); }
  }
};
