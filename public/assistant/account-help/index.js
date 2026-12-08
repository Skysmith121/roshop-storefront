export default {
  id: "account-help", label: "Account help",
  keywords: ["password", "forgot", "recover", "recovery", "pin", "login", "log in", "locked", "username", "account", "uid", "cooldown"],
  async start(ctx) {
    const v = await ctx.pick("What do you need?", [{ label: "I forgot my password", value: "pw" }, { label: "Where is my recovery PIN?", value: "pin" }, { label: "Login is locked", value: "lock" }, { label: "What is my profile ID?", value: "uid" }]);
    if (v === "pw") { ctx.say("Use Reset password with your username and your 8-digit recovery PIN (formatted XXXX-XXXX). You'll then get a NEW PIN — save it, because it's shown only once."); return ctx.link("Open password reset", "/recover"); }
    if (v === "pin") return ctx.say("Your recovery PIN was shown once when you registered. We only store a secure hash, so nobody — including me and the platform team — can look it up. If you lose both your password and your PIN, this version has no manual reset, so keep the PIN somewhere safe.");
    if (v === "lock") return ctx.say("After several wrong attempts, login pauses for a short time (30 seconds, doubling up to 1 hour). Wait it out and try again. The same applies to recovery. Never share your password or PIN with anyone, including anyone claiming to be staff.");
    if (ctx.me) ctx.say(`Your public profile ID is ${ctx.me.uid}. It's not a login credential.`); else ctx.say("Log in to see your profile ID. It's permanent, starts with RS, and is not a login credential.");
  }
};
