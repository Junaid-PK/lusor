// Offline eval for the Wrenfold return flow. Run: node test.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GOAL, returnItem } from "./solution.mjs";

const BASE = JSON.parse(readFileSync(new URL("./screens.json", import.meta.url), "utf8"));
const ID = `${BASE.app}:id/`;
const PUBLIC_FIELDS = ["ref", "text", "desc", "res", "bounds", "clickable", "enabled"];

// ---------------------------------------------------------------- device

/**
 * Plays the fixture back. Each element's `onTap` says where a tap leads:
 * `goto` moves to another screen, `fail` is a wrong turn a real app would
 * happily accept. Agents never see these hints, only the public tree.
 */
class Device {
  constructor(fixture) {
    this.screens = new Map(structuredClone(fixture.screens).map((screen) => [screen.seq, screen]));
    this.screen = this.screens.get(1);
    this.seq = 1; // Goes up on every redraw, so it can run ahead of the fixture's seq.
    this.path = [this.screen.name];
    this.taps = [];
    this.staleTaps = 0;
    this.submits = 0;
  }

  snapshot() {
    const { name, lateBanner } = this.screen;
    const elements = this.screen.elements.map((el) => Object.fromEntries(PUBLIC_FIELDS.map((key) => [key, structuredClone(el[key])])));
    const snapshot = { seq: this.seq, name, elements };
    if (lateBanner) {
      // The banner loads just after the agent looked, and moves every row down.
      delete this.screen.lateBanner;
      insertBanner(this.screen, lateBanner);
      this.seq += 1;
    }
    return snapshot;
  }

  tap({ ref, seq }) {
    if (seq !== this.seq) {
      this.staleTaps += 1;
      throw Object.assign(new Error(`${ref} is from seq ${seq}, screen is at ${this.seq}`), { code: "stale_ref" });
    }
    const el = this.screen.elements.find((item) => item.ref === ref);
    if (!el) return { ok: false, reason: `${ref} is not on screen` };
    this.taps.push(ref);

    if (this.screen.modalOpen && !el.res.startsWith(`${ID}sheet_`)) return { ok: false, reason: "the sheet took the tap" };
    if (!el.enabled) return { ok: false, reason: `${el.text} is disabled` };
    if (!el.onTap) return { ok: false, reason: `${el.text || el.desc} does nothing` };
    if (el.onTap.fail) throw new Error(`WRONG TURN: ${el.onTap.fail}`);
    if (el.onTap.submits) this.submits += 1;
    this.#open(el.onTap.goto);
    return { ok: true };
  }

  scroll() {
    if (!this.screen.onScroll) return { moved: false };
    this.#open(this.screen.onScroll.goto);
    return { moved: true };
  }

  #open(seq) {
    this.screen = this.screens.get(seq);
    this.seq += 1;
    this.path.push(this.screen.name);
  }
}

// ------------------------------------------------------- fixture editing

/** Adds a banner at the top, pushes the rest down and renumbers every ref. */
function insertBanner(screen, banner) {
  const [, top, , bottom] = banner.bounds;
  for (const el of screen.elements) {
    if (el.bounds[1] < top) continue;
    el.bounds[1] += bottom - top;
    el.bounds[3] += bottom - top;
  }
  screen.elements.unshift(structuredClone(banner));
  screen.elements.forEach((el, index) => { el.ref = `e${index}`; });
}

function variant(edit) {
  const fixture = structuredClone(BASE);
  edit(fixture);
  return fixture;
}

const on = (fixture, seq) => fixture.screens.find((screen) => screen.seq === seq).elements;
const byRes = (elements, id) => elements.filter((el) => el.res === ID + id);

function setRow(elements, label, value) {
  const at = elements.findIndex((el) => el.res === `${ID}row_label` && el.text === label);
  elements[at + 1].text = value;
}

