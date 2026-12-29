import { test } from "node:test";
import assert from "node:assert/strict";
import { getShellyAddressInfo, isPrivateIPv4Address } from "./shellyAddress";

test("uses the device's own private address", () => {
  assert.deepEqual(getShellyAddressInfo({ ipAddress: "10.0.5.41" }), {
    address: "10.0.5.41",
    viaDeviceId: null,
    behindAccessPoint: false,
  });
});

test("prefers the range extender address", () => {
  assert.deepEqual(
    getShellyAddressInfo({ ipAddress: "192.168.33.2", httpAddress: "10.0.5.40:3002", viaDeviceId: "shellyplus1pm-a" }),
    { address: "10.0.5.40:3002", viaDeviceId: "shellyplus1pm-a", behindAccessPoint: false },
  );
});

test("an access point address without a forwarded port can't be reached", () => {
  assert.deepEqual(getShellyAddressInfo({ ipAddress: "192.168.33.2" }), {
    address: null,
    viaDeviceId: null,
    behindAccessPoint: true,
  });
});

test("rejects public, malformed and missing addresses", () => {
  for (const customData of [
    null,
    {},
    { ipAddress: "8.8.8.8" },
    { ipAddress: "10.0.5" },
    { ipAddress: "10.0.5.400" },
    { httpAddress: "8.8.8.8:3002" },
    { httpAddress: "10.0.5.40:0" },
    { httpAddress: "10.0.5.40:70000" },
    { httpAddress: "evil.example:80" },
  ]) {
    assert.equal(getShellyAddressInfo(customData).address, null, JSON.stringify(customData));
  }
});

test("private ranges", () => {
  assert.ok(isPrivateIPv4Address("172.16.0.1"));
  assert.ok(isPrivateIPv4Address("192.168.1.10"));
  assert.ok(!isPrivateIPv4Address("172.32.0.1"));
  assert.ok(!isPrivateIPv4Address("192.169.0.1"));
});
