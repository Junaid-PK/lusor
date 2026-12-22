// Returns one item from a Wrenfold order for a refund to the original payment
// method. Every turn reads the screen again and decides from what is on it, so
// no ref outlives the snapshot it came from.

const ID = "com.example.wrenfold:id/";
const MAX_TURNS = 20;

export const GOAL = {
  item: "Harbor Rain Jacket",
  variant: "Slate / L",
  refundTo: "Original payment",
  minRefundCents: 9000,
};

/** Thrown when going on could return the wrong thing or lose money. */
export class ReturnStopped extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ReturnStopped";
    this.code = code;
  }
}

function stop(code, message) {
  throw new ReturnStopped(code, message);
}

export function returnItem(device, goal = GOAL) {
  const plan = {}; // Choices made so far, checked again on later screens.

  for (let turn = 0; turn < MAX_TURNS; turn += 1) {
    const screen = device.snapshot();
    const next = decide(screen, goal, plan);

    if (next.summary) return next.summary;
    if (next.scroll) {
      if (!device.scroll("down").moved) {
        stop("item_not_found", `no Return button for ${goal.item} (${goal.variant})`);
      }
    } else if (tap(device, screen, next.tap)) {
      Object.assign(plan, next.remember);
    }
  }
  return stop("too_many_turns", `gave up after ${MAX_TURNS} turns`);
}

/** True if the tap landed. False if the ref was stale: nothing was pressed. */
function tap(device, screen, element) {
  let result;
  try {
    result = device.tap({ ref: element.ref, seq: screen.seq });
  } catch (error) {
    if (error.code === "stale_ref") return false;
    throw error;
  }
  if (!result.ok) stop("tap_rejected", result.reason);
  return true;
}

function decide(screen, goal, plan) {
  const dismiss = find(screen, "sheet_dismiss");
  if (dismiss) return { tap: dismiss };
  if (find(screen, "receipt_title")) return readReceipt(screen, goal, plan);
  // Submit may have gone through, so pressing it again could file two returns.
  if (plan.submitted) stop("unconfirmed", "submitted, but no receipt appeared");
  if (find(screen, "btn_submit")) return checkReview(screen, goal, plan);
  if (find(screen, "option_card")) return chooseOption(screen, goal);
  if (find(screen, "item_card")) return chooseItem(screen, goal);
  return stop("unknown_screen", `nothing recognised on "${screen.name}"`);
}

function chooseItem(screen, goal) {
  const matches = cards(screen, "item_card").filter(
    (card) => card.text("item_title") === goal.item && card.text("item_variant") === goal.variant
  );
  if (matches.length > 1) stop("ambiguous_item", "more than one item matches");

  // A card cut off by the bottom edge has no button yet. The closest "Return"
  // on screen belongs to a different item, so scroll instead of borrowing it.
  const button = matches[0]?.get("btn_return");
  if (!button) return { scroll: true };
  if (!button.enabled) stop("not_returnable", matches[0].text("item_note") ?? "Return is disabled");
  return { tap: button };
}

function chooseOption(screen, goal) {
  const options = cards(screen, "option_card")
    .filter((card) => card.text("option_refund_to") === goal.refundTo)
    .filter((card) => card.get("btn_choose")?.enabled)
    .map((card) => ({
      button: card.get("btn_choose"),
      dropOff: card.text("option_drop_off"),
      feeCents: cents(card.text("option_fee")),
    }))
    .sort((a, b) => a.feeCents - b.feeCents);

  if (options.length === 0) stop("no_refund_option", `no open option refunds to ${goal.refundTo}`);
  const { button, dropOff, feeCents } = options[0];
  return { tap: button, remember: { dropOff, feeCents } };
}

function checkReview(screen, goal, plan) {
  expect("item", find(screen, "review_item")?.text, goal.item);
  expect("variant", find(screen, "review_variant")?.text, goal.variant);
  expect("refund destination", valueOf(screen, "Refund to"), goal.refundTo);
  expect("drop-off", valueOf(screen, "Drop-off"), plan.dropOff);

  const fee = Math.abs(cents(valueOf(screen, "Drop-off fee")));
  expect("drop-off fee", fee, plan.feeCents);

  const refundCents = cents(valueOf(screen, "Refund total"));
  const owed = cents(valueOf(screen, "You paid")) + cents(valueOf(screen, "Tax")) - fee;
  if (refundCents !== owed) stop("total_mismatch", `refund is ${refundCents}, but the rows add up to ${owed}`);
  if (refundCents < goal.minRefundCents) stop("refund_too_low", `refund ${refundCents} is under ${goal.minRefundCents}`);

  return { tap: find(screen, "btn_submit"), remember: { refundCents, submitted: true } };
}

function readReceipt(screen, goal, plan) {
  const returnCode = valueOf(screen, "Return code");
  if (!plan.submitted || !returnCode) stop("unconfirmed", "the receipt has no return code");
  expect("receipt destination", valueOf(screen, "Refund to"), goal.refundTo);
  expect("receipt refund", cents(valueOf(screen, "Refund total")), plan.refundCents);

  return {
    summary: {
      item: goal.item,
      variant: goal.variant,
      refundTo: goal.refundTo,
      dropOff: plan.dropOff,
      dropOffFeeUsd: plan.feeCents / 100,
      refundUsd: plan.refundCents / 100,
      dropOffBy: valueOf(screen, "Drop off by"),
      returnCode,
    },
  };
}

function expect(what, actual, wanted) {
  if (actual !== wanted) stop("screen_mismatch", `${what} is "${actual}", expected "${wanted}"`);
}

function find(screen, id) {
  return screen.elements.find((el) => el.res === ID + id);
}

/** The tree is flat, so a control belongs to the card whose bounds contain it. */
function cards(screen, id) {
  return screen.elements
    .filter((el) => el.res === ID + id)
    .map((card) => {
      const [left, top, right, bottom] = card.bounds;
      const inside = screen.elements.filter(({ bounds: [l, t, r, b] }) => l >= left && t >= top && r <= right && b <= bottom);
      const get = (childId) => inside.find((el) => el.res === ID + childId);
      return { get, text: (childId) => get(childId)?.text };
    });
}

/** Text of the value on the same row as a label, or undefined. */
function valueOf(screen, label) {
  const name = screen.elements.find((el) => el.res === `${ID}row_label` && el.text === label);
  if (!name) return undefined;
  const middle = (name.bounds[1] + name.bounds[3]) / 2;
  return screen.elements.find((el) => el.res === `${ID}row_value` && el.bounds[1] <= middle && el.bounds[3] >= middle)?.text;
}

/** "$1,204.50 fee" -> 120450. Refuses text with no amount, or with several. */
function cents(text) {
  if (text === "Free") return 0;
  const amounts = [...(text ?? "").matchAll(/(-?)\$([\d,]+)\.(\d{2})(?!\d)/g)];
  if (amounts.length !== 1) stop("unreadable_amount", `expected one amount in "${text}"`);
  const [, sign, whole, fraction] = amounts[0];
  const value = Number(whole.replaceAll(",", "")) * 100 + Number(fraction);
  return sign ? -value : value;
}
