import assert from "node:assert/strict";
import { test } from "node:test";

import { meteringPointCode } from "./meteringPointCode";

test("the code is the service reference number without leading zeros", () => {
  assert.equal(meteringPointCode("643006655045497648"), "4549764");
  assert.equal(meteringPointCode("643006655047115885"), "4711588");
});
