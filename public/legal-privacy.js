// RoShop StoreFront — Privacy Policy (adapted from the RoShop parent Privacy Policy).
// Parent sections keep their order and numbers (1 to 14) so references to the parent policy stay valid.
// Section numbers are positional: section N is anchored as #sN. The Terms of Use link to #s7 (Retention).
export default {
  title: "Privacy Policy",
  dates: ["RoShop Privacy Policy last updated: November 30, 2026", "StoreFront provisions updated: December 10, 2026"],
  intro: "This Privacy Policy explains how RoShop, an independently operated platform (“RoShop”, “we”, “us”), and its marketplace service **RoShop StoreFront** (“StoreFront”) collect, use, share and protect personal information when you use the website, accounts, shops, orders and related services (the “Service”). It should be read together with the [Terms of Use](/terms).",
  outro: "RoShop StoreFront is independently operated and is not affiliated with, sponsored by or endorsed by Roblox Corporation or Discord Inc.",
  sections: [
    { title: "Who Is Responsible", blocks: [
      ["p", "RoShop decides how personal information is processed to provide StoreFront accounts and orders, to run the marketplace, to keep the Service secure and to operate it. Each shop on StoreFront is an independent seller. A Shop Owner decides which products, Robux via Plus offers and In-Game Gifting items and which payment instructions it offers, who its staff are, and what it does with the order information that StoreFront shows it for your orders with that shop. The shop is responsible for how it uses and keeps what it sees, and the [Terms of Use](/terms#s6) restrict that use to handling your order."],
      ["p", "The parent RoShop product for Discord servers has its own data flows, such as Discord login and order tickets stored in a server. They are described in the parent RoShop documentation, and this Policy covers StoreFront as it is operated on this website."]
    ]},
    { title: "Information We Collect", blocks: [
      ["p", "**Account information.** When you register we store your username, a salted hash of your password, a salted hash of your recovery PIN, a public profile ID (it starts with RS), your account role (customer, Shop Owner or Platform Owner), its status and timestamps. Passwords and PINs are hashed with PBKDF2-HMAC-SHA-256; an older account that still holds an Argon2id hash has it replaced with a PBKDF2 hash the next time you log in successfully. We do not ask for or store your email address, phone number, real name, Roblox password or Roblox authentication cookie. Your username is the display name of your public profile, which shows it with your profile ID and can be found with the profile search; do not use a username that contains personal information."],
      ["p", "**Roblox username (optional and private).** If you choose to add one under Your account, we store the name, the numeric Roblox user ID that Roblox returned for it (when the check succeeded), whether Roblox confirmed the name, and when you last changed it. It is never part of your public profile or of any marketplace, shop or platform listing, and only you can read it back. Saving a name checks that it exists on Roblox; it does not prove that the account is yours, and we never ask for your Roblox password, cookie or verification codes. You can change or remove it at any time under Your account, and removing it also clears the stored Roblox ID."],
      ["p", "**Login session data.** A random session token (stored only as a hash), your account ID, an expiry time (four hours after login) and the time the session was last seen. We keep up to ten recent sessions per account."],
      ["p", "**Shop applications and shop configuration.** For people who apply to sell or run a shop: the shop name, offering (Robux via Plus or In-Game Gifting), description, products overview, contact details you choose to give, reviewer notes and the application’s tracking reference; and, once approved, the shop’s profile, logo and colours, products, prices and stock, discounts, loyalty settings and tiers, promo codes, payment instructions, the optional payment QR image, the Robux via Plus tiers (amount, price, note and stock), the In-Game Gifting settings (rate, pricing mode, note) and items, the Roblox games it offers (place ID, universe ID, title and icon link, which Roblox supplies or the owner types), and Premium logo and banner images. Shop staff records hold the invited account, the shop, the permissions granted and the invitation status."],
      ["p", "**Order information.** When you place an order we store its reference (SF-…), the shop, the items with their names, prices and quantities as they were at the time, the subtotal, discounts, promo code use, loyalty tier at the time and total, the order status and payment status, and timestamps. Checkout also stores one-time keys that stop an order from being placed twice. Your cart is kept only in your browser until you place the order."],
      ["p", "**Service orders (Robux via Plus and In-Game Gifting).** For these orders we also freeze on the order: the recipient (the Roblox username to deliver to, which is either the one saved on your account or a username you type, for example for a friend; plus the Roblox user ID, display name, avatar image link and profile link that Roblox returned, and whether the name was checked with Roblox or could not be checked); what was chosen (the Robux amount, or the gifting items and quantities); for gifting, the game (place ID, universe ID, title, icon link and whether Roblox confirmed those details); the estimated price and, where the shop confirms prices itself, the final price, when it was confirmed and which shop account confirmed it. If you type someone else’s username, that username is stored with your order, so only use a name its owner is happy for the shop to see."],
      ["p", "**Payment proofs (private).** If you submit payment proof for a shop order, we store the file (JPEG, PNG, WebP or PDF, up to 3 MB, up to 3 per order), its type, size, the account that uploaded it, the order it belongs to and timestamps. The file is kept in private file storage under an unguessable name and is delivered only through an authorized request, with caching switched off. A proof can show whatever your payment receipt shows, such as a payment account name or number and a payment provider’s transaction or reference number, so avoid including anything that the shop does not need to check the payment (the amount, the date, the reference and the payee)."],
      ["p", "**Delivery proofs (private).** For service orders, the shop’s owner or staff may attach up to three delivery proofs (JPEG, PNG, WebP or PDF, up to 3 MB each) while the order is being processed. They are stored in the same private storage, under unguessable names, with the account that uploaded them and timestamps."],
      ["p", "**Premium purchase information.** If a Shop Owner buys RoShop Premium through secure checkout, we store a checkout session (your account, the shop, the plan, the price and an expiry 30 minutes after it starts) and, once you submit it, an activation request with its reference (PA-…): the payment method you chose, the transaction reference number you typed, your payment proof file (JPEG, PNG, WebP or PDF, up to 3 MB, kept in private storage), its type and size, the request’s status, the reviewer’s decision and any rejection reason, an event history, and the approval time and the start and end of the Premium period. Older purchases (PREM- requests) hold the optional payment method, transaction reference and note that were entered then, and the details of the activation key issued for them (the key itself is stored only as a hash). Giveaway keys that the platform issues and you redeem are recorded with their recipient (if one was named), the account and shop that redeemed them, and timestamps."],
      ["p", "**Loyalty and notifications.** For shops that use loyalty tiers, we record the completed orders and spending that count toward your tier in that shop. Your notifications inbox holds messages for you, such as a staff invitation, a final price a shop confirmed on a service order, or an activation notice for an older Premium purchase."],
      ["p", "**Reports, disputes and support requests.** Your reports about a shop or product, your order disputes, questions and appeals, with the account that sent them, the target and any linked order or shop, category, the description or message you write, the status, and the platform’s notes and responses. Please do not include passwords or card numbers in them."],
      ["p", "**Audit and operational data.** Records of important actions, such as an order being placed or its status changing, a payment proof being submitted, a final price being confirmed, a Premium request being reviewed, the Platform Owner opening a Premium payment proof, or a moderation decision, with the account that acted, the target, the result, a short technical note and the time. The audit entry for saving a Roblox username records only that a change happened and whether Roblox confirmed it, never the name. Rate-limit counters are stored with a key that includes your IP address (for sign-up, login and password reset) or your account ID (for actions such as placing orders, uploading files or sending reports), and login and password-reset cooldowns are stored with the username that was tried; both are cleared after about 24 hours. Diagnostic logs record technical details such as request method, path, status and timing, and error details."],
      ["p", "**Technical data.** Cloudflare processes IP addresses and request metadata when you reach the Service. We use your IP address for rate limiting and abuse prevention, as described above. While a page is open, your browser also asks the Service about once every five seconds whether a platform announcement is live; that request contains no personal information beyond what any request to the Service carries."],
      ["p", "**What we do not collect.** Roblox passwords or authentication cookies, card or bank details (shop payments go directly to the shop, and Premium is paid through the payment instructions shown inside the secure checkout, so we receive only what you enter and upload there), your email address, your precise location, or advertising or analytics data. The Service has no advertising and no analytics or tracking tools."]
    ]},
    { title: "Cookies and Local Storage", blocks: [
      ["p", "The Service uses only what is needed to operate it, and what you control:"],
      ["table", ["Name", "Where", "What it does", "How long"], [
        ["sf_session", "Cookie", "Keeps you logged in. HttpOnly, Secure and SameSite=Strict, so scripts on the page cannot read it and it is not sent from other sites.", "Up to four hours, or until you log out."],
        ["sf_pay_ui", "Cookie", "Remembers which order’s payment QR you last opened and whether it was open or zoomed, so the view comes back after a page reload. Holds only an order ID and a one-letter view state, never an image. SameSite=Strict, and Secure on HTTPS.", "Until the browser closes, or until you place a new order, submit proof, or the order stops waiting for payment."],
        ["sf_prem_ui", "Cookie", "Remembers, during a Premium checkout, which checkout session is open, which payment method you picked and whether its QR was zoomed, so the view comes back after a page reload. Holds only a session ID, a method ID and a zoom flag, never an image. SameSite=Strict, and Secure on HTTPS.", "Until the browser closes, or until you submit, cancel or start a new checkout, or the session closes."],
        ["sf_cart_v2", "Session storage", "Your cart (shop, product IDs and quantities).", "Until you close the tab or place the order."],
        ["rs_theme, rs_text_size", "Local storage", "Your theme and text-size choices from the “Aa” button. They are never sent to the server.", "Until you reset them or clear your browser data."],
        ["rs_owner_side, rs_owner_groups and similar rs_…_side / rs_…_groups", "Local storage", "Whether the dashboard sidebar is collapsed and which groups are open, for Shop Owners, Shop Staff and the Platform Owner.", "Until you clear your browser data."],
        ["roshop-public (store “marketplace”)", "IndexedDB", "A cached copy of the public marketplace front page (the first page of open-shop cards and public shop and order totals) so it appears quickly. It is used only for public marketplace discovery and is replaced only when the public data changes. It never holds orders, checkout sessions, payment proofs, account information or any private data.", "Until you clear your browser data."]
      ]],
      ["p", "These are strictly necessary or purely a convenience you control. There are no advertising, analytics or third-party tracking cookies. If your browser blocks storage, StoreFront still works, but your cart, display choices, checkout view and cached marketplace view will not persist. You can delete all of it under your browser’s site-data settings."]
    ]},
    { title: "How We Use Information", blocks: [
      ["p", "We use information to:"],
      ["ul", [
        "authenticate you and keep your account secure;",
        "run the marketplace and the order workflow: show shops and products, calculate and verify totals, reserve stock, create orders, show payment instructions, record proof and track each status;",
        "check a Roblox username or game with Roblox’s public lookup, and keep the recipient and game with the order so the shop knows what to deliver;",
        "let shops review your proof and handle your order, and let you follow it;",
        "review shop applications, Premium requests and their payment proof, reports, disputes and appeals, and apply badges, Premium and moderation decisions;",
        "calculate loyalty tiers, discounts and promo code limits;",
        "secure the Service, prevent fraud, duplicate use and abuse, enforce rate limits and the Terms;",
        "diagnose faults and maintain reliability;",
        "meet legal obligations."
      ]],
      ["p", "We do not sell personal information, do not share it for advertising, and do not build advertising profiles."]
    ]},
    { title: "Legal Bases", blocks: [
      ["p", "Where data protection law requires a legal basis, we rely on: performance of the agreement with you, so that we can provide the features you request; our legitimate interests in operating, securing and improving a reliable service and preventing fraud and abuse; your consent where we ask for it, which you can withdraw; and legal obligations."]
    ]},
    { title: "How Information Is Shared", blocks: [
      ["ul", [
        "**Shop Owners and shop staff.** The Shop Owner of the shop where you place an order, and staff whom the owner has allowed to view orders, can see your username, the order details, its status, for service orders the recipient details, the chosen items and the pricing, and your payment proof for that order. Staff allowed to view customers can also see the shop’s customer list and loyalty progress. Staff only get the permissions the owner grants, and only for that shop.",
        "**Payment proofs for shop orders** can be opened in the app by the customer who submitted them, the Shop Owner of that shop, the shop staff with permission to view orders, and the Platform Owner team (for example to look into a dispute or a report). Proofs are never reachable through a public link.",
        "**Recipient and delivery details of service orders** (the recipient’s Roblox details, the frozen game and selection, and delivery proofs) can be opened only by the buyer, the Shop Owner and shop staff with permission to view orders. The platform panel is not given access to them.",
        "**Premium requests.** The Platform Owner team reviewing a Premium request sees the shop, the plan, the amount, the payment method, the transaction reference you entered and the payment proof you uploaded, because that is what is needed to verify the payment. Opening a Premium proof is recorded in the audit log. Shop Owners and shop staff cannot open it, and you can open your own.",
        "**The platform team.** The Platform Owner team sees applications, reports, disputes, support requests, order records (reference, shop, buyer username, status and total) and audit records as needed to run the marketplace, review requests and enforce the Terms.",
        "**Public information.** Your public profile (username or shop name, profile ID, badges and description), which can be found with the profile search, and a shop’s public information (including its completed-order count and its Verified, Official Partner and Premium badges) are visible to anyone.",
        "**Service providers.** Cloudflare provides hosting, compute, database storage, private file storage and logging. Your browser may also load an open-source price-estimate library from the jsDelivr network at checkout, which means jsDelivr can see your IP address and browser details when it does; if it cannot load, StoreFront calculates the estimate itself.",
        "**Roblox.** When you save a Roblox username, when you check out a service order with a recipient, or when a Shop Owner adds a game, StoreFront’s server asks Roblox’s public web interfaces (for users, avatar images and game details) about that username or game ID. Roblox receives the name or ID and the Service’s server address, not your browser’s address or any account details of yours. Roblox handles those requests under its own policies.",
        "**Legal and safety.** We may disclose information where required by law or to protect the rights, safety and security of users, the Service or others.",
        "**Business changes.** Information may transfer as part of a reorganization or transfer of the Service, subject to this Policy."
      ]],
      ["p", "RoShop does not publish your orders, payment proofs or private information publicly."]
    ]},
    { title: "Retention", blocks: [
      ["p", "We keep personal information only as long as necessary for the purposes in this Policy:"],
      ["ul", [
        "**Payment proofs for shop orders:** kept while the order is open, and deleted as soon as the order is completed, cancelled or rejected. A refund can only follow a completed order, so a refunded order no longer has a proof either. Opening a dispute does not pause this deletion, so keep your own receipt. Deletion runs automatically right after the status change and is retried by routine maintenance (every five minutes) until the storage confirms it.",
        "**Delivery proofs:** deleted together with the payment proofs when the order closes.",
        "**Recipient details, chosen items and prices of service orders:** kept with the order record, as described next.",
        "**Order records:** kept as the record of the order for you and the shop, for dispute handling, for loyalty and completed-order counts, and for fraud prevention, until the account or shop is removed or we no longer need them for those purposes.",
        "**Your saved Roblox username:** until you change or remove it under Your account.",
        "**Login sessions:** until you log out or four hours after login, whichever comes first. Resetting your password or the suspension of your account ends all of your sessions. Expired sessions are removed by routine maintenance that runs every five minutes.",
        "**Cart:** only in your browser tab, and cleared when you close it or place the order.",
        "**Rate-limit counters and login cooldowns:** cleared after about 24 hours.",
        "**Shop applications, shop configuration, QR codes, Robux via Plus tiers, gifting items, games and Premium logos and banners:** until the owner changes or removes them, the shop is closed, or they are no longer needed to operate the Service. Replaced or removed images are deleted from storage by routine cleanup, and a game’s gifting items are removed when the game is removed.",
        "**Premium checkout sessions:** a session closes after 30 minutes. One that was never submitted is removed the next time the same account starts a checkout once it has been expired or cancelled for more than seven days. A submitted session stays with its request.",
        "**Premium requests, their payment proof and event history, and keys:** kept as the record of the purchase; the Service does not delete a Premium payment proof automatically. An approved key from an older purchase that is not activated within 48 hours expires, and a giveaway key expires after the period the platform set when it issued it.",
        "**Notifications:** kept in your inbox until they are no longer needed to operate the Service.",
        "**Reports, disputes and support requests:** kept while they are needed for the review, any appeal and the safety of the marketplace.",
        "**Audit records and logs:** for the time needed for security, dispute handling and diagnostics, and for the time Cloudflare retains logs under the configuration of the Service.",
        "**Browser storage** (cookies, session and local storage, IndexedDB): as set out in [Section 3](#s3)."
      ]],
      ["p", "We may keep limited information longer where needed to comply with law, resolve disputes or protect the Service."]
    ]},
    { title: "Security", blocks: [
      ["p", "We protect information using encrypted connections, random session tokens stored only as hashes, salted PBKDF2-HMAC-SHA-256 hashes of passwords and recovery PINs, hashed Premium keys, HttpOnly and SameSite=Strict session cookies, same-origin checks on every request that changes data, a strict content security policy, private file storage with unguessable file names and authorized-only access to payment, delivery and Premium proofs (served without caching), upload checks that decide a file’s type from its content, permission checks on the server for every shop, order and staff action, server-side price and total verification, fixed-host, time-limited lookups to Roblox, rate limiting and progressive login cooldowns, and secrets held outside source code. No method of transmission or storage is completely secure. Where law requires, we will notify affected people and authorities of a breach."]
    ]},
    { title: "Your Rights and Choices", blocks: [
      ["p", "Depending on where you live, you may have the right to access, correct, delete, restrict or object to the processing of your personal information, to receive a copy of it, to withdraw consent, and to complain to a data protection authority. We do not sell or share personal information for cross-context advertising, and we do not discriminate against anyone for exercising their rights. You can act directly:"],
      ["ul", [
        "log out to end your session;",
        "change or remove your saved Roblox username under Your account;",
        "cancel an order that is still waiting for payment, or ask the shop about an order that is further along;",
        "withdraw a shop application that is still open;",
        "cancel a Premium checkout that you have not submitted;",
        "clear cookies, session storage, local storage and IndexedDB in your browser;",
        "for what a shop does with order information it can see, ask the shop, which controls that use."
      ]],
      ["p", "Other requests, including requests to access, correct or delete your account information, may be sent to [roshop.rbx@gmail.com](mailto:roshop.rbx@gmail.com); please use email rather than posting personal information in a public place. We may need to confirm your identity (for example by asking you to contact us from your account), and we will respond within the time required by applicable law. Some information, such as completed order records, Premium purchase records and records needed to handle a dispute or prevent fraud, may need to be kept or may need to be anonymized instead of deleted."]
    ]},
    { title: "International Transfers", blocks: [
      ["p", "Cloudflare operates globally, StoreFront’s server contacts Roblox for username and game lookups, and the parent RoShop product also uses Discord, Roblox and Render, which operate internationally, so information may be processed in countries other than your own. Where applicable law requires safeguards for such transfers, we rely on the mechanisms our providers make available."]
    ]},
    { title: "Children", blocks: [
      ["p", "The Service is not intended for anyone below the minimum age required to use Roblox in their country, or below the age of digital consent where it applies. We do not knowingly collect personal information from them and will delete it if we learn that we have."]
    ]},
    { title: "Third-Party Services", blocks: [
      ["p", "Cloudflare, jsDelivr and Roblox (for StoreFront), and Discord, Roblox and Render (for the parent RoShop product), handle information under their own policies, which we do not control. Shops also choose their own payment providers, which handle your payment under their own policies, and Premium payments are made through the payment methods the platform lists inside the secure checkout. Please review them."]
    ]},
    { title: "Changes to This Policy", blocks: [
      ["p", "We may update this Policy from time to time. The updated version takes effect when posted, and the “Last updated” dates show the current version."]
    ]},
    { title: "Contact", blocks: [
      ["p", "Privacy questions and requests may be sent to [roshop.rbx@gmail.com](mailto:roshop.rbx@gmail.com). General support is also available in the [RoShop support server](https://discord.gg/6c9XV2AgUy)."]
    ]}
  ]
};
