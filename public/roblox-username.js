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

/** "Did you mean…" cards: one tap saves that exact account. Built with text nodes only (names come from Roblox). */
function suggestionCards(list, onPick) {
  return h("div", { class: "rbx-suggest-list", role: "list" }, list.map(p => h("button", { class: "rbx-sugg", type: "button", role: "listitem", "aria-label": `Use @${p.username}`, onclick: () => onPick(p.username) },
    p.avatarUrl ? h("img", { class: "rbx-avatar", src: p.avatarUrl, alt: "", width: "40", height: "40", loading: "lazy", referrerpolicy: "no-referrer" }) : h("span", { class: "rbx-avatar rbx-avatar-empty", "aria-hidden": "true" }, "🎮"),
    h("span", { class: "rbx-sugg-text" }, h("b", {}, "@" + p.username), p.displayName && p.displayName !== p.username && h("span", { class: "muted small" }, p.displayName)),
    h("span", { class: "rbx-sugg-go", "aria-hidden": "true" }, "Use"))));
}

function draw(box, current, note, reload) {
  const suggest = h("div", { class: "rbx-suggest", "aria-live": "polite" });
  // Shows the close matches (or the right "try again" message) under the form. A hiccup at Roblox is never described as "no such user".
  const showSuggestions = (data, pick) => {
    const list = Array.isArray(data?.suggestions) ? data.suggestions.slice(0, 5) : [];
    if (list.length) return suggest.replaceChildren(h("p", { class: "rbx-suggest-title" }, "Did you mean…"), suggestionCards(list, pick));
    if (data?.suggestionsError) return suggest.replaceChildren(h("div", { class: "notice small", role: "status" }, data.suggestionsError === "rate_limited"
      ? "No exact match, and Roblox is busy right now so we couldn't look for similar names. Wait a minute and try again."
      : "No exact match, and we couldn't reach Roblox for similar names. Please try again in a moment."));
    suggest.replaceChildren(h("div", { class: "notice small", role: "status" }, "No matching Roblox user found. Check the spelling and try again."));
  };
  if (current?.status === "not_found") showSuggestions(current, name => save(name, null).catch(e => suggest.replaceChildren(h("div", { class: "notice small", role: "status" }, e.message))));

  async function save(raw, msg) {
    const username = String(raw ?? "").trim();
    if (!NAME_RE.test(username)) throw new Error("Enter 3 to 45 letters, numbers or underscores.");
    let r;
    try { r = await api("/api/account/roblox", { method: "PUT", body: { username } }); }
    catch (err) {
      if (err.status === 404 && err.data?.code === "not_found") {
        if (msg) { msg.className = "form-msg err"; msg.textContent = err.message; }
        showSuggestions(err.data, name => save(name, msg).catch(e => { if (msg) { msg.className = "form-msg err"; msg.textContent = e.message; } }));
        return;
      }
      throw err;
    }
    draw(box, { username: r.username, foundOnRoblox: r.foundOnRoblox, status: r.verification === "confirmed" ? "confirmed" : "pending", profile: r.profile || null, updatedAt: new Date().toISOString().slice(0, 19).replace("T", " ") },
      r.notice || (r.unchanged ? "That username is already saved." : "Saved ✔"), reload);
  }

  const f = form([{
    name: "username", label: current ? "Change Roblox username" : "Add your Roblox username", value: current?.username ?? "", required: true,
    hint: "3 to 45 characters: letters, numbers and underscores (several underscores are fine).",
    attrs: { maxlength: "45", autocomplete: "off", autocapitalize: "none", autocorrect: "off", spellcheck: "false", placeholder: "YourRobloxName" }
  }], current ? "Update username" : "Save username", async (d, msg) => { suggest.replaceChildren(); await save(d.username, msg); }, { class: "rbx-form" });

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
      suggest,
      remove && h("div", { class: "rbx-actions" }, remove))
  ]));
}
