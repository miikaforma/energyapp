import { test } from "node:test";
import assert from "node:assert/strict";
import dayjs from "dayjs";
import { cheapestWindow, currentSlot, groupSlots, priceLevel, toPriceSlots } from "./spotPriceDay";
import { type ISettings } from "@energyapp/shared/interfaces";
import { type PricingContract } from "./contractPrice";

const settings: ISettings = {
  margin: 0.5, addElectricityTax: false, nightTransfer: false, transferDay: 3, transferNight: 1,
  nightStart: 22, nightEnd: 7, showConsumptionEffects: true, showSpot: false, addMarginToShowSpot: false,
  additionalHourInSpotPrices: true,
};

const contract: PricingContract = {
  id: 1, contract_type: 3, start_date: "2026-12-20T12:00:00Z", end_date: null, night_start_hour: 22, night_end_hour: 7,
  day_fee: null, night_fee: null, margin: 0.4, negative_no_tax: true, night_start_hour_transfer: null,
  night_end_hour_transfer: null, day_fee_transfer: 4, night_fee_transfer: 2, tax_fee_transfer: 2.8, tax_percentage: 25.5,
};

const prices = (startIso: string, spots: number[], minutes = 60) =>
  spots.map((price, i) => ({ time: dayjs(startIso).add(i * minutes, "minute").toDate(), price, price_with_tax: price * 1.255 }));

test("each slot uses the contract valid then, otherwise the settings", () => {
  const slots = toPriceSlots(prices("2026-12-20T10:00:00Z", [10, 10, 10]), 60, settings, [contract]);
  assert.deepEqual(slots.map((s) => s.source), ["settings", "settings", "contract"]);
  assert.ok(Math.abs(slots[0]!.full - (12.55 + 0.5 + 3)) < 1e-9);
  // 12:00 UTC is 14:00 Helsinki: day transfer.
  assert.ok(Math.abs(slots[2]!.full - (10 * 1.255 + 0.4 + 4 + 2.8)) < 1e-9);
  assert.equal(toPriceSlots(prices("2026-12-20T10:00:00Z", [10]), 60, settings)[0]!.source, "settings");
});

test("colour steps differ for full and spot prices", () => {
  assert.equal(priceLevel(12, "full").text, "Halpa");
  assert.equal(priceLevel(12, "spot").text, "Kohtuullinen");
  assert.equal(priceLevel(35, "full").text, "Erittäin kallis");
});

test("cheapest window: only unbroken runs that haven't ended", () => {
  const slots = toPriceSlots(prices("2026-12-20T10:00:00Z", [1, 9, 2, 2, 9, 1]), 60, settings);
  const now = dayjs("2026-12-20T10:30:00Z");
  const w = cheapestWindow(slots, 2, 60, "spot", now)!;
  assert.equal(w.start.toISOString(), "2026-12-20T12:00:00.000Z");
  assert.equal(cheapestWindow(slots, 7, 60, "spot", now), undefined);
  assert.equal(currentSlot(slots, now), slots[0]);
});

test("groups: today split at now, tomorrow whole, Helsinki days", () => {
  // 20.12. 21:00 UTC = 23:00 Helsinki; 22:00 UTC = 00:00 on the 21st.
  const slots = toPriceSlots(prices("2026-12-20T20:00:00Z", [1, 2, 3, 4]), 60, settings);
  const groups = groupSlots(slots, dayjs("2026-12-20T21:30:00Z"));
  assert.deepEqual(groups.map((g) => [g.title, g.slots.length]), [
    ["Aiemmin tänään", 1],
    ["Nyt ja myöhemmin tänään", 1],
    ["Huomenna", 2],
  ]);
  assert.equal(groupSlots(slots, dayjs("2026-12-25T12:00:00Z"))[0]!.title, "sunnuntai 20.12.2026");
});

test("the next day's first hour joins the last day", () => {
  // Day 21.12. in Helsinki ends at 21.12. 22:00 UTC; the extra hour is 22:00–23:00 UTC.
  const slots = toPriceSlots(prices("2026-12-21T20:00:00Z", [1, 2, 3]), 60, settings);
  const groups = groupSlots(slots, dayjs("2026-12-20T12:00:00Z"), dayjs("2026-12-21T22:00:00Z"));
  assert.deepEqual(groups.map((g) => [g.title, g.slots.length]), [["Huomenna", 3]]);
  assert.equal(slots[0]!.parts.reduce((a, p) => a + p.value, 0).toFixed(6), slots[0]!.full.toFixed(6));
});
