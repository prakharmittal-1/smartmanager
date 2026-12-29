# Sheet to box register

A daily production register for a corrugated box factory in India. The owner is not a programmer: explain in plain, short English, no jargon, and give phone steps when he has to do something.

## How it is used
- **Factory person** (role `entry`): opens Daily entry on a phone, enters only real numbers for each running order. Sees Daily entry and Orders only.
- **Owner** (role `owner`): registers parties, items and orders, and reads the Factory and Parties pages.
- Clients never get a login. "Party" means client.

## Rules agreed with the owner. Do not change them without asking him
- One **sheet** = one corrugated 3-ply sheet. One sheet makes one box. No printing stage and no jali.
- **All sizes are typed and shown as inch.sut: 16.2 means 16 inches and 2 sut.** It is not a decimal. 8 sut = 1 inch, so only one digit from 0 to 7 may follow the point. A sheet of 160 × 332 sut shows as 20.0 × 41.4. Only the paper and weight working under the item form is in sut. The owner chose this on 29 Dec 2026, in place of one full number in sut. The data stays in decimal inches; `readSize` and `showSize` in `public/calc.js` do the change.
- Sheet width = box width + box height. Sheet length = 2 × (box length + box width) + 12 sut (12 sut = 1.5 inches).
- Sheet weight in g = width × length × (top GSM + 1.5 × middle GSM + bottom GSM) ÷ 1,550, with width and length in inches. With both in sut, divide by 99,200 instead (1,550 × 64). The three layers can have different GSM (85, 100, 105, 120, 140). The weight is of the full sheet, before cutting.
- **Ideal** is calculated (one sheet per box made). **Actual** = opening in process + sheets used − closing in process.
- Normal wastage in printing, folding and gluing is **10%** (10 extra sheets per 100 boxes). Only the part above that is shown in red.
- **Every order has its own ledger** for sheets and for boxes. It opens at 0, "boxes to make" and "boxes to send" open at the order quantity and fall to 0. Yesterday's closing is today's opening, always calculated, never typed.
- Left-over sheets and boxes of a finished order go to **free stock** of that item. The next order still opens at 0 and draws from free stock only when it runs short, shown separately.
- **Raddi** is all the wastage (cutting, printing, folding, gluing), one weight per day for the whole factory. Never ask for it by party or order.
- Sheets left over from one client's order are never shown as another order's opening.
- **Saved daily entries have Edit and Delete** (also stock counts, raddi and expenses). A closed day must be reopened first, and a delete that would make a later entry impossible is refused.

## Not confirmed by the owner yet
- That only the owner may edit or delete a saved entry. The factory person can add, not change. This is `touchesSaved` in `src/worker.js` and `tools2` in `public/app.js`.
- That the wavy middle layer takes 1.5 times its length.
- That 10% means 10 extra sheets per 100 boxes, not 10 of every 100 sheets.

## Files
- `public/calc.js`: all calculations, no page code. `book()` builds the ledgers.
- `public/app.js`: pages and forms. `public/index.html`: layout and styles. `public/store.js`: sign-in, saving, and a check for changes every 15 seconds.
- `src/worker.js`: the server on Cloudflare Workers with a D1 database. It creates its own tables on first use.
- No framework and no build step. Keep it that way unless there is a strong reason.

## Data
Documents in the table `docs`, one per id:
`parties {name}` · `items {party,name,bl,bw,bh,w,l,g1,g2,g3,s0,b0,off}` (sizes `bl,bw,bh,w,l` are stored in decimal inches: 83 sut is 10.375) · `orders {item,qty,date,done?}` · `settings/limits {wt,waste,over}` · `days/YYYY-MM-DD {e:{orderId:{made,wt,used,boxes,wip,out,t1,t2,h[]}}, c:{itemId:{s,b}}, x:{id:{cat,amt,note}}, raddi, closed}`.
Every write is also kept in the table `log` with the person's name, and so are changes to logins (`col` is `people`, never a password). Owners read it as short lines under **Setup → Changes** (`changes()` in `src/worker.js`, `changeLines()` in `public/app.js`).

## Working on it
- `npm install`, then `npm test` before every push. `npm run dev` opens it locally with its own empty database.
- **It goes live from the owner's computer** with `npm run deploy` (once per computer: `npx wrangler login`), not through Cloudflare's GitHub connection. Pushing to `main` must not put anything live. Deploy only when the tests pass and the owner has asked for it.
- The Worker is `smartmanager` and its database id is in `wrangler.jsonc`. Do not change either: the real data is there.
- Real factory data is in the live database. Never write a change that deletes or renames stored fields without a safe path for old entries.
- Permissions are checked in `src/worker.js`. Hiding a button is not enough.
- Test pages at 360 px width first. Labels for the factory person need Hindi beside English.
- The page has a strict content policy (`public/_headers`): no inline scripts and no scripts from other sites.

## What to build next
See `ROADMAP.md`.
