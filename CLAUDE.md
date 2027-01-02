# Paper Packers ERP

A daily production register for a corrugated box factory in India. The owner is not a programmer: explain in plain, short English, no jargon, and give phone steps when he has to do something.

The owner named it **Paper Packers ERP** and gave the logo on 30 Dec 2026. Use the logo as it is: no new colours, no redrawing. The web address, the Worker and the database keep their old names.

## How it is used
- **Factory person** (role `entry`): opens Daily entry on a phone, enters only real numbers for each running order. Sees Daily entry, Production sheet and Orders only.
- **Owner** (role `owner`): registers parties, items and orders, reads Summary, Factory and Parties, and approves requests.
- Clients never get a login. "Party" means client.

## Rules agreed with the owner. Do not change them without asking him
- One **sheet** = one corrugated 3-ply sheet. One sheet makes one box. No printing stage and no jali.
- **All sizes are typed and shown as inch.sut: 16.2 means 16 inches and 2 sut.** It is not a decimal. 8 sut = 1 inch, so only one digit from 0 to 7 may follow the point. A sheet of 160 × 332 sut shows as 20.0 × 41.4. Only the paper and weight working under the item form is in sut. The owner chose this on 29 Dec 2026, in place of one full number in sut. The data stays in decimal inches; `readSize` and `showSize` in `public/calc.js` do the change.
- Sheet width = box width + box height. Sheet length = 2 × (box length + box width) + 12 sut (12 sut = 1.5 inches).
- Sheet weight in g = width × length × (top GSM + 1.5 × middle GSM + bottom GSM) ÷ 1,550, with width and length in inches. With both in sut, divide by 99,200 instead (1,550 × 64). The three layers can have different GSM (85, 100, 105, 120, 140). The weight is of the full sheet, before cutting.
- **Daily entry has three small forms for each order** (agreed 30 Dec 2026): sheets made (with weight and time), boxes made (with spoiled sheets), boxes sent. Sheets used and still in process are no longer asked.
- **Closing sheets = opening + old stock added + sheets made − boxes made − spoiled.** What is left stays in the order for the next day. Spoiled must be filled, 0 if none.
- **Expected wastage is 12 g for each box made, the same for every GSM** (agreed 30 Dec 2026). It covers all wastage, cutting and spoiled sheets. **Real wastage is the raddi** weighed that day, which holds both. The owner compares the two at the end of the day. A day without raddi shows "Not entered" and is left out of totals. The 12 g is never added to sheets, paper or orders. It is inside the weight of the full sheet already. The factory person does not see the comparison.
- **Production and dispatch in kg** (asked 2 Jan 2027) stand beside the numbers on the Summary, the Factory page, each party's page, the copied text and the Excel download. Production and dispatch use the sheet weight typed in Daily entry; old stock, also when it is dispatched, uses the calculated weight (agreed 2 Jan 2027). Each order keeps the average weight of its sheets and boxes, so boxes sent later keep the weight they were made with. A box = the full weight of one sheet; the 12 g is not taken off, because it is in the raddi (agreed 2 Jan 2027). The owner compares boxes sent (what is paid for) with sheets made. If no weight was entered, the last one of that item is used, then the calculated one.
- **"Spoiled sheets by GSM"** is only on the Factory page: spoiled sheets × the weight of one sheet as weighed. Different layers (140 / 105 / 105) get their own line. No limit and no red colour.
- **Every order has its own ledger** for sheets and for boxes. It opens at 0, "boxes to make" and "boxes to send" open at the order quantity and fall to 0. Yesterday's closing is today's opening, always calculated, never typed.
- **Old stock** is what finished orders left over, and opening stock. It goes into an order only when a person uses it, never by itself and never more than there was on that day or any later day. It lowers "boxes to make" and is never counted as boxes made. Everyone can use it (agreed 2 Jan 2027), in **Daily entry** only, so it gets the date of the entry: a notice shows on the order and in Sheets made, and when Boxes sent (or the sheets for Boxes made) is more than there is, the app offers the missing part from old stock, beside "I forgot to enter boxes made". The Production sheet shows the same notice for a ticked order; used there, it is saved on today. Older days and Delete follow the same approval rules as other entries.
- **Upcoming orders** (agreed 30 Dec 2026): an order with a future date, the day work should start. It is in its own list, is not counted in boxes to make and is not in Daily entry. On its date it becomes Pending by itself. To start early, change its date. Only owners add orders.
- **Production sheet** (agreed 30 Dec 2026): a paper for the production line, one for each day. An owner or the factory person ticks the orders to run. The date is big. Box dimension is in three big cells, width, length, height, in the order Manan wrote it (`BOX` in `public/app.js`). Sheet Dimension (width, length) and Paper GSM (top, middle, bottom) are split the same way (asked 1 Jan 2027). Printed: party, item, box and sheet dimension, GSM, Total Order (full order), Required Quantity (boxes left to make at the start of that day; the manager can type a lower number for that day, never a higher one, and the order itself does not change), and a last row that adds up Required Quantity only. Left blank for the line to write: Production (boxes made), start time, end time, actual weight (one sheet). Start and end time are for the whole job. Manan does not want Sheets Made and Spoiled Sheets on the paper for now, but Daily entry still asks for both. Headings on this paper and in the Excel download are in English and Hindi. The list is saved. The factory person cannot change the list of a past day.
- **Statuses:** Pending (nothing made), In progress, Yet to be dispatched (all made, some still to send), Complete. Use the words "Boxes to make" and "Boxes ready to send", never "load".
- Every order asks for an expected delivery date. It may be blank ("No date"). Late orders come first.
- **Checks:** red stops saving, yellow warns once and then saves. Messages are in English and Hindi. Two orders at the same time is only a warning.
- **Raddi** is all the wastage (cutting, printing, folding, gluing), one weight per day for the whole factory. Never ask for it by party or order.
- Sheets left over from one client's order are never shown as another order's opening.
- **Saved daily entries have Edit and Delete** (also stock counts, raddi and expenses). A change that would make a later entry impossible is refused.
- **Who can change:** the factory person changes today's numbers directly until the day is closed (before 6 am the day before also counts as today). An older day, a closed day and every Delete go to the owner for approval, and the old number stays in all totals until the owner presses Approve. Owners save directly, but must reopen a closed day first.
- Store and labour expense: to be discussed later. Do not build it yet.

