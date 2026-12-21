import dayjs, { type Dayjs } from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import "dayjs/locale/fi";
import { type ISettings, type PriceThresholds } from "@energyapp/shared/interfaces";
import { calculateContractPrice, calculateSettingsPrice, contractPriceParts, findContractAt, settingsPriceParts, type PricePart, type PricingContract } from "./contractPrice";

dayjs.extend(utc);
dayjs.extend(timezone);

// The spot price day view (Tunti / 15 min): price slots, colours, cheapest
// runs and the list groups.

/** One price slot. `full` is the electricity price, `spot` the spot price with VAT (c/kWh). */
export type PriceSlot = {
  time: Dayjs;
  end: Dayjs;
  spot: number;
  full: number;
  /** Where `full` came from: the contract valid then, or the browser's own settings. */
  source: "contract" | "settings";
  /** Spot price without VAT, c/kWh. */
  spotNoVat: number;
  /** The parts of `full` (spot without VAT, VAT, margin, transfer, tax). */
  parts: PricePart[];
};

/** Which price the day view shows. */
export type PriceView = "full" | "spot";

export type RawSpotPrice = { time?: Dayjs | Date | string | null; price: number; price_with_tax: number };

/**
 * Prices → slots. Each slot uses the contract valid at its time (when
 * `contracts` is given), otherwise the settings, so `full` is always a full
 * price, never a mix with bare spot.
 */
export const toPriceSlots = (
  prices: RawSpotPrice[],
  minutes: number,
  settings: ISettings,
  contracts?: PricingContract[],
): PriceSlot[] =>
  prices.flatMap((p) => {
    if (!p.time) return [];
    const time = dayjs(p.time);
    const ts = time.valueOf();
    const contract = contracts ? findContractAt(contracts, ts) : undefined;
    return [
      {
        time,
        end: time.add(minutes, "minute"),
        spot: p.price_with_tax,
        full: contract ? calculateContractPrice(p.price, ts, contract) : calculateSettingsPrice(p.price_with_tax, ts, settings),
        source: contract ? "contract" : "settings",
        spotNoVat: p.price,
        parts: contract ? contractPriceParts(p.price, ts, contract) : settingsPriceParts(p.price, p.price_with_tax, ts, settings),
      },
    ];
  });

export const slotValue = (slot: PriceSlot, view: PriceView) => (view === "full" ? slot.full : slot.spot);

/** Colour steps: the old "Sähkön hinta" column for full prices, the "Spot-hinta" column for spot. */
export const DEFAULT_PRICE_THRESHOLDS: PriceThresholds = { full: [15, 20, 30], spot: [10, 15, 20] };

/** The colour and word for a price; `thresholds` from the user's settings. */
export const priceLevel = (value: number, view: PriceView, thresholds: PriceThresholds = DEFAULT_PRICE_THRESHOLDS) => {
  const [cheap, fair, high] = thresholds[view];
  if (value < cheap) return { color: "#22c55e", text: "Halpa" };
  if (value < fair) return { color: "#eab308", text: "Kohtuullinen" };
  if (value < high) return { color: "#f97316", text: "Kallis" };
  return { color: "#ef4444", text: "Erittäin kallis" };
};

export const formatPrice = (value: number, decimals = 2) =>
  value.toLocaleString("fi-FI", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

export const currentSlot = (slots: PriceSlot[], now: Dayjs) =>
  slots.find((s) => !now.isBefore(s.time) && now.isBefore(s.end));

export const average = (slots: PriceSlot[], view: PriceView) =>
  slots.length === 0 ? undefined : slots.reduce((a, s) => a + slotValue(s, view), 0) / slots.length;

export const cheapest = (slots: PriceSlot[], view: PriceView) =>
  slots.reduce<PriceSlot | undefined>((a, s) => (!a || slotValue(s, view) < slotValue(a, view) ? s : a), undefined);

export const mostExpensive = (slots: PriceSlot[], view: PriceView) =>
  slots.reduce<PriceSlot | undefined>((a, s) => (!a || slotValue(s, view) > slotValue(a, view) ? s : a), undefined);

/** The cheapest unbroken run of `hours` that hasn't ended yet, by average price. */
export const cheapestWindow = (slots: PriceSlot[], hours: number, minutes: number, view: PriceView, now: Dayjs) => {
  const future = slots.filter((s) => s.end.isAfter(now));
  const n = Math.round((hours * 60) / minutes);
  let best: { start: Dayjs; end: Dayjs; avg: number } | undefined;
  for (let i = 0; i + n <= future.length; i++) {
    const run = future.slice(i, i + n);
    if (!run[n - 1]!.end.isSame(run[0]!.time.add(hours, "hour"))) continue; // a gap in the data
    const avg = run.reduce((a, s) => a + slotValue(s, view), 0) / n;
    if (!best || avg < best.avg) best = { start: run[0]!.time, end: run[n - 1]!.end, avg };
  }
  return best;
};

/** Helsinki day key, YYYY-MM-DD. */
export const helsinkiDay = (t: Dayjs) => t.tz("Europe/Helsinki").format("YYYY-MM-DD");

export type SlotGroup = { key: string; title: string; slots: PriceSlot[]; past: boolean };

/**
 * The list groups: today split into earlier / now and later, other days whole.
 * Slots from `extraFrom` on (the next day's first hour) go to the last day.
 */
export const groupSlots = (slots: PriceSlot[], now: Dayjs, extraFrom?: Dayjs): SlotGroup[] => {
  const today = helsinkiDay(now);
  const tomorrow = helsinkiDay(now.add(1, "day"));
  const days = new Map<string, PriceSlot[]>();
  const extraDay = extraFrom ? helsinkiDay(extraFrom.subtract(1, "minute")) : undefined;
  for (const s of slots) {
    const key = extraFrom && extraDay && !s.time.isBefore(extraFrom) ? extraDay : helsinkiDay(s.time);
    const list = days.get(key);
    if (list) list.push(s);
    else days.set(key, [s]);
  }
  return [...days.entries()].flatMap(([key, day]): SlotGroup[] => {
    if (key !== today) {
      const title = key === tomorrow ? "Huomenna" : dayjs.tz(key, "Europe/Helsinki").locale("fi").format("dddd D.M.YYYY");
      return [{ key, title, slots: day, past: false }];
    }
    return [
      { key: `${key}-past`, title: "Aiemmin tänään", slots: day.filter((s) => !s.end.isAfter(now)), past: true },
      { key, title: "Nyt ja myöhemmin tänään", slots: day.filter((s) => s.end.isAfter(now)), past: false },
    ].filter((g) => g.slots.length > 0);
  });
};
