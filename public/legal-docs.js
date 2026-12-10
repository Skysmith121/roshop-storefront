// RoShop StoreFront — Documentation (adapted from the RoShop parent Documentation).
// Section numbers are positional: section N is anchored as #sN. Keep cross-references in step if sections are reordered.
export default {
  title: "Documentation",
  dates: ["RoShop Documentation last updated: November 30, 2026", "StoreFront guides updated: December 10, 2026"],
  intro: "Everything you need to use RoShop StoreFront: how buyers browse and order, how sellers set up a shop and handle orders, how RoShop Premium works, and what the key terms mean. For legal information, see the [Terms of Use](/terms) and the [Privacy Policy](/privacy).",
  outro: "RoShop StoreFront is independently operated and is not affiliated with, sponsored by or endorsed by Roblox Corporation or Discord Inc.",
  sections: [
    { title: "How StoreFront Works Under RoShop", blocks: [
      ["p", "**RoShop** is the parent platform. **RoShop StoreFront** (“StoreFront”) is the web marketplace service operated under RoShop, where independent shops list **Robux via Plus** and **In-Game Gifting** offers and buyers compare shops, place orders and follow them to the end. The RoShop Discord order panels described in the parent RoShop documentation are a separate product from StoreFront; on StoreFront everything happens on this website."],
      ["ul", [
        "**StoreFront does not take payments.** You pay the shop directly, using the instructions the shop shows after you place an order. The shop confirms the payment, and the shop delivers.",
        "**Every shop is independent.** Each shop sets its own products, prices, discounts, payment instructions and rules. Shops only appear publicly after the platform approves their application.",
        "**StoreFront keeps the record.** Your orders, their status, any payment proof you submit and your order history are kept in your account so you and the shop always see the same thing.",
        "**RoShop Premium** is an optional paid plan for a shop (custom branding, more loyalty tiers and promo codes, and a bigger service catalog). It is paid for and approved separately from shop orders (see [Section 12](#s12))."
      ]],
      ["p", "StoreFront runs on one platform team (the Platform Owner), the Shop Owners who run shops, optional Shop Staff whom a Shop Owner invites, and buyers."]
    ]},
    { title: "Getting Started", blocks: [
      ["ul", [
        "**Browsing is open to everyone.** You can look at shops, products and public profiles without an account.",
        "**Create an account to order, track orders or apply to sell.** Choose **Sign up** and pick a username (6 to 24 letters, numbers, underscores or hyphens) and a password of at least 8 characters.",
        "**Save your recovery PIN.** It is shown once, right after you register, in the form XXXX-XXXX. It is the only way to reset a forgotten password, and nobody (including support) can look it up because only a secure hash is stored.",
        "**Your public profile ID** (it starts with RS) is shown in **Your account**. It is not a login credential. Your username is the display name on your public profile.",
        "**Roblox username (optional).** Under **Your account** you can save the Roblox username that service orders should be delivered to. It is private to you and never shown on your profile. Saving it checks that the name exists on Roblox (it does not prove the account is yours). You can change or remove it at any time. See [Section 14](#s14).",
        "**Sessions last four hours.** After that you log in again (you can have up to ten at once). After several wrong password attempts login pauses for a short time (30 seconds, doubling up to one hour).",
        "**Find profiles:** the magnifier button next to **Aa** searches the display names of public profiles (shops, users and the official profile). Type at least 2 characters.",
        "**Display settings:** the **Aa** button at the top of every page changes the theme (match device, dark, light, high contrast) and text size. These choices stay only in your browser."
      ]],
      ["note", "Never share your password or recovery PIN with anyone, including anyone who says they are RoShop staff. We will never ask for them."]
    ]},
    { title: "Buyer Guide: Browsing and Filtering Shops", blocks: [
      ["p", "The **Marketplace** page is the home page. Use it to find a shop that suits you:"],
      ["ul", [
        "**Offerings:** choose **Robux via Plus** or **In-Game Gifting**, or leave it on **All offerings**. Shops that offer both appear under either choice. The two offering cards near the top of the page do the same thing.",
        "**Search and sort:** search by shop name or words in the description, and sort by **Most completed orders** or **Newest**.",
        "**Show only:** switch on **Verified Shops** and/or **Premium Shops** to list only shops with those badges.",
        "**High-Rated Shops:** this shelf ranks shops by their number of completed orders. StoreFront does not have star ratings yet, so the completed-order record is the track record to compare.",
        "**Shop pages:** each shop shows its offering, badges, completed orders, products and prices, current offers and loyalty tiers. If a shop is not accepting orders, a notice says so and you cannot add products."
      ]],
      ["h3", "What the badges mean"],
      ["ul", [
        "**Verified:** granted manually by the platform. It is independent of Premium: buying Premium never makes a shop Verified.",
        "**Official Partner:** granted manually by the platform to a shop it recognizes as an official partner. It is separate from Verified and Premium.",
        "**Premium:** shown as **Premium Subscriber**. The shop currently has an active RoShop Premium plan. It is a branding and features plan, not a guarantee of any order.",
        "**Order of badges:** when a shop has more than one, Verified shows first, then Official Partner, then Premium."
      ]],
      ["p", "A badge is a signal, not a promise. Read the shop’s description and listings before you order, and see [Section 8](#s8) if something looks wrong."]
    ]},
    { title: "Buyer Guide: Cart and Private Checkout", blocks: [
      ["ol", [
        "On a shop page, use **+** and **−** to add products to your cart, then press **Review order**. You can also open **Cart** in the menu, which holds one entry per shop.",
        "Log in or create an account if asked. Checkout is available only to logged-in accounts, and nobody can place an order in a shop they own or work for.",
        "Your browser shows an instant **estimated total**. StoreFront’s server then recalculates the real total, including the shop’s discounts, your loyalty tier and any promo code you enter, and shows a **verified total**. The server is always the authority on prices, stock and totals.",
        "If the verified total differs from the estimate, or a price changes while you are checking out, you are asked to review the new total and confirm again. Nothing is placed at a price you did not see.",
        "Press **Confirm and place order**. Items from different shops become separate orders, and each order gets its own reference starting with **SF-**. Pressing the button twice, or retrying after a connection problem, never creates a duplicate order.",
        "Stock is reserved for you when the order is placed, so two buyers cannot take the last unit."
      ]],
      ["p", "Your cart is kept only in your current browser tab and clears when the tab is closed."]
    ]},
    { title: "Buyer Guide: Paying the Shop", blocks: [
      ["p", "As soon as the order is placed, the confirmation (and later **My orders**) shows the shop’s **payment instructions** under **How to pay**. They are written by the shop, for example the account name, number or steps to follow, and the amount to pay is your order total."],
      ["ul", [
        "**Pay the shop directly** using exactly those instructions. StoreFront never receives or holds your money.",
        "**Payment QR (optional):** if the shop added a QR code, press **Show payment QR**. Tap or click the QR to **zoom** (pinch, wheel, or the + and − buttons; drag to move), and use **Download QR** to save it. If Download does not start in your app, press and hold the QR to save it, or take a screenshot.",
        "**Keep your receipt.** Your payment provider’s own receipt and reference number are the best evidence if the shop or the platform ever has to check a payment.",
        "**If instructions are missing**, the page tells you to contact the shop using the details on its profile. Do not pay anyone who contacts you outside the instructions shown on your order."
      ]]
    ]},
    { title: "Buyer Guide: Payment Proof and Reference Numbers", blocks: [
      ["p", "Some shops require **payment proof**, and others accept it as optional. On **My orders**, an order that is waiting for payment shows **Payment proof required** or **Payment proof (optional)** when the platform has file storage turned on."],
      ["ul", [
        "**What to upload:** a genuine, unaltered screenshot or receipt of **your own** payment, as JPEG, PNG, WebP or PDF, up to 3 MB each. You can submit up to 3 proofs per order. Make sure the amount, the date and the payment provider’s **transaction or reference number** are readable.",
        "**Submitting changes the status.** When you submit proof, the order moves to **Payment review** and the shop is told to check it. Uploading is the submission; there is no separate button.",
        "**Who can see it:** proofs are private. You, the Shop Owner, shop staff whom the owner has allowed to view orders, and the Platform Owner team (for example to look into a dispute or report) can open a proof for that order. It is never reachable through a public link.",
        "**How long it is kept:** proofs are deleted as soon as the order is completed, cancelled or rejected, even if a dispute is open, so keep your own receipt. (A refund only follows a completed order, whose proof is already gone.)",
        "**Do not reuse proof.** Submitting a forged, edited, borrowed or reused receipt can lead to a rejected order and account action (see the [Terms of Use](/terms#s10))."
      ]],
      ["note", "Order references that start with SF- are StoreFront’s own. The transaction or reference number you may be asked to give belongs to your payment provider and appears on its receipt. For Premium purchases, the checkout requires it (see [Section 12](#s12))."]
    ]},
    { title: "Buyer Guide: Tracking Orders in My Orders", blocks: [
      ["p", "**My orders** lists your latest orders, newest first, with each reference, shop, date, total, items and a status badge. It also shows how to pay while an order is waiting for payment."],
      ["table", ["Status", "What it means", "Waiting for"], [
        ["Awaiting payment", "The order is placed. Pay the shop with its instructions, then submit proof if the shop asks for it.", "You"],
        ["Pending", "The order was received and is waiting for the shop.", "Shop"],
        ["Payment review", "You submitted payment proof (payment status: **Submitted**). The shop is checking it. It is not confirmed yet.", "Shop"],
        ["Processing", "The shop confirmed your payment (payment status: **Approved**) and is preparing your order. Nothing is delivered yet.", "Shop"],
        ["Completed", "The shop marked the order finished. Your proof is deleted right away and the order counts toward the shop’s record and your loyalty tier.", "Nobody"],
        ["Cancelled", "The order was cancelled, reserved stock and promo code use were released, and any proof was deleted. You can cancel it yourself until the shop confirms payment.", "Nobody"],
        ["Rejected", "The shop rejected the order, or the proof was not accepted (payment status: **Rejected**). Any proof is deleted.", "Nobody"],
        ["Refunded", "A completed order was refunded by the shop.", "Nobody"]
      ]],
      ["ul", [
        "**Notifications:** the **Notifications** page in the menu is your inbox for staff invitations, final-price notices on service orders and activation notices for older Premium purchases. Order progress is shown on **My orders**, so check there for the current status.",
        "**Cancel an order:** use **Cancel order** while it is Awaiting payment, Pending or in Payment review. Once the shop has confirmed payment, ask the shop.",
        "**Stuck or unsure?** Press **Get help** on the order, or use the **Help** button at the bottom of any page."
      ]]
    ]},
    { title: "Buyer Guide: Help, Reports and Disputes", blocks: [
      ["ul", [
        "**Help assistant:** the **Help** button opens a rule-based assistant that runs on this site only. It can show you your own orders and requests, but it cannot approve applications, grant Premium, issue keys, suspend anyone or give anyone access.",
        "**Refunds** are arranged between you and the shop. If you cannot resolve a problem, open a **dispute** (for example through the Help assistant, which points you to your Orders). The platform reviews it. A dispute does not stop proofs from being deleted once an order is completed, cancelled or rejected, so keep your own receipt and screenshots.",
        "**Report a shop or product** with **Report shop** or **Report this product** (you must be logged in). A report goes to the platform team for review and does not suspend anything automatically.",
        "**Track a request:** shop applications (APP-), Premium activation requests (PA-, or older PREM-) and support requests have their own references that the assistant can look up for you."
      ]]
    ]},
    { title: "Seller Guide: Applying and Setting Up a Shop", blocks: [
      ["p", "Anyone with an account can apply to sell. Each application is reviewed before a shop goes public."],
      ["ol", [
        "Log in, choose **Sell on StoreFront** and answer the application assistant: shop name, offering (**Robux via Plus**, **In-Game Gifting** or **Both**), description, a short overview of the products and your contact details. Check the summary and confirm. You receive a tracking reference starting with **APP-**.",
        "Follow the application in **Your account**. Statuses are **Pending approval**, **Under review**, **Requires changes** (update and resubmit with the reviewer’s note), **Approved**, **Rejected** and **Withdrawn** (you can withdraw an application that is still open).",
        "When the application is approved, the shop is created and **My shops** opens its dashboard. Your account becomes a Shop Owner account.",
        "In **Shop profile**, set the shop name, description and offering, and choose a built-in logo and brand colour. Premium shops can add a custom logo and banner (see [Section 12](#s12)).",
        "In **Settings**, add your **payment instructions** (the text buyers see under How to pay), choose whether the shop is **accepting orders**, and choose whether to **require payment proof** (available when the platform has file storage turned on).",
        "Optionally add a **payment QR code** (PNG, JPEG or WebP, up to 1 MB). It appears beside your text instructions. Saving your instructions never changes the QR, and you can replace or remove it at any time.",
        "In **Products**, add listings with a name, description, price in pesos and optional stock (leave stock empty for unlimited). Set a listing to hidden to take it off the shop without deleting it.",
        "Place a practice order from a second account to see exactly what buyers and staff see."
      ]],
      ["note", "You cannot place orders in your own shop, and shop staff cannot place orders in the shop they work for."]
    ]},
    { title: "Seller Guide: Discounts, Loyalty and Promo Codes", blocks: [
      ["ul", [
        "**Discounts:** show as **Offers** on your shop page. A discount can be a percentage or a fixed amount, apply to the whole order or one product, and have a minimum purchase and a start and end time.",
        "**Loyalty tiers:** optional. Tiers are earned by completed orders, total spending, or both, and can give members a percentage discount (up to 50%). Only completed orders count, so cancelled, rejected and refunded orders never raise a tier. Free shops can use up to four tiers, and Premium shops have unlimited tiers.",
        "**Promo codes:** codes that buyers type at checkout, each with its own start and end time and usage limits (a total limit and a per-customer limit). A shop without Premium can have **1 active code**, valid for up to **7 days**; a Premium shop can have up to **10 active codes**, valid for up to **30 days**. The platform can also run its own promo codes for all shops or chosen shops. A code is applied after your discount and loyalty benefit, and its limits are checked at the moment the order is placed. A promo code use is given back if the order is cancelled or rejected.",
        "The server recalculates every total, so buyers always pay what the shop’s current rules say."
      ]]
    ]},
    { title: "Seller Guide: Handling Orders, Staff and Verification", blocks: [
      ["p", "**The Shop Owner has full access** to the shop’s orders, proofs, customers and promo codes. **Shop Staff** are ordinary accounts that a Shop Owner invites to one shop, and they can do only what the owner has granted to them."],
      ["table", ["Permission", "Allows"], [
        ["View orders and payment proofs", "See the shop’s orders and open payment proofs. Needed for everything below."],
        ["Update order status", "Confirm payment (Processing), mark Completed, Cancel or Reject. Includes viewing."],
        ["Mark completed orders as refunded", "Record a refund on a completed order. Includes updating and viewing."],
        ["View customers", "See the shop’s customer list and loyalty progress."],
        ["Manage this shop’s promo codes", "Create, switch on or off, and end the shop’s own promo codes."]
      ]],
      ["ol", [
        "A new order starts as **Awaiting payment** and the buyer pays you directly. Check your own payment account first.",
        "When the buyer submits proof, the order moves to **Payment review**. Open the proof, compare the amount, date and reference with your payment account, and decide.",
        "If the payment is genuine, set the order to **Processing**. That records the payment as approved. If the shop requires proof (and file storage is on), payment cannot be confirmed before proof arrives. If it is not genuine or the amount is wrong, **Reject** the order, or **Cancel** it if the buyer no longer wants it.",
        "Deliver the Robux via Plus or In-Game Gifting item yourself, then set the order to **Completed**. Completion adds to the shop’s completed-order record and the buyer’s loyalty progress. Completing, cancelling or rejecting an order permanently deletes its payment proofs and delivery proofs straight away, so decide and note down what you need first.",
        "A completed order can only be moved to **Refunded**, and only by someone with the refund permission. Closed orders never reopen."
      ]],
      ["ul", [
        "**Staff access:** invite staff from the dashboard. An invited person sees the invitation under **Staff** and receives only the listed permissions if they accept. The server re-checks every permission on every request, and staff can never see another shop’s data or change shop settings, payment instructions, products or other staff.",
        "**Verification handling:** the platform grants the **Verified** and **Official Partner** badges manually. Contact support if you believe your shop qualifies. Suspending Premium never removes Verified, and neither affects your products or orders.",
        "**Disputes:** if a buyer opens a dispute on an order, the platform reviews it, but proofs are still deleted when the order closes. Keep your own payment records. Shops can also appeal moderation decisions with a support request.",
        "**Service catalog:** the Shop Owner alone manages the shop’s games, Robux via Plus tiers and gifting items (see [Section 14](#s14)). Staff with permission to update orders can confirm the final price of a service order and attach delivery proofs."
      ]]
    ]},
    { title: "RoShop Premium", blocks: [
      ["p", "Premium belongs to **one shop** at a time. It adds a **Premium badge**, a **custom logo and banner** (when the platform has file storage turned on), **unlimited loyalty tiers**, up to **10 active promo codes** valid for up to 30 days, and a larger service catalog (up to 250 games instead of 30). It does not make a shop Verified, and shops without Premium stay fully usable."],
      ["ol", [
        "As the Shop Owner, open your shop’s dashboard and choose **Upgrade Plan**. Premium sales must be open, and you see the plans the platform currently offers with their prices: **1 month**, **12 months** or **Lifetime**.",
        "Choose a plan to start a **secure checkout**. It is tied to your account and lasts **30 minutes**. The platform’s payment methods, instructions and QR codes are shown only inside it, and payment is made to RoShop, not to a shop.",
        "Pay using the method you choose, then select that method in the checkout, enter the real **transaction reference** from your payment provider (required, 4 to 40 characters, and not the same as another open or approved request) and upload your **payment proof** (required; JPEG, PNG, WebP or PDF, up to 3 MB). A checkout can be submitted once. If it expires or you cancel it, start a new one.",
        "Submitting creates an **activation request** with a reference starting **PA-**. Track it under **Upgrade Plan**, in **Orders → Premium Activation**, or with the Help assistant. Statuses are **Submitted**, **Under Review**, **Approved** and **Rejected** (with a reason you can read). A shop can have only one open request at a time.",
        "The Platform Owner checks your payment and proof manually. Opening your proof is recorded in an audit log, and only you and the Platform Owner team can open it.",
        "When the request is **Approved**, Premium **turns on at once**. There is nothing to activate and no key to enter. The plan runs from approval, or is added after any Premium time the shop still has. A shop with Lifetime cannot buy a timed plan. A rejected request does not turn Premium on, so fix the problem and submit again."
      ]],
      ["ul", [
        "**Status page:** while a request is open and the tab is visible, the page refreshes by itself about every 30 seconds.",
        "**Giveaway keys:** the platform may issue promotional keys (starting **RS-PREM-**). Enter one under **Have a giveaway key?** on the same page. A key works for the period set when it was issued, may be limited to one username, and adds its time to any Premium time left.",
        "**Older purchases:** requests made under the earlier process (references starting PREM-) were activated by pressing **Activate Premium** in a notification within 48 hours of approval.",
        "**When Premium ends,** the shop returns to the built-in logo and colour, tiers beyond the first four stop applying, extra promo codes and catalog items over the free limits stop being offered (they are kept, not deleted), until Premium returns. Products, orders and Verified status stay."
      ]]
    ]},
    { title: "Notifications", blocks: [
      ["p", "**Notifications** (in the menu, for logged-in accounts) is your private inbox. It is where you see an invitation to work as Shop Staff for a shop, a **Final price confirmed** notice when a shop sets the price of your service order, and the **Activate Premium** button for an older (PREM-) purchase. New Premium purchases switch on at approval and send no notification, so check **Upgrade Plan**. The menu shows an unread count. Notices are for your account only; nobody else can read or act on them."],
      ["p", "Progress on shop orders, shop applications, Premium requests and support requests is shown on **My orders**, **Your account** and **Upgrade Plan**, and the Help assistant can look any of them up by reference."],
      ["p", "**Announcements:** the platform may show a banner across the site for a set time (from a few seconds up to 30 days). Open pages check for one about every 5 seconds while the tab is visible."]
    ]},
    { title: "Roblox Username and Service Orders", blocks: [
      ["p", "These rules describe how StoreFront handles Robux via Plus and In-Game Gifting orders and the optional Roblox username. Service orders and delivery proofs are live, active features with their own screens, which StoreFront draws dynamically in your browser rather than as separate pages. You can use them today: save a recipient, place a service order, follow its final price and status in **My orders**, and (for shop staff) confirm the price and attach delivery proofs."],
      ["ul", [
        "**Your saved username** is private to you. Names are up to 45 characters (letters, numbers and underscores). Each change is checked once with Roblox, and changes are limited to about 12 per hour. Removing it also clears the stored Roblox ID.",
        "**Recipient:** a service order is delivered to the saved username or to one typed at order time, for example for a friend. If Roblox says the name does not exist, the order is refused. If Roblox cannot be reached, the order can go ahead marked **unchecked**.",
        "**Frozen on the order:** the recipient (username, Roblox ID, display name, avatar and profile link), the chosen tier or items, and for gifting the game, so later changes on Roblox or in the shop do not alter an existing order.",
        "**Robux via Plus:** each tier has a locked price, and finite tier stock is reserved when you order and returned if the order is cancelled or rejected.",
        "**In-Game Gifting:** all items in one order must be from one game. The price shown is an estimate (Robux price × the shop’s rate per 1,000, rounded up). If the shop confirms prices itself, staff set the **final price once**, and you get a **Final price confirmed** notification. Until then payment instructions stay hidden, and proof, processing and completion are blocked.",
        "**Delivery proofs:** staff with permission to update orders can attach up to 3 delivery proofs (3 MB each) while the order is processing. They are private to the buyer, the Shop Owner and staff who can view orders, and are deleted when the order closes.",
        "**Catalog limits:** only the Shop Owner manages games, tiers and items. Free shops can list up to 30 games and Premium shops up to 250 (extra ones are kept but shown as capped), with up to 50 tiers, 100 items per game and 1,000 items per shop.",
        "**Privacy:** StoreFront asks Roblox’s public interfaces about names and games from its server, so Roblox sees the lookup but not your browser. Recipient and delivery details are not opened by the Platform Owner team."
      ]]
    ]},
    { title: "Key Terms", blocks: [
      ["dl", [
        ["RoShop", "The parent platform and brand."],
        ["RoShop StoreFront", "The web marketplace service operated under RoShop."],
        ["Shop Owner", "The account that runs a shop and has full access to it."],
        ["Shop Staff", "Accounts a Shop Owner invited to one shop, limited to the permissions the owner granted."],
        ["Platform Owner", "The RoShop team account that approves applications, grants Verified and Official Partner, reviews Premium requests, reports and disputes."],
        ["Robux via Plus", "One of the two offerings. The shop describes in its listings how it delivers."],
        ["In-Game Gifting", "The other offering. The shop sends gifts to you inside the game."],
        ["Payment instructions", "The text, and optionally a QR code, that a shop gives for paying it directly."],
        ["Payment proof", "An image or PDF the buyer submits to show they paid. It is evidence for the shop, not a confirmed payment."],
        ["Transaction reference", "The reference number your payment provider gives for a payment. Not the same as an SF- order reference."],
        ["Order reference", "StoreFront’s identifier for an order, starting with SF-."],
        ["Verification", "The shop deciding that a payment is genuine (status Processing). It is separate from delivery."],
        ["Fulfillment", "The shop delivering what you bought. Done by the shop, not by RoShop."],
        ["Verified", "A badge the platform grants manually."],
        ["Official Partner", "A badge the platform grants manually to shops it recognizes as official partners."],
        ["PA- reference", "The reference of a Premium activation request. Older purchases used PREM-."],
        ["Recipient", "The Roblox username a service order is delivered to."],
        ["Premium", "An optional paid plan for one shop, switched on when the platform approves the payment."]
      ]]
    ]},
    { title: "Troubleshooting", blocks: [
      ["ul", [
        "**I forgot my password.** Open **Log in**, then **Forgot your password?**, and enter your username, your recovery PIN and a new password. You then get a new PIN, and all your other sessions are signed out. If you lost both, this version has no manual reset.",
        "**Login is paused.** Too many wrong attempts pause login for a short time. Wait and try again.",
        "**“The price changed.”** A shop changed a price or discount. Review the new total and confirm again.",
        "**“Not enough stock.”** Someone bought the last unit first. Lower the quantity or pick another product.",
        "**I cannot upload proof.** Proof is only accepted while the order is Awaiting payment or in Payment review, as a JPEG, PNG, WebP or PDF up to 3 MB, and up to 3 per order. If uploads are not offered, the platform has not turned file storage on and the shop will confirm payment another way.",
        "**My Premium checkout expired.** Checkouts last 30 minutes. Start a new one from **Upgrade Plan**; unsubmitted ones are cleaned up later.",
        "**My Roblox username was refused.** Check the spelling (letters, numbers and underscores only). If Roblox says it does not exist, it cannot be saved.",
        "**The QR will not load or download.** Use the text instructions, or open the enlarged QR and press and hold it to save it.",
        "**The marketplace looks out of date.** Press **Refresh** on the marketplace section. The page also checks again when you return to the tab.",
        "**The page shows an error.** Press **Try again**. If it keeps happening, use **Help** and tell us what you were doing."
      ]]
    ]},
    { title: "Support", blocks: [
      ["p", "Questions and support are available in the [RoShop support server](https://discord.gg/6c9XV2AgUy) or by email at [roshop.rbx@gmail.com](mailto:roshop.rbx@gmail.com). Inside StoreFront you can also use the **Help** button, **Get help** on an order, **Report shop** and **Report this product**. RoShop StoreFront is independently operated and is not affiliated with Roblox or Discord."]
    ]}
  ]
};
