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

  test("Ruuvi limit alert start and end, with the user's description", () => {
    const ruuvi = { deviceId: "C6D1A71DE3F8", tag: "ruuvi-alert-3" };
    const start = buildMessage(
      event("RUUVI_ALERT_STARTED", { metric: "TEMPERATURE", side: "low", limit: 5, value: 4.62, description: "Tarkista lämmitin" }, ruuvi),
      "Varasto",
    );
    assert.deepEqual(
      { title: start.title, body: start.body, url: start.url, tag: start.tag },
      { title: "Varasto", body: "Lämpötila alle 5,0 °C: 4,6 °C.\nTarkista lämmitin", url: "/statistics/ruuvi/C6D1A71DE3F8", tag: "ruuvi-alert-3" },
    );
    const end = buildMessage(
      event("RUUVI_ALERT_ENDED", { metric: "TEMPERATURE", side: "low", limit: 5, value: 5.7, since: "2026-12-19T18:31:00Z", endedAt: "2026-12-19T20:41:00Z" }, ruuvi),
      "Varasto",
    );
    assert.equal(end.body, "Lämpötila taas yli 5,0 °C (5,7 °C), oli alle 2 h 10 min.");
    const co2 = buildMessage(event("RUUVI_ALERT_STARTED", { metric: "CO2", side: "high", limit: 1200, value: 1350 }, ruuvi), "Olohuone");
    assert.equal(co2.body, "CO₂ yli 1\u00a0200 ppm: 1\u00a0350 ppm.");
  });

  test("Ruuvi offline, combined offline and battery", () => {
    const single = buildMessage(event("RUUVI_OFFLINE", { lastSeenAt: "2026-12-19T12:05:00Z" }, { deviceId: "AA" }), "Sauna");
    assert.equal(single.body, "Ei uusia mittauksia. Viimeisin mittaus klo 14:05.");
    const many = buildMessage(
      event("RUUVI_OFFLINE", { sensors: [{ id: "AA", name: "Sauna" }, { id: "BB", name: "Varasto" }], lastSeenAt: "2026-12-19T12:05:00Z" }, { deviceId: null }),
      "",
    );
    assert.deepEqual({ title: many.title, body: many.body, url: many.url }, {
      title: "2 Ruuvi-anturia lakkasi lähettämästä",
      body: "Sauna, Varasto. Viimeisin mittaus klo 14:05.",
      url: "/statistics/ruuvi",
    });
    const back = buildMessage(event("RUUVI_ONLINE", { lastSeenAt: "2026-12-19T19:21:00Z", backAt: "2026-12-19T20:41:00Z" }, { deviceId: "AA" }), "Sauna");
    assert.equal(back.body, "Mittaukset palasivat, katko 1 h 20 min.");
    const battery = buildMessage(event("RUUVI_BATTERY_LOW", { volts: 2.41 }, { deviceId: "AA" }), "Sauna");
    assert.equal(battery.body, "Paristo vähissä (2,41 V). Vaihda paristo.");
  });
});

test("data source pushes: stopped, reminder and back", () => {
  const facts = (data: Record<string, unknown>, occurredAt: Date) => ({
    type: "DATA_SOURCE_STALE" as const,
    deviceId: null,
    groupKey: null,
    tag: "data-source-RUUVI",
    data: { source: "RUUVI", label: "Ruuvi", logger: "RuuviIngestor", ...data },
    occurredAt,
  });
  const at = new Date("2026-12-20T11:50:00Z"); // 13:50 in Helsinki
  const stale = buildMessage(facts({ lastDataAt: "2026-12-20T11:34:00Z", since: at.toISOString(), reminder: false }, at), "");
  assert.equal(stale.title, "Ruuvi-data ei päivity");
  assert.equal(stale.body, "Uusin data klo 13:34. Tarkista RuuviIngestor.");
  assert.equal(stale.url, "/settings/admin");

  const later = new Date("2026-12-23T12:00:00Z");
  const reminder = buildMessage(facts({ lastDataAt: "2026-12-20T11:34:00Z", since: at.toISOString(), reminder: true }, later), "");
  assert.equal(reminder.title, "Muistutus: ruuvi-data ei päivity");
  assert.equal(reminder.body, "Katko jatkunut 3 vrk. Uusin data 20.12. klo 13:34. Tarkista RuuviIngestor.");

  const back = new Date("2026-12-20T14:54:00Z");
  const recovered = buildMessage(
    facts({ lastDataAt: "2026-12-20T14:53:00Z", since: at.toISOString(), recovered: true, backAt: back.toISOString() }, back),
    "",
  );
  assert.equal(recovered.title, "Ruuvi-data palasi");
  assert.equal(recovered.body, "Katko 3 h 4 min.");
});

test("spot price pushes name the missing prices", () => {
  const at = new Date("2026-12-20T13:05:00Z"); // 15:05 in Helsinki
  const message = buildMessage(
    {
      type: "DATA_SOURCE_STALE",
      deviceId: null,
      groupKey: null,
      tag: "data-source-SPOT_PRICES",
      data: { source: "SPOT_PRICES", label: "Spot-hinnat", logger: "DayAheadPrices", lastDataAt: "2026-12-20T21:45:00Z", reminder: false },
      occurredAt: at,
    },
    "",
  );
  assert.equal(message.title, "Spot-hinnat puuttuvat");
  assert.equal(message.body, "Uusin hinta klo 23:45. Tarkista DayAheadPrices.");
});

test("a solar push shows the production when the readings stopped", () => {
  const at = new Date("2026-06-13T14:20:00Z");
  const message = buildMessage(
    {
      type: "DATA_SOURCE_STALE",
      deviceId: null,
      groupKey: null,
      tag: "data-source-SOLAR",
      data: { source: "SOLAR", label: "Aurinkovoimala", logger: "SofarKTLXLogger", lastDataAt: "2026-06-13T14:03:00Z", lastPower: 560, reminder: false },
      occurredAt: at,
    },
    "",
  );
  assert.equal(message.title, "Aurinkovoimala-data ei päivity");
  assert.equal(message.body, "Uusin data klo 17:03 (tuotto 560 W). Tarkista SofarKTLXLogger.");
});
