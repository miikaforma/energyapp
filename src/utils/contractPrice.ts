import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { type ISettings } from "@energyapp/shared/interfaces";
import { addMargin, addTax, addTransfer, getTransfer } from "@energyapp/utils/calculationHelpers";

dayjs.extend(utc);
dayjs.extend(timezone);

/** Contract types as stored in `contracts.contract_type`. */
export const CONTRACT_TYPE = {
  NONE: 1,
  FIXED: 2,
  SPOT: 3,
  HYBRID: 4,
} as const;

/** The contract fields needed to price a kWh. All fees are in c/kWh. */
export type PricingContract = {
  id: number;
  contract_type: number;
  start_date: Date | string;
  end_date: Date | string | null;
  night_start_hour: number | null;
  night_end_hour: number | null;
  day_fee: number | null;
  night_fee: number | null;
  margin: number | null;
  negative_no_tax: boolean | null;
  night_start_hour_transfer: number | null;
  night_end_hour_transfer: number | null;
  day_fee_transfer: number;
  night_fee_transfer: number;
  tax_fee_transfer: number;
  tax_percentage: number;
};

/**
 * Night hours may wrap past midnight (22–7) or not (0–6). Equal start and end
 * means there is no night period.
 */
export const isNightHour = (hour: number, start: number, end: number) =>
  start > end ? hour >= start || hour < end : hour >= start && hour < end;

/**
 * The contract valid at `time`. Contracts end one second before the next one
 * starts, so the end date is inclusive (same rule as the Datahub import).
 */
export const findContractAt = <T extends PricingContract>(contracts: T[], time: number) =>
  contracts.find((contract) =>
    new Date(contract.start_date).valueOf() <= time &&
    (contract.end_date === null || time <= new Date(contract.end_date).valueOf()),
  );

/**
 * Price of one kWh (c/kWh, VAT included) at `time` for scheduling:
 * spot × (1 + VAT) + transfer (day/night) + electricity tax (`tax_fee_transfer`),
 * plus the margin for spot contracts.
 *
 * The spot price is used for every contract type. Fixed and hybrid energy
 * fees are the same at every hour (a hybrid's consumption effect is only
 * known after the month), so they would not help choose when to run.
 *
 * With `negative_no_tax`, a negative spot price gets no VAT. The transfer
 * uses its own night hours (Helsinki time), falling back to the energy night
 * hours when unset.
 *
 * @param spotPrice spot price without VAT, c/kWh
 */
export function calculateContractPrice(
  spotPrice: number,
  time: number,
  contract: PricingContract,
): number {
  const hour = dayjs(time).tz("Europe/Helsinki").hour();
  const transferNight = isNightHour(
    hour,
    contract.night_start_hour_transfer ?? contract.night_start_hour ?? 22,
    contract.night_end_hour_transfer ?? contract.night_end_hour ?? 7,
  );

  const vatMultiplier = contract.negative_no_tax && spotPrice < 0
    ? 1
    : 1 + contract.tax_percentage / 100;
  const margin = contract.contract_type === CONTRACT_TYPE.SPOT ? (contract.margin ?? 0) : 0;
  const transfer = transferNight ? contract.night_fee_transfer : contract.day_fee_transfer;

  return spotPrice * vatMultiplier + margin + transfer + contract.tax_fee_transfer;
}

/**
 * Total price from the browser-stored price settings, the same calculation as
 * the "Sähkön hinta" column on the spot price pages.
 *
 * @param spotPriceWithTax spot price including VAT, c/kWh
 */
export const calculateSettingsPrice = (
  spotPriceWithTax: number,
  time: number,
  settings: ISettings,
) =>
  addTransfer(
    addTax(new Date(time), addMargin(spotPriceWithTax, settings.margin), settings.addElectricityTax),
    getTransfer(new Date(time), settings),
  );

/** One part of a price, c/kWh. */
export type PricePart = { label: string; value: number };

/**
 * The parts of `calculateContractPrice` (spot without VAT, VAT, margin,
 * transfer, electricity tax); they add up to the same total.
 *
 * @param spotPrice spot price without VAT, c/kWh
 */
export function contractPriceParts(spotPrice: number, time: number, contract: PricingContract): PricePart[] {
  const hour = dayjs(time).tz("Europe/Helsinki").hour();
  const transferNight = isNightHour(
    hour,
    contract.night_start_hour_transfer ?? contract.night_start_hour ?? 22,
    contract.night_end_hour_transfer ?? contract.night_end_hour ?? 7,
  );
  const vatPercentage = contract.negative_no_tax && spotPrice < 0 ? 0 : contract.tax_percentage;
  const parts: PricePart[] = [
    { label: "Spot (alv 0 %)", value: spotPrice },
    { label: `ALV ${vatPercentage.toLocaleString("fi-FI")} %`, value: spotPrice * (vatPercentage / 100) },
  ];
  if (contract.contract_type === CONTRACT_TYPE.SPOT) parts.push({ label: "Marginaali", value: contract.margin ?? 0 });
  parts.push(
    { label: transferNight ? "Siirto (yö)" : "Siirto (päivä)", value: transferNight ? contract.night_fee_transfer : contract.day_fee_transfer },
    { label: "Sähkövero", value: contract.tax_fee_transfer },
  );
  return parts;
}

/**
 * The parts of `calculateSettingsPrice`; they add up to the same total.
 *
 * @param spotPrice spot price without VAT, c/kWh
 * @param spotPriceWithTax spot price including VAT, c/kWh
 */
export function settingsPriceParts(spotPrice: number, spotPriceWithTax: number, time: number, settings: ISettings): PricePart[] {
  const date = new Date(time);
  // Same night rule as getTransfer.
  const hour = dayjs(time).hour();
  const night = settings.nightTransfer && (hour >= settings.nightStart || hour < settings.nightEnd);
  const parts: PricePart[] = [
    { label: "Spot (alv 0 %)", value: spotPrice },
    { label: "ALV", value: spotPriceWithTax - spotPrice },
  ];
  if (settings.margin > 0) parts.push({ label: "Marginaali", value: settings.margin });
  const transfer = getTransfer(date, settings);
  if (transfer > 0) parts.push({ label: night ? "Siirto (yö)" : "Siirto (päivä)", value: transfer });
  if (settings.addElectricityTax) parts.push({ label: "Sähkövero", value: addTax(date, 0, true) });
  return parts;
}
