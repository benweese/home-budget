# Receipts

Keep a photo or PDF of what was bought, with its store, receipt number, day, total and items. The page is **Receipts** in **Bills and dates** (`/receipts`), for both
the admin and a member.

## In plain words

- **Add a photo or PDF** and Bob reads the store, receipt number, day, items and prices into a form. On a phone the picker offers the camera or your files.
  A photo is made smaller on the device first, which also drops where and when it was taken.
- **Nothing counts until you check it.** Compare the form with the picture, fix what was read wrong, then press **Looks right, save**.
  Until then the receipt waits under **To check**.
- **The numbers are checked.** If the items and tax don't add up to the total, the page says by how much. Fix it, or tick
  **Save it even though it doesn't add up**.
- **Attach it to the charge that paid it.** Charges close in amount and day are listed first. You can do this later.
- **Mark gifts bought** on a saved receipt: pick which gift on the Christmas list each item was. Those gifts are then bought on the receipt's
  day, at its store, for the item's share of what was paid (tax and discounts included), and you can change the price first. Nothing is picked
  for you; a gift whose words are on the item is listed first. It all saves or none of it does. An item that has its gift isn't offered again. When
  the items don't add up to the total, you type the price.
- **Type one in** when there is no picture, or when Bob can't read it.
- **Remove** asks first. A removed receipt leaves the list, but its row and picture are kept.

## Who sees what

Only signed-in people in the household. A receipt attached to a charge that is private to the other person is hidden from you, file and all. If
that charge is later removed, only the person who added the receipt still sees it. Until a receipt is attached to a private charge, both of
you can see it. Marking a gift puts the receipt's store, day and price on the Christmas list, which both of you read, even when the receipt
itself is on your private charge.
The picture is kept in the household's private storage and sent to the model that reads it (Cloudflare Workers AI) and nowhere else. The
public demo has made-up receipts and keeps nothing.

## Limits

- A file is at most 4 MB (photos are shrunk to fit). A scanned PDF with no text in it can't be read: send a photo of it instead.
- Reading shares Bob's daily allowance. When that is used up you can still type a receipt in.
- One gift for each item. An item bought for two people needs two lines on the receipt (change it first), and a present that isn't on the
  Christmas list yet has to be added there first.
- The nightly backup holds the receipts' words and numbers, not the photo and PDF files themselves.

## Rules

[MR-502 to MR-507](./money-rules#receipts) have the rules and worked examples: what saving needs (MR-502), the totals check (MR-503), which
charges are suggested (MR-504), who sees a receipt (MR-505), what the model's reading is allowed to do (MR-506) and how gifts are marked
from one (MR-507).
