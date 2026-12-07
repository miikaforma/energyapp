import assert from "node:assert/strict";
import test from "node:test";
import { findSameDayContract, getContractEndDateUpdates } from "./contractChain";

// Midnight Helsinki time; 1.10. is UTC+3, 5.11. and later UTC+2.
const day = (date: string) => new Date(`${date}T00:00:00${date < "2026-10-25" ? "+03:00" : "+02:00"}`);
const endBefore = (date: string) => new Date(day(date).valueOf() - 1000);

const apply = (
  contracts: Array<{ id: number; start_date: Date; end_date: Date | null }>,
) => {
  const updates = new Map(getContractEndDateUpdates(contracts).map((update) => [update.id, update.end_date]));
  return contracts.map((contract) => ({
    ...contract,
    end_date: updates.has(contract.id) ? updates.get(contract.id)! : contract.end_date,
  }));
};

test("repairs two open-ended contracts (the reported bug)", () => {
  const hybrid = { id: 1, start_date: day("2026-10-01"), end_date: null };
  const spot = { id: 2, start_date: day("2026-11-05"), end_date: null };
  assert.deepEqual(getContractEndDateUpdates([spot, hybrid]), [
    { id: 1, end_date: endBefore("2026-11-05") },
  ]);
});

test("a correct chain needs no updates", () => {
  const contracts = [
    { id: 1, start_date: day("2026-10-01"), end_date: endBefore("2026-11-05") },
    { id: 2, start_date: day("2026-11-05"), end_date: null },
  ];
  assert.deepEqual(getContractEndDateUpdates(contracts), []);
});

test("a contract added in the middle splits the chain", () => {
  const result = apply([
    { id: 1, start_date: day("2026-01-01"), end_date: endBefore("2026-11-05") },
    { id: 2, start_date: day("2026-11-05"), end_date: null },
    { id: 3, start_date: day("2026-06-01"), end_date: null },
  ]);
  assert.deepEqual(result.map((contract) => [contract.id, contract.end_date]), [
    [1, endBefore("2026-06-01")],
    [2, null],
    [3, endBefore("2026-11-05")],
  ]);
});

test("after deleting the newest contract the previous one is open again", () => {
  const result = apply([
    { id: 1, start_date: day("2026-10-01"), end_date: endBefore("2026-11-05") },
  ]);
  assert.equal(result[0]!.end_date, null);
});

test("after deleting a middle contract its neighbours join up", () => {
  const result = apply([
    { id: 1, start_date: day("2026-01-01"), end_date: endBefore("2026-06-01") },
    { id: 3, start_date: day("2026-11-05"), end_date: null },
  ]);
  assert.deepEqual(result.map((contract) => contract.end_date), [endBefore("2026-11-05"), null]);
});

test("end dates with stray milliseconds are corrected", () => {
  const result = apply([
    { id: 1, start_date: day("2026-10-01"), end_date: new Date(endBefore("2026-11-05").valueOf() + 999) },
    { id: 2, start_date: day("2026-11-05"), end_date: null },
  ]);
  assert.deepEqual(result[0]!.end_date, endBefore("2026-11-05"));
});

test("finds another contract starting on the same Helsinki day", () => {
  const contracts = [
    { id: 1, start_date: day("2026-10-01") },
    { id: 2, start_date: day("2026-11-05") },
  ];
  assert.equal(findSameDayContract(contracts, day("2026-11-05"))?.id, 2);
  // 5.11. 10:00 Helsinki is still the same day.
  assert.equal(findSameDayContract(contracts, new Date("2026-11-05T08:00:00Z"))?.id, 2);
  assert.equal(findSameDayContract(contracts, day("2026-11-05"), 2), undefined);
  assert.equal(findSameDayContract(contracts, day("2026-11-06")), undefined);
});
