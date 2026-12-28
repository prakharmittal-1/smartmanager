# What to build next

Item 1 was asked for by the owner. The rest is a suggested order. Do one at a time, and let the factory use it before starting the next.

## First: sizes only in sut
1. **One box per measurement, in sut.** The factory uses the full value in sut.
   - In the item form, Length, Width and Height become one whole-number field each, labelled sut. Remove the inch field and the 0 to 7 list.
   - Show every size in sut: item list, order form, sheet size, the working shown under it, and the Excel download.
   - Keep storing decimal inches, so old items stay correct without any conversion. Convert only when reading the form (÷ 8) and when showing (× 8).
   - In `public/app.js` this is `size()`, `measure()`, `sutOf()`, `dim()`, the item form's `live` and `save`, and `csv()`.
   - Someone may type inches by habit. Ask for a second look when a side is under 24 sut (3 inches).
   - Check with these:

   | Box (sut) | Sheet (sut) | Same in inches |
   |---|---|---|
   | 80 × 80 × 80 | 160 × 332 | 20 × 41.5 |
   | 83 × 64 × 52 | 116 × 306 | 14.5 × 38.25 |

   The first box with 140 / 100 / 120 GSM weighs 219.5 g a sheet.

## Easier daily entry
2. **One screen for the whole day.** All running orders in one list. Fill down the page and save once.
3. **Full Hindi button.** Today field names are in both languages, but warnings and most headings are only in English. Remember the choice on that phone.
4. **Fewer boxes to fill.** Show sheets made, sheets used, boxes made and boxes sent. Keep weight, time and sheets in process behind "More".
5. **"No work today" button** for an order that was not touched.

## For the owner
6. **Delivery date on each order**, with late orders marked and the order list sorted by date.
7. **"Today" box** at the top of Factory: boxes made, boxes sent, waste, late orders, and whether today's entry is done.
8. **Repeat order**: the same item again, changing only the quantity.
9. **Dispatch message**: a ready WhatsApp text for the client with item, boxes sent and balance.

## Later
10. Entries made without internet, sent when it is back.
11. A reminder if the day's entry is not done by evening.
12. An automatic daily copy of the data outside the database.
13. A page showing who changed what (the server already keeps this in `log`, at `/api/log`).
