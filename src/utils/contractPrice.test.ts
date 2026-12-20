import assert from "node:assert/strict";
import test from "node:test";
import { calculateContractPrice, calculateSettingsPrice, contractPriceParts, CONTRACT_TYPE, findContractAt, isNightHour, settingsPriceParts, type PricingContract } from "./contractPrice";

const baseContract: PricingContract = {
  id: 1,
  contract_type: CONTRACT_TYPE.SPOT,
  start_date: new Date("2026-01-01T00:00:00+02:00"),
  end_date: null,
  night_start_hour: 22,
  night_end_hour: 7,
  day_fee: 10,
  night_fee: 8,
  margin: 0.5,
  negative_no_tax: false,
  night_start_hour_transfer: 22,
  night_end_hour_transfer: 7,
  day_fee_transfer: 3,
  night_fee_transfer: 1.5,
  tax_fee_transfer: 2.83,
  tax_percentage: 25.5,
};

// Helsinki is UTC+2 in December.
const helsinki = (time: string) => Date.parse(`${time}+02:00`);
const close = (actual: number, expected: number) =>
  assert.ok(Math.abs(actual - expected) < 1e-9, `${actual} !== ${expected}`);

test("night hours wrap past midnight or stay within a day", () => {
  assert.equal(isNightHour(22, 22, 7), true);
  assert.equal(isNightHour(6, 22, 7), true);
  assert.equal(isNightHour(7, 22, 7), false);
  assert.equal(isNightHour(21, 22, 7), false);
  assert.equal(isNightHour(0, 0, 6), true);
  assert.equal(isNightHour(6, 0, 6), false);
  assert.equal(isNightHour(3, 5, 5), false);
});

test("spot contract: spot with VAT + margin + transfer + electricity tax", () => {
  const day = helsinki("2026-12-08T12:00:00");
  close(calculateContractPrice(4, day, baseContract), 4 * 1.255 + 0.5 + 3 + 2.83);
  const night = helsinki("2026-12-08T23:00:00");
  close(calculateContractPrice(4, night, baseContract), 4 * 1.255 + 0.5 + 1.5 + 2.83);
});

test("negative spot price gets VAT unless negative_no_tax is set", () => {
  const time = helsinki("2026-12-08T12:00:00");
  close(calculateContractPrice(-2, time, baseContract), -2 * 1.255 + 0.5 + 3 + 2.83);
  close(
    calculateContractPrice(-2, time, { ...baseContract, negative_no_tax: true }),
    -2 + 0.5 + 3 + 2.83,
  );
});

test("fixed, hybrid and no contract use spot with VAT but no margin", () => {
  for (const contract_type of [CONTRACT_TYPE.FIXED, CONTRACT_TYPE.HYBRID, CONTRACT_TYPE.NONE]) {
    const contract = { ...baseContract, contract_type };
    close(calculateContractPrice(4, helsinki("2026-12-08T12:00:00"), contract), 4 * 1.255 + 3 + 2.83);
    close(calculateContractPrice(4, helsinki("2026-12-08T03:00:00"), contract), 4 * 1.255 + 1.5 + 2.83);
  }
});

test("price follows the spot price for a hybrid contract", () => {
  const contract = { ...baseContract, contract_type: CONTRACT_TYPE.HYBRID };
  const time = helsinki("2026-12-08T12:00:00");
  assert.notEqual(calculateContractPrice(2, time, contract), calculateContractPrice(8, time, contract));
});

test("transfer uses its own night hours, falling back to energy night hours", () => {
  const contract = {
    ...baseContract,
    night_start_hour: 22,
    night_end_hour: 7,
    night_start_hour_transfer: 23,
    night_end_hour_transfer: 6,
  };
  // 22:30: energy night, transfer still day.
  close(calculateContractPrice(0, helsinki("2026-12-08T22:30:00"), contract), 0.5 + 3 + 2.83);
  const fallback = { ...contract, night_start_hour_transfer: null, night_end_hour_transfer: null };
  close(calculateContractPrice(0, helsinki("2026-12-08T22:30:00"), fallback), 0.5 + 1.5 + 2.83);
});

test("uses the contract valid at each time when a contract changes at midnight", () => {
  const oldContract = {
    ...baseContract,
    id: 1,
    end_date: new Date(helsinki("2026-12-08T23:59:59")),
  };
  const newContract = {
    ...baseContract,
    id: 2,
    start_date: new Date(helsinki("2026-12-09T00:00:00")),
  };
  const contracts = [newContract, oldContract];
  assert.equal(findContractAt(contracts, helsinki("2026-12-08T23:45:00"))?.id, 1);
  assert.equal(findContractAt(contracts, helsinki("2026-12-09T00:00:00"))?.id, 2);
  assert.equal(findContractAt([newContract], helsinki("2026-12-08T23:45:00")), undefined);
});

const sum = (parts: { value: number }[]) => parts.reduce((a, p) => a + p.value, 0);

test("price parts add up to the contract price, with the night transfer at night", () => {
  for (const time of [helsinki("2026-12-08T12:00:00"), helsinki("2026-12-08T23:00:00")]) {
    for (const contract of [baseContract, { ...baseContract, contract_type: CONTRACT_TYPE.FIXED }, { ...baseContract, negative_no_tax: true }]) {
      for (const spot of [4, -1]) close(sum(contractPriceParts(spot, time, contract)), calculateContractPrice(spot, time, contract));
    }
  }
  const night = contractPriceParts(4, helsinki("2026-12-08T23:00:00"), baseContract);
  assert.deepEqual(night.map((p) => p.label), ["Spot (alv 0 %)", "ALV 25,5 %", "Marginaali", "Siirto (yö)", "Sähkövero"]);
  assert.equal(contractPriceParts(4, helsinki("2026-12-08T12:00:00"), { ...baseContract, contract_type: CONTRACT_TYPE.FIXED }).some((p) => p.label === "Marginaali"), false);
});

test("price parts add up to the settings price", () => {
  const settings = {
    margin: 0.59, addElectricityTax: true, nightTransfer: true, transferDay: 2.95, transferNight: 1.5,
    nightStart: 22, nightEnd: 7, showConsumptionEffects: true, showSpot: false, addMarginToShowSpot: false,
    additionalHourInSpotPrices: true,
  };
  for (const time of [helsinki("2026-12-08T12:00:00"), helsinki("2026-12-08T23:00:00")]) {
    close(sum(settingsPriceParts(4, 4 * 1.255, time, settings)), calculateSettingsPrice(4 * 1.255, time, settings));
    close(sum(settingsPriceParts(4, 4 * 1.255, time, { ...settings, margin: 0, addElectricityTax: false })),
      calculateSettingsPrice(4 * 1.255, time, { ...settings, margin: 0, addElectricityTax: false }));
  }
});