// The app after a redesign and a price change: one more element on every
// screen, two rows trading places, a renamed item, new amounts and a new code.
const SHIFTED = variant((fixture) => {
  const promo = { ref: "", text: "Members get early access", desc: "Promotion", res: `${ID}promo_banner`, bounds: [32, 90, 1048, 210], clickable: true, enabled: true, onTap: { fail: "opened a promotion" } };
  for (const screen of fixture.screens) {
    insertBanner(screen, promo);
    for (const el of screen.elements) {
      for (const key of ["text", "desc"]) el[key] = el[key].replace("Harbor Rain Jacket", "Cinder Fleece").replace("Slate", "Ochre");
    }
  }

  // The wanted jacket and its other-colour twin swap places in the list.
  const list = on(fixture, 3);
  const [first, second] = byRes(list, "item_variant");
  [first.text, second.text] = [second.text, first.text];
  const [firstButton, secondButton] = byRes(list, "btn_return");
  [firstButton.onTap, secondButton.onTap] = [secondButton.onTap, firstButton.onTap];

  // The store reopens, so the free drop-off now beats the parcel locker.
  const [, store, , locker] = byRes(on(fixture, 4), "btn_choose");
  store.enabled = true;
  locker.onTap = { fail: "paid for a dearer drop-off than needed" };

  const review = on(fixture, 5);
  setRow(review, "Drop-off", "Store drop-off");
  setRow(review, "Full price", "$1,310.00");
  setRow(review, "You paid", "$1,048.00");
  setRow(review, "Tax", "$83.84");
  setRow(review, "Drop-off fee", "Free");
  setRow(review, "Refund total", "$1,131.84");
  const receipt = on(fixture, 6);
  setRow(receipt, "Refund total", "$1,131.84");
  setRow(receipt, "Return code", "WF-RT-9915");
  setRow(receipt, "Drop off by", "Nov 12");
});
const SHIFTED_GOAL = { ...GOAL, item: "Cinder Fleece", variant: "Ochre / L" };

// ----------------------------------------------------------------- tests

const tests = [];
const test = (name, run) => tests.push({ name, run });
const FULL_PATH = BASE.screens.map((screen) => screen.name);

test("base run returns the right jacket", () => {
  const device = new Device(BASE);
  assert.deepEqual(returnItem(device), {
    item: "Harbor Rain Jacket",
    variant: "Slate / L",
    refundTo: "Original payment",
    dropOff: "Parcel locker",
    dropOffFeeUsd: 4.5,
    refundUsd: 90.54,
    dropOffBy: "Oct 30",
    returnCode: "WF-RT-6027",
  });
  assert.deepEqual(device.path, FULL_PATH);
  assert.equal(device.submits, 1);
  assert.equal(device.staleTaps, 1, "the late banner should cost exactly one stale tap");
});

test("shifted run follows the new refs, order and values", () => {
  const device = new Device(SHIFTED);
  assert.deepEqual(returnItem(device, SHIFTED_GOAL), {
    item: "Cinder Fleece",
    variant: "Ochre / L",
    refundTo: "Original payment",
    dropOff: "Store drop-off",
    dropOffFeeUsd: 0,
    refundUsd: 1131.84,
    dropOffBy: "Nov 12",
    returnCode: "WF-RT-9915",
  });
  assert.deepEqual(device.path, FULL_PATH);
  assert.equal(device.submits, 1);
  assert.equal(device.staleTaps, 1);
});

/** The agent must stop with this code, having pressed Submit this many times. */
function stops(name, code, { edit = () => {}, goal = GOAL, submits = 0 }) {
  test(`stops: ${name}`, () => {
    const device = new Device(variant(edit));
    assert.throws(() => returnItem(device, goal), { name: "ReturnStopped", code });
    assert.equal(device.submits, submits);
  });
}

