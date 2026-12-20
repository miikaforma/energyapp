import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { buildMessage, formatDuration, inQuietHours, type EventFacts } from "./texts";

const event = (type: EventFacts["type"], data: Record<string, unknown>, extra: Partial<EventFacts> = {}): EventFacts => ({
  type,
  deviceId: "shelly-1",
  groupKey: null,
  tag: null,
  data,
  occurredAt: new Date("2026-12-19T20:41:00Z"),
  ...extra,
});

describe("notification texts", () => {
  test("a run start and end, with times in Helsinki", () => {
    const start = buildMessage(event("SHELLY_RUN_STARTED", { startedAt: "2026-12-19T20:29:10Z", powerW: 2890 }, { tag: "run-7" }), "Varaaja");
    assert.deepEqual(
      { title: start.title, body: start.body, url: start.url, tag: start.tag },
      { title: "Varaaja", body: "Kulutus alkoi klo 22:29 (2,9 kW).", url: "/consumptions/shelly/device/shelly-1", tag: "run-7" },
    );
    const end = buildMessage(
      event("SHELLY_RUN_ENDED", { startedAt: "2026-12-19T20:29:10Z", endedAt: "2026-12-19T21:41:05Z", energyWh: 3440 }, { groupKey: "group_1", deviceId: null }),
      "Lämminvesivaraaja",
    );
    assert.equal(end.body, "Kulutus loppui klo 23:41, kesti 1 h 12 min, 3,4 kWh.");
    assert.equal(end.url, "/consumptions/shelly/group/group_1");
  });

  test("missing facts are left out", () => {
    assert.equal(buildMessage(event("SHELLY_RUN_STARTED", {}), "Sauna").body, "Kulutus alkoi klo 22:41.");
    assert.equal(buildMessage(event("SHELLY_RUN_ENDED", { energyWh: 450 }), "Sauna").body, "Kulutus loppui klo 22:41, 450 Wh.");
    assert.equal(buildMessage(event("SHELLY_ONLINE", { offlineSince: "2026-12-19T20:34:00Z" }), "Sauna").body, "Yhteys palasi klo 22:41, poissa 7 min.");
  });

  test("spot prices and the Datahub login", () => {
    const prices = buildMessage(event("SPOT_PRICES_PUBLISHED", { date: "2026-12-20", average: 5.123, min: 0.5, max: 12 }, { deviceId: null }), "");
    assert.equal(prices.title, "20.12.2026 – hinnat julkaistu");
    assert.equal(prices.body, "Keskihinta: 5,12 c/kWh\nAlin hinta: 0,50 c/kWh\nKorkein hinta: 12,00 c/kWh");
    assert.equal(prices.tag, "spot-prices-2026-12-20");
    const login = buildMessage(event("DATAHUB_LOGIN_REQUIRED", {}, { deviceId: null }), "Miika");
    assert.equal(login.url, "/settings/admin");
    assert.match(login.body, /Tilin Miika kirjautuminen on vanhentunut/);
    const reminder = buildMessage(
      { ...event("DATAHUB_LOGIN_REQUIRED", { reminder: true, since: "2026-12-17T20:00:00Z" }, { deviceId: null }) },
      "Miika",
    );
    assert.match(reminder.title, /^Muistutus/);
    assert.match(reminder.body, /Tilin Miika kirjautuminen on ollut vanhentuneena 2 vrk/);
  });

  test("durations", () => {
    assert.equal(formatDuration(20_000), "alle minuutin");
    assert.equal(formatDuration(45 * 60_000), "45 min");
    assert.equal(formatDuration(2 * 3_600_000), "2 h");
  });

  test("quiet hours, also across midnight", () => {
    const at = (time: string) => new Date(`2026-12-19T${time}:00+02:00`);
    assert.equal(inQuietHours("22:00", "07:00", at("23:30")), true);
    assert.equal(inQuietHours("22:00", "07:00", at("06:59")), true);
    assert.equal(inQuietHours("22:00", "07:00", at("07:00")), false);
    assert.equal(inQuietHours("12:00", "13:00", at("12:30")), true);
    assert.equal(inQuietHours(null, null, at("12:30")), false);
  });
});
