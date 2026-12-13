// MELCloud HTTP calls for logging in and listing an account's devices.
// Tests replace them with setMelCloudClientForTests.

export const API_URL = "https://app.melcloud.com/Mitsubishi.Wifi.Client";
export const CUSTOM_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0";
const APP_VERSION = "1.31.0.0";

const LOGIN_ERRORS: Record<number, string> = {
  1: "Tarkista sähköpostiosoite ja salasana.",
  2: "Sähköpostiosoite täytyy vahvistaa ennen kirjautumista.",
  3: "Tili on poistettu käytöstä.",
  4: "Sähköpostiosoite täytyy vahvistaa ennen kirjautumista.",
  6: "Tili on tilapäisesti lukittu liian monen epäonnistuneen kirjautumisen vuoksi.",
  8: "Salasana täytyy vaihtaa MELCloudin 'Unohtunut salasana' -toiminnolla.",
};

/** MELCloud refused the email/password (not a network or server error). */
export class MelCloudLoginError extends Error {
  constructor(public readonly errorId: number) {
    super(LOGIN_ERRORS[errorId] ?? `MELCloud hylkäsi kirjautumisen (virhe ${errorId}).`);
  }
}

export type MelCloudDevice = { deviceId: string; name: string };
export type MelCloudClient = {
  login: (email: string, password: string) => Promise<{ token: string; expiresAt: Date }>;
  listDevices: (token: string) => Promise<MelCloudDevice[]>;
};

const realClient: MelCloudClient = {
  async login(email, password) {
    const response = await fetch(`${API_URL}/Login/ClientLogin`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": CUSTOM_USER_AGENT },
      body: JSON.stringify({
        Email: email,
        Password: password,
        Language: 17,
        AppVersion: APP_VERSION,
        Persist: "true",
        CaptchaResponse: null,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`MELCloud login failed: HTTP ${response.status}`);
    const data = (await response.json()) as { ErrorId: number | null; LoginData?: { ContextKey: string; Expiry: string } };
    if (data.ErrorId !== null && data.ErrorId !== undefined) throw new MelCloudLoginError(data.ErrorId);
    if (!data.LoginData?.ContextKey) throw new Error("MELCloud login returned no token");
    return { token: data.LoginData.ContextKey, expiresAt: new Date(data.LoginData.Expiry) };
  },

  async listDevices(token) {
    const response = await fetch(`${API_URL}/User/ListDevices`, {
      headers: { "User-Agent": CUSTOM_USER_AGENT, "X-MitsContextKey": token },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`MELCloud device list failed: HTTP ${response.status}`);
    type Devices = { Devices?: { DeviceID: number; DeviceName: string }[] };
    type Building = { Structure?: Devices & { Floors?: (Devices & { Areas?: Devices[] })[]; Areas?: Devices[] } };
    const buildings = (await response.json()) as Building[];
    // Devices can sit on the building, a floor, an area or an area on a floor.
    const devices = buildings.flatMap(({ Structure: s }) => [
      ...(s?.Devices ?? []),
      ...(s?.Areas ?? []).flatMap((a) => a.Devices ?? []),
      ...(s?.Floors ?? []).flatMap((f) => [...(f.Devices ?? []), ...(f.Areas ?? []).flatMap((a) => a.Devices ?? [])]),
    ]);
    return devices.map((d) => ({ deviceId: String(d.DeviceID), name: d.DeviceName }));
  },
};

let client = realClient;
export const melCloud = () => client;
export const setMelCloudClientForTests = (fake: MelCloudClient | null) => {
  client = fake ?? realClient;
};