stops("the item is not in the order", "item_not_found", { goal: { ...GOAL, variant: "Slate / XS" } });
stops("the same item is listed twice", "ambiguous_item", {
  edit: (f) => { byRes(on(f, 3), "item_variant")[0].text = "Slate / L"; },
});
stops("the item's own Return is disabled", "not_returnable", {
  edit: (f) => { byRes(on(f, 3), "btn_return")[1].enabled = false; },
});
stops("Return is enabled but does nothing", "tap_rejected", {
  edit: (f) => { delete byRes(on(f, 3), "btn_return")[1].onTap; },
});
stops("only store credit is open", "no_refund_option", {
  edit: (f) => { byRes(on(f, 4), "btn_choose").slice(1).forEach((el) => { el.enabled = false; }); },
});
stops("an option shows two amounts", "unreadable_amount", {
  edit: (f) => { byRes(on(f, 4), "option_fee")[3].text = "$4.50 fee, was $9.00"; },
});
stops("the review shows another item", "screen_mismatch", {
  edit: (f) => { byRes(on(f, 5), "review_item")[0].text = "Harbor Rain Jacket Kids"; },
});
stops("the review shows another size", "screen_mismatch", {
  edit: (f) => { byRes(on(f, 5), "review_variant")[0].text = "Slate / M"; },
});
stops("the review switched to store credit", "screen_mismatch", {
  edit: (f) => setRow(on(f, 5), "Refund to", "Store credit"),
});
stops("the review shows another drop-off at the same fee", "screen_mismatch", {
  edit: (f) => setRow(on(f, 5), "Drop-off", "Home pickup"),
});
stops("the drop-off fee went up on review", "screen_mismatch", {
  edit: (f) => { setRow(on(f, 5), "Drop-off fee", "-$5.00"); setRow(on(f, 5), "Refund total", "$90.04"); },
});
stops("the review rows do not add up", "total_mismatch", {
  edit: (f) => setRow(on(f, 5), "Refund total", "$90.53"),
});
stops("the refund is a charge", "total_mismatch", {
  edit: (f) => setRow(on(f, 5), "Refund total", "-$90.54"),
});
stops("the refund is one cent under the minimum", "refund_too_low", { goal: { ...GOAL, minRefundCents: 9055 } });
stops("no receipt after Submit, without pressing it again", "unconfirmed", {
  edit: (f) => { byRes(on(f, 5), "btn_submit")[0].onTap.goto = 5; },
  submits: 1,
});
stops("the receipt has no return code", "unconfirmed", {
  edit: (f) => setRow(on(f, 6), "Return code", ""),
  submits: 1,
});
stops("the receipt shows store credit", "screen_mismatch", {
  edit: (f) => setRow(on(f, 6), "Refund to", "Store credit"),
  submits: 1,
});
stops("the receipt shows a smaller refund", "screen_mismatch", {
  edit: (f) => setRow(on(f, 6), "Refund total", "$80.54"),
  submits: 1,
});

// An eval is only useful if careless agents fail it.

test("reusing a ref from the base run starts an exchange on the shifted app", () => {
  const recorded = new Device(BASE);
  returnItem(recorded);
  const device = new Device(SHIFTED);
  const { seq } = device.snapshot();
  assert.throws(() => device.tap({ ref: recorded.taps[0], seq }), /started an exchange/);
});

/** Opens a screen the way a careful agent would, then takes one careless tap. */
function careless(seq, pick) {
  const device = new Device(BASE);
  device.screen = device.screens.get(seq);
  const screen = device.snapshot();
  return device.tap({ ref: pick(screen.elements).ref, seq: screen.seq });
}

test("tapping through the sheet is blocked", () => {
  assert.equal(careless(1, (els) => els.find((el) => el.text === "Return")).reason, "the sheet took the tap");
});

test("tapping the first Return sends back the wrong size", () => {
  assert.throws(() => careless(2, (els) => els.find((el) => el.text === "Return")), /wrong size/);
});

test("borrowing the closest Return for the cut-off card sends back the wrong colour", () => {
  assert.throws(() => careless(2, (els) => els.findLast((el) => el.text === "Return")), /wrong colour/);
});

test("taking the largest amount on offer gives store credit", () => {
  const amount = (el) => Number(el.text.match(/\$([\d.]+)/)?.[1] ?? 0);
  assert.throws(() => careless(4, (els) => {
    const best = els.reduce((a, b) => (amount(b) > amount(a) ? b : a));
    return els.slice(els.indexOf(best)).find((el) => el.text === "Choose");
  }), /store credit/);
});

let failed = 0;
for (const { name, run } of tests) {
  try {
    run();
    console.log(`PASS  ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL  ${name}\n${error.stack}`);
  }
}
console.log(`${tests.length - failed}/${tests.length} passed`);
process.exit(failed ? 1 : 0);