## Not confirmed by the owner yet
- That the wavy middle layer takes 1.5 times its length.

## Files
- `public/calc.js`: all calculations, no page code. `book()` builds the ledgers.
- `public/app.js`: pages and forms. `public/index.html`: layout and styles. `public/store.js`: sign-in, saving, and a check for changes every 15 seconds.
- `src/worker.js`: the server on Cloudflare Workers with a D1 database. It creates its own tables on first use.
- No framework and no build step. Keep it that way unless there is a strong reason.

## Data
Documents in the table `docs`, one per id:
`parties {name}` · `items {party,name,bl,bw,bh,w,l,g1,g2,g3,s0,b0,off}` (sizes `bl,bw,bh,w,l` are stored in decimal inches: 83 sut is 10.375) · `orders {item,qty,date,due?,done?,take?:{id:{date,s,b}}}` (`take` = old stock added on the order before 2 Jan 2027; it can only be removed now) · `settings/limits {wt,over}` · `days/YYYY-MM-DD {e:{orderId:{made,wt,boxes,bad,out,os,ob,t1,t2,h[]}}, c:{itemId:{s,b}}, x:{id:{cat,amt,note}}, raddi, closed}` (`bad` = spoiled sheets, `os` and `ob` = old sheets and old boxes used) · `plans/YYYY-MM-DD {o:{orderId:true or a number}}` (production sheet: the ticked orders; true = all boxes left, a number = fewer boxes for that day; a removed one is null) · `asks {date,patch,was,why,who,name,at,state,by,done}` (requests; `state` is wait, yes, no or back).
Entries saved before 30 Dec 2026 have `used` and `wip` in place of `bad`. They are never rewritten: `book()` reads their waste as spoiled sheets, until someone edits them. On its first run the new server writes the old stock those orders took by themselves into `take`, once (`convert()` in `public/calc.js`, `old_stock` in the table `meta`).
Every write is also kept in the table `log` with the person's name, and so are changes to logins (`col` is `people`, never a password). Owners read it as short lines under **Setup → Changes** (`changes()` in `src/worker.js`, `changeLines()` in `public/app.js`).

## Working on it
- `npm install`, then `npm test` before every push. `npm run dev` opens it locally with its own empty database.
- **It goes live from the owner's computer** with `npm run deploy` (once per computer: `npx wrangler login`), not through Cloudflare's GitHub connection. Pushing to `main` must not put anything live. Deploy only when the tests pass and the owner has asked for it.
- The Worker is `smartmanager` and its database id is in `wrangler.jsonc`. Do not change either: the real data is there.
- Real factory data is in the live database. Never write a change that deletes or renames stored fields without a safe path for old entries.
- Permissions, closed days and approvals are checked in `src/worker.js` (`mayEnter`, `ask`, `decide`). Hiding a button is not enough.
- When a change makes an old open page unsafe, raise `PAGE` in `src/worker.js` and `x-register` in `public/store.js` together. Old pages are then asked to load again.
- Test pages at 360 px width first. Labels for the factory person need Hindi beside English.
- The page has a strict content policy (`public/_headers`): no inline scripts and no scripts from other sites.

## What to build next
See `ROADMAP.md`.
