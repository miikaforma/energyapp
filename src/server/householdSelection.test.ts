import assert from "node:assert/strict";
import test from "node:test";

import { pickHousehold, readHouseholdCookie } from "./householdSelection";

const households = [{ id: 3, name: "Koti" }, { id: 1, name: "Mökki" }];

test("the cookie picks a household the user can access", () => {
  assert.equal(pickHousehold(households, "1"), 1);
});

test("without a valid cookie the first household is selected", () => {
  assert.equal(pickHousehold(households, undefined), 3);
  assert.equal(pickHousehold(households, "99"), 3);
  assert.equal(pickHousehold(households, "abc"), 3);
  assert.equal(pickHousehold([], "1"), null);
});

test("reads the household cookie among others", () => {
  const headers = new Headers({ cookie: "a=1; energyapp-household=7; next-auth.session-token=x=y" });
  assert.equal(readHouseholdCookie(headers), "7");
  assert.equal(readHouseholdCookie(new Headers()), undefined);
});
