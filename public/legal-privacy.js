// RoShop StoreFront — Privacy Policy (adapted from the RoShop parent Privacy Policy).
// Parent sections keep their order and numbers (1 to 14) so references to the parent policy stay valid.
// Section numbers are positional: section N is anchored as #sN. The Terms of Use link to #s7 (Retention).
export default {
  title: "Privacy Policy",
  dates: ["RoShop Privacy Policy last updated: November 30, 2026", "StoreFront provisions added: December 9, 2026"],
  intro: "This Privacy Policy explains how RoShop, an independently operated platform (“RoShop”, “we”, “us”), and its marketplace service **RoShop StoreFront** (“StoreFront”) collect, use, share and protect personal information when you use the website, accounts, shops, orders and related services (the “Service”). It should be read together with the [Terms of Use](/terms).",
  outro: "RoShop StoreFront is independently operated and is not affiliated with, sponsored by or endorsed by Roblox Corporation or Discord Inc.",
  sections: [
    { title: "Who Is Responsible", blocks: [
      ["p", "RoShop decides how personal information is processed to provide StoreFront accounts and orders, to run the marketplace, to keep the Service secure and to operate it. Each shop on StoreFront is an independent seller. A Shop Owner decides which products and payment instructions it offers, who its staff are, and what it does with the order information that StoreFront shows it for your orders with that shop. The shop is responsible for how it uses and keeps what it sees, and the [Terms of Use](/terms#s6) restrict that use to handling your order."],
      ["p", "The parent RoShop product for Discord servers has its own data flows, such as Discord login and order tickets stored in a server. They are described in the parent RoShop documentation, and this Policy covers StoreFront as it is operated on this website."]
    ]},
    { title: "Information We Collect", blocks: [
      ["p", "**Account information.** When you register we store your username, a hash of your password, a hash of your recovery PIN, a public profile ID (it starts with RS), your account role (customer, Shop Owner or Platform Owner), its status and timestamps. We do not ask for or store your email address, phone number, real name, Roblox password or Roblox authentication cookie. Your username and profile ID appear on your public profile; do not use a username that contains personal information."],
      ["p", "**Login session data.** A random session token (stored only as a hash), your account ID, an expiry time (four hours after login) and the time the session was last seen. We keep up to ten recent sessions per account."],
      ["p", "**Shop applications and shop configuration.** For people who apply to sell or run a shop: the shop name, offering (Robux via Plus or In-Game Gifting), description, products overview, contact details you choose to give, reviewer notes and the application’s tracking reference; and, once approved, the shop’s profile, logo and colours, products, prices and stock, discounts, loyalty settings and tiers, promo codes, payment instructions, the optional payment QR image, and Premium logo and banner images. Shop staff records hold the invited account, the shop, the permissions granted and the invitation status."],
      ["p", "**Order information.** When you place an order we store its reference (SF-…), the shop, the items with their names, prices and quantities as they were at the time, the subtotal, discounts, promo code use, loyalty tier at the time and total, the order status and payment status, and timestamps. Checkout also stores one-time keys that stop an order from being placed twice. Your cart is kept only in your browser until you place the order."],
      ["p", "**Payment proofs (private).** If you submit payment proof, we store the file (JPEG, PNG, WebP or PDF, up to 3 MB, up to 3 per order), its type, size, the account that uploaded it, the order it belongs to and timestamps. The file is kept in private file storage under an unguessable name and is delivered only through an authorized request, with caching switched off. A proof can show whatever your payment receipt shows, such as a payment account name or number and a payment provider’s transaction or reference number, so avoid including anything that the shop does not need to check the payment (the amount, the date, the reference and the payee)."],
      ["p", "**Premium purchase information.** If a Shop Owner requests RoShop Premium, we store the shop, the plan, the amount, the payment method used, the optional transaction reference and note you enter, the request’s reference (PREM-…) and status, the reviewer’s decision and note, and the details of the activation key issued for it (the key itself is stored only as a hash). Giveaway keys that you redeem are recorded against your shop. Premium requests have no file upload."],
      ["p", "**Loyalty and notifications.** For shops that use loyalty tiers, we record the completed orders and spending that count toward your tier in that shop. Your notifications inbox holds messages for you, such as an approved Premium purchase or a staff invitation."],
      ["p", "**Reports, disputes and support requests.** Your reports about a shop or product, your order disputes, questions and appeals, with the account that sent them, the target, category, the description or message you write, the status, and the platform’s notes and responses."],
      ["p", "**Audit and operational data.** Records of important actions, such as an order being placed or its status changing, a payment proof being submitted, a Premium request being reviewed, or a moderation decision, with the account that acted, the target, the result, a short technical note and the time. Rate-limit counters are stored with a key that includes your IP address, and login and password-reset cooldowns are stored with the username that was tried; both are cleared after about 24 hours. Diagnostic logs record technical details such as request method, path, status and timing, and error details."],
      ["p", "**Technical data.** Cloudflare processes IP addresses and request metadata when you reach the Service. We use your IP address for rate limiting and abuse prevention, as described above."],
      ["p", "**What we do not collect.** Roblox passwords or authentication cookies, card or bank details (shop payments go directly to the shop, and Premium is paid through the payment instructions shown on the upgrade page, so we receive only what you enter in the request), your email address, your precise location, or advertising or analytics data. The Service has no advertising and no analytics or tracking tools."]
    ]},
    { title: "Cookies and Local Storage", blocks: [
      ["p", "The Service uses only what is needed to operate it, and what you control:"],
      ["table", ["Name", "Where", "What it does", "How long"], [
        ["sf_session", "Cookie", "Keeps you logged in. HttpOnly, Secure and SameSite=Strict, so scripts on the page cannot read it and it is not sent from other sites.", "Up to four hours, or until you log out."],
        ["sf_pay_ui", "Cookie", "Remembers which order’s payment QR you last opened and whether it was open or zoomed, so the view comes back after a page reload. Holds only an order ID and a one-letter view state, never an image. SameSite=Strict, and Secure on HTTPS.", "Until the browser closes, or until you place a new order, submit proof, or the order stops waiting for payment."],
        ["sf_cart_v2", "Session storage", "Your cart (shop, product IDs and quantities).", "Until you close the tab or place the order."],
        ["rs_theme, rs_text_size", "Local storage", "Your theme and text-size choices from the “Aa” button. They are never sent to the server.", "Until you reset them or clear your browser data."],
        ["rs_owner_side, rs_owner_groups and similar rs_…_side / rs_…_groups", "Local storage", "Whether the dashboard sidebar is collapsed and which groups are open, for Shop Owners, Shop Staff and the Platform Owner.", "Until you clear your browser data."],
        ["roshop-public (store “marketplace”)", "IndexedDB", "A cached copy of the public marketplace front page (the first page of open-shop cards and public shop and order totals) so it appears quickly. It is used only for public marketplace discovery and is replaced only when the public data changes. It never holds orders, checkout sessions, payment proofs, account information or any private data.", "Until you clear your browser data."]
      ]],
      ["p", "These are strictly necessary or purely a convenience you control. There are no advertising, analytics or third-party tracking cookies. If your browser blocks storage, StoreFront still works, but your cart, display choices and cached marketplace view will not persist. You can delete all of it under your browser’s site-data settings."]
    ]},
    { title: "How We Use Information", blocks: [
      ["p", "We use information to:"],
      ["ul", [
        "authenticate you and keep your account secure;",
        "run the marketplace and the order workflow: show shops and products, calculate and verify totals, reserve stock, create orders, show payment instructions, record proof and track each status;",
        "let shops review your proof and handle your order, and let you follow it;",
        "review shop applications, Premium requests, reports, disputes and appeals, and apply badges, Premium and moderation decisions;",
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
        "**Shop Owners and shop staff.** The Shop Owner of the shop where you place an order, and staff whom the owner has allowed to view orders, can see your username, the order details, its status and your payment proof for that order. Staff allowed to view customers can also see the shop’s customer list and loyalty progress. Staff only get the permissions the owner grants, and only for that shop.",
        "**Payment proofs for shop orders** can be opened in the app only by the customer who submitted them, the Shop Owner of that shop and the shop staff with permission to view orders. StoreFront’s platform panel is not given access to open a shop order’s proof, and proofs are never reachable through a public link.",
        "**Premium requests.** The Platform Owner team reviewing a Premium request sees the shop, the plan, the amount, the payment method and the optional transaction reference and note you entered, because that is what is needed to verify the payment. Premium requests do not carry a proof image.",
        "**The platform team.** The Platform Owner team sees applications, reports, disputes, support requests, order records and audit records as needed to run the marketplace, review requests and enforce the Terms.",
        "**Public information.** Your public profile (username or shop name, profile ID, badges and description) and a shop’s public information (including its completed-order count) are visible to anyone.",
        "**Service providers.** Cloudflare provides hosting, compute, database storage, private file storage and logging. Your browser may also load an open-source price-estimate library from the jsDelivr network at checkout, which means jsDelivr can see your IP address and browser details when it does; if it cannot load, StoreFront calculates the estimate itself.",
        "**Legal and safety.** We may disclose information where required by law or to protect the rights, safety and security of users, the Service or others.",
        "**Business changes.** Information may transfer as part of a reorganization or transfer of the Service, subject to this Policy."
      ]],
      ["p", "RoShop does not publish your orders, payment proofs or private information publicly."]
    ]},
    { title: "Retention", blocks: [
      ["p", "We keep personal information only as long as necessary for the purposes in this Policy:"],
      ["ul", [
        "**Payment proofs:** deleted when the order is completed. For cancelled, rejected or refunded orders they are kept for 30 days for bookkeeping and disputes and then deleted. While a dispute on an order is open, deletion of its proof is held until the dispute is closed. Deletion runs automatically and is retried until the storage confirms it.",
        "**Order records:** kept as the record of the order for you and the shop, for dispute handling, for loyalty and completed-order counts, and for fraud prevention, until the account or shop is removed or we no longer need them for those purposes.",
        "**Login sessions:** until you log out or four hours after login, whichever comes first. Expired sessions are removed by routine maintenance that runs every five minutes.",
        "**Cart:** only in your browser tab, and cleared when you close it or place the order.",
        "**Rate-limit counters and login cooldowns:** cleared after about 24 hours.",
        "**Shop applications, shop configuration, QR codes and Premium logos and banners:** until the owner changes or removes them, the shop is closed, or they are no longer needed to operate the Service. Replaced or removed images are deleted from storage by routine cleanup.",
        "**Premium requests and keys:** kept as the record of the purchase. An approved key that is not activated within 48 hours expires.",
        "**Reports, disputes and support requests:** kept while they are needed for the review, any appeal and the safety of the marketplace.",
        "**Audit records and logs:** for the time needed for security, dispute handling and diagnostics, and for the time Cloudflare retains logs under the configuration of the Service.",
        "**Browser storage** (cookies, local storage, IndexedDB): as set out in [Section 3](#s3)."
      ]],
      ["p", "We may keep limited information longer where needed to comply with law, resolve disputes or protect the Service."]
    ]},
    { title: "Security", blocks: [
      ["p", "We protect information using encrypted connections, random session tokens stored only as hashes, hashed passwords and recovery PINs, hashed Premium keys, HttpOnly and SameSite=Strict session cookies, a strict content security policy, private file storage with authorized-only access to payment proofs, permission checks on the server for every shop, order and staff action, server-side price and total verification, rate limiting and progressive login cooldowns, and secrets held outside source code. No method of transmission or storage is completely secure. Where law requires, we will notify affected people and authorities of a breach."]
    ]},
    { title: "Your Rights and Choices", blocks: [
      ["p", "Depending on where you live, you may have the right to access, correct, delete, restrict or object to the processing of your personal information, to receive a copy of it, to withdraw consent, and to complain to a data protection authority. We do not sell or share personal information for cross-context advertising, and we do not discriminate against anyone for exercising their rights. You can act directly:"],
      ["ul", [
        "log out to end your session;",
        "cancel an order that is still waiting for payment, or ask the shop about an order that is further along;",
        "withdraw a shop application that is still open;",
        "clear cookies, session storage, local storage and IndexedDB in your browser;",
        "for what a shop does with order information it can see, ask the shop, which controls that use."
      ]],
      ["p", "Other requests, including requests to access, correct or delete your account information, may be sent to [roshop.rbx@gmail.com](mailto:roshop.rbx@gmail.com); please use email rather than posting personal information in a public place. We may need to confirm your identity (for example by asking you to contact us from your account), and we will respond within the time required by applicable law. Some information, such as completed order records and records needed to handle a dispute or prevent fraud, may need to be kept or may need to be anonymized instead of deleted."]
    ]},
    { title: "International Transfers", blocks: [
      ["p", "Cloudflare operates globally, and the parent RoShop product also uses Discord, Roblox and Render, which operate internationally, so information may be processed in countries other than your own. Where applicable law requires safeguards for such transfers, we rely on the mechanisms our providers make available."]
    ]},
    { title: "Children", blocks: [
      ["p", "The Service is not intended for anyone below the minimum age required to use Roblox in their country, or below the age of digital consent where it applies. We do not knowingly collect personal information from them and will delete it if we learn that we have."]
    ]},
    { title: "Third-Party Services", blocks: [
      ["p", "Cloudflare and jsDelivr (for StoreFront), and Discord, Roblox and Render (for the parent RoShop product), handle information under their own policies, which we do not control. Shops also choose their own payment providers, which handle your payment under their own policies. Please review them."]
    ]},
    { title: "Changes to This Policy", blocks: [
      ["p", "We may update this Policy from time to time. The updated version takes effect when posted, and the “Last updated” dates show the current version."]
    ]},
    { title: "Contact", blocks: [
      ["p", "Privacy questions and requests may be sent to [roshop.rbx@gmail.com](mailto:roshop.rbx@gmail.com). General support is also available in the [RoShop support server](https://discord.gg/6c9XV2AgUy)."]
    ]}
  ]
};
