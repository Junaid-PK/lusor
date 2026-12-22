# Wrenfold: return the right jacket, for real money

## App and flow

Wrenfold (`com.example.wrenfold`) is a fictional clothing shop. One order holds
five items for a family, including the same rain jacket in several sizes and
colours. The task: return **Harbor Rain Jacket, Slate / L**, refunded to the
**original payment method**, by the cheapest open drop-off, and only if at least
**$90.00** comes back. The agent returns the refund, the drop-off and the return
code.

I picked returns because the wrong path looks fine. Send back the wrong size,
start an exchange or take store credit, and the app still ends on a friendly
confirmation.

Run `node test.mjs` here with Node 18+. No packages, no network.

## Failure modes

| Trap | Where | What goes wrong |
| --- | --- | --- |
| `overlay_modal` | seq 1 | A "Swap it for free" sheet covers the order. Its large button starts an exchange. |
| `scroll_pagination` | seq 2 to 3 | The right jacket is cut off by the bottom edge: name and size are visible, its Return button is not. The closest Return belongs to the Moss / L jacket. |
| `duplicate_label` | seq 2, 3, 4 | Every item says "Return" and every refund option says "Choose". A kids' jacket has almost the same name and the same size. |
| `stale_ref` | seq 3 | A service notice loads just after the first read and moves every row down, so the first tap is rejected as stale. |
| `disabled_control` | seq 4 | Store drop-off is free, but closed for stocktake. |
| `price_parsing` | seq 4, 5 | Store credit ($105.04) is larger than the real refund ($90.54). The review also shows a crossed-out price, the price paid, tax and a fee. |

## Agent strategy

- Read the screen before every action and use each `{ ref, seq }` once. A stale
  tap pressed nothing, so the agent reads again and decides again.
- Match a button to its item by bounds. The tree is flat and the buttons are
  identical, so the button must sit inside the card with the right name and
  variant. If the card has no button yet, scroll.
- Work in whole cents. On the review screen, check the item, variant,
  destination, drop-off and fee against what was chosen, and check that
  paid + tax - fee equals the refund.
- Press Submit once. If no receipt follows, stop and say so, because a second
  press could file a second return.

## Shifted-ref run

The test copies `screens.json`, adds a banner to all six screens and renumbers
the refs. It also swaps the wanted jacket with the other colour, renames the
item and its colour, and changes every amount, the return code and the date.
The store reopens too, so the right drop-off changes from the parcel locker to
the store.

## Other tests

- 18 cases where the agent must stop, each checking the reason and how many
  times Submit was pressed (0 before the review passes, never more than 1).
- 5 careless shortcuts, such as reusing a ref from the base run or tapping the
  first "Return", to show that the fixture catches them.

`onTap`, `onScroll` and `lateBanner` in `screens.json` drive the simulated
device. The agent never sees them: snapshots carry only the public fields.

All names, orders, prices and codes are made up.
