import assert from "node:assert/strict";
import test from "node:test";

import { canAssignRole, canRemoveMember, removesLastOwner } from "./householdRules";

test("an OWNER can give any role", () => {
  assert.equal(canAssignRole("OWNER", null, "OWNER"), true);
  assert.equal(canAssignRole("OWNER", "ADMIN", "VIEWER"), true);
});

test("an ADMIN can only add and change MEMBERs and VIEWERs", () => {
  assert.equal(canAssignRole("ADMIN", null, "MEMBER"), true);
  assert.equal(canAssignRole("ADMIN", "VIEWER", "MEMBER"), true);
  assert.equal(canAssignRole("ADMIN", null, "ADMIN"), false);
  assert.equal(canAssignRole("ADMIN", "MEMBER", "ADMIN"), false);
  assert.equal(canAssignRole("ADMIN", "OWNER", "MEMBER"), false);
  assert.equal(canAssignRole("ADMIN", "ADMIN", "VIEWER"), false);
});

test("MEMBERs, VIEWERs and outsiders can't change roles", () => {
  for (const actor of ["MEMBER", "VIEWER", null] as const) {
    assert.equal(canAssignRole(actor, null, "VIEWER"), false);
  }
});

test("removing members", () => {
  assert.equal(canRemoveMember("OWNER", "ADMIN", false), true);
  assert.equal(canRemoveMember("ADMIN", "MEMBER", false), true);
  assert.equal(canRemoveMember("ADMIN", "ADMIN", false), false);
  assert.equal(canRemoveMember("ADMIN", "OWNER", false), false);
  assert.equal(canRemoveMember("MEMBER", "VIEWER", false), false);
  // Anyone may leave.
  assert.equal(canRemoveMember("VIEWER", "VIEWER", true), true);
});

test("the last OWNER can't be removed or demoted", () => {
  assert.equal(removesLastOwner(1, "OWNER", null), true);
  assert.equal(removesLastOwner(1, "OWNER", "ADMIN"), true);
  assert.equal(removesLastOwner(2, "OWNER", "ADMIN"), false);
  assert.equal(removesLastOwner(1, "OWNER", "OWNER"), false);
  assert.equal(removesLastOwner(1, "ADMIN", null), false);
});
