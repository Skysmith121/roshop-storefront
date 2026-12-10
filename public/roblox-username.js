import { api, h, form, date, errorPanel, loading, nodesOnly } from "./core.js";

/* Account settings: the customer's PRIVATE Roblox username. Only the signed-in person ever sees it (GET/PUT/DELETE /api/account/roblox).
   It is a name lookup only: no Roblox login, password or cookie is asked for, and saving a name does not prove the account is theirs. */

const NAME_RE = /^[A-Za-z0-9_]{3,45}$/;

export function robloxUsernamePanel() {
  const box = h("section", { class: "stack" });
  const load = () => {
    box.replaceChildren(h("h2", {}, "Account settings"), loading());
    api("/api/account/roblox").then(r => draw(box, r.username, "", load)).catch(e => box.replaceChildren(h("h2", {}, "Account settings"), errorPanel(e, load)));
  };
  load();
  return box;
}

function draw(box, current, note, reload) {
  const f = form([{
    name: "username", label: current ? "Change Roblox username" : "Add your Roblox username", value: current?.username ?? "", required: true,
    hint: "3 to 45 characters: letters, numbers and underscores (several underscores are fine).",
    attrs: { maxlength: "45", autocomplete: "off", autocapitalize: "none", autocorrect: "off", spellcheck: "false", placeholder: "YourRobloxName" }
  }], current ? "Update username" : "Save username", async d => {
    const username = String(d.username ?? "").trim();
    if (!NAME_RE.test(username)) throw new Error("Enter 3 to 45 letters, numbers or underscores.");
    const r = await api("/api/account/roblox", { method: "PUT", body: { username } });
    draw(box, { username: r.username, foundOnRoblox: r.foundOnRoblox, status: r.verification === "confirmed" ? "confirmed" : "pending", profile: r.profile || null, updatedAt: new Date().toISOString().slice(0, 19).replace("T", " ") },
      r.notice || (r.unchanged ? "That username is already saved." : "Saved ✔"), reload);
  }, { class: "rbx-form" });

  const status = current ? (current.status || (current.foundOnRoblox ? "confirmed" : "pending")) : null;
  const statusNote = current && status !== "confirmed"
    ? (current.message || (status === "not_found"
      ? "No Roblox user with this username was found. Check the spelling and save the correct name."
      : "Pending verification: Roblox's lookup is temporarily rate limited or unavailable. Your username is saved and will be re-checked automatically."))
    : "";

  const remove = current && h("button", { class: "button sm danger", type: "button", onclick: async ev => {
    if (!confirm("Remove your saved Roblox username?")) return;
    ev.currentTarget.disabled = true;
    try { await api("/api/account/roblox", { method: "DELETE" }); draw(box, null, "Username removed.", reload); }
    catch (e) { ev.currentTarget.disabled = false; draw(box, current, e.message, reload); }
  } }, "Remove username");

  box.replaceChildren(...nodesOnly([
    h("h2", {}, "Account settings"),
    h("div", { class: "panel rbx-card" },
      h("div", { class: "rbx-head" },
        h("span", { class: "rbx-icon", "aria-hidden": "true" }, "🎮"),
        h("div", {}, h("b", {}, "Roblox username"),
          h("p", { class: "muted small" }, "Only you can see this. It is never shown on your public profile. We never ask for your Roblox password or login, and saving a name does not prove the account is yours.")),
        h("span", { class: "badge" }, "🔒 Private")),
      current && h("div", { class: "rbx-current" },
        current.profile?.avatarUrl && h("img", { class: "rbx-avatar", src: current.profile.avatarUrl, alt: "", width: "40", height: "40", loading: "lazy", referrerpolicy: "no-referrer" }),
        h("span", { class: "rbx-name" }, current.username),
        current.profile && current.profile.displayName !== current.username && h("span", { class: "muted small" }, "Display name: " + current.profile.displayName),
        h("span", { class: "badge " + (status === "confirmed" ? "ok" : "warn") }, status === "confirmed" ? "Found on Roblox" : status === "not_found" ? "Not found on Roblox" : "Pending verification"),
        current.updatedAt && h("span", { class: "muted small" }, "Updated " + date(current.updatedAt))),
      note && h("div", { class: "notice small", role: "status" }, note),
      statusNote && !note && h("div", { class: "notice small", role: "status" }, statusNote),
      f,
      remove && h("div", { class: "rbx-actions" }, remove))
  ]));
}
