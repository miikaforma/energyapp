import { parseCustomData } from "@energyapp/utils/dbHelpers";

/** A Shelly's own access point hands out addresses in this subnet by default. */
const SHELLY_AP_PREFIX = "192.168.33.";

const parseIPv4 = (value: string) => {
  const parts = value.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^\d{1,3}$/.test(part))) return null;
  const numbers = parts.map(Number);
  return numbers.every((n) => n <= 255) ? numbers : null;
};

export const isPrivateIPv4Address = (value: unknown): value is string => {
  if (typeof value !== "string") return false;
  const ip = parseIPv4(value);
  if (!ip) return false;
  const [first, second] = ip as [number, number, number, number];
  return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
};

/** "10.0.5.40:3002": a private IPv4 address and a port, as ShellyLogger stores for range extender clients. */
const isPrivateAddressWithPort = (value: unknown): value is string => {
  if (typeof value !== "string") return false;
  const match = /^([\d.]+):(\d{1,5})$/.exec(value);
  if (!match) return false;
  const port = Number(match[2]);
  return isPrivateIPv4Address(match[1]) && port >= 1 && port <= 65535;
};

export type ShellyAddressInfo = {
  /** host or host:port to call over HTTP, or null when the device can't be reached. */
  address: string | null;
  /** The Shelly whose range extender forwards the address, when there is one. */
  viaDeviceId: string | null;
  /** On another Shelly's access point, but no forwarded port is known. */
  behindAccessPoint: boolean;
};

/**
 * Where to reach a Shelly: the range extender address ShellyLogger stored
 * (customData.httpAddress) when there is one, else the device's own private IPv4
 * address. An address in a Shelly access point's subnet can't be reached from the LAN.
 */
export const getShellyAddressInfo = (customData: unknown): ShellyAddressInfo => {
  const data = parseCustomData(customData);
  if (isPrivateAddressWithPort(data.httpAddress)) {
    return {
      address: data.httpAddress,
      viaDeviceId: typeof data.viaDeviceId === "string" ? data.viaDeviceId : null,
      behindAccessPoint: false,
    };
  }

  const ipAddress = data.ipAddress;
  if (!isPrivateIPv4Address(ipAddress)) {
    return { address: null, viaDeviceId: null, behindAccessPoint: false };
  }

  if (ipAddress.startsWith(SHELLY_AP_PREFIX)) {
    return { address: null, viaDeviceId: null, behindAccessPoint: true };
  }

  return { address: ipAddress, viaDeviceId: null, behindAccessPoint: false };
};
