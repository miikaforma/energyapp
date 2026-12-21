import { type Dayjs } from "dayjs";
import { type Currency, type TimePeriod } from "@energyapp/shared/enums";
import { type PrismaClient } from "@energyapp/generated/client";
import { type Session } from "next-auth";
import { api } from "@energyapp/trpc/react";

export interface IContext {
    session: Session | null;
    headers: Headers;
    db: PrismaClient;
    /** Set by protectedProcedure: data lists are limited to this household (null = no limit). */
    selectedHouseholdId?: number | null;
}

export interface ISettings {
    margin: number;
    addElectricityTax: boolean;
    nightTransfer: boolean;
    transferDay: number;
    transferNight: number;
    nightStart: number;
    nightEnd: number;
    showConsumptionEffects: boolean;
    showSpot: boolean;
    addMarginToShowSpot: boolean;
    additionalHourInSpotPrices: boolean;
    /** Signed in: price from the contract valid at each time ("contract", the default) or from these settings. */
    priceSource?: "contract" | "settings";
    /** The spot price day view shows the electricity price ("full", the default) or the spot price. */
    dayPriceView?: "full" | "spot";
    /** Colour limits, c/kWh: below the 1st green, 2nd yellow, 3rd orange, otherwise red. */
    priceThresholds?: PriceThresholds;
}

export type PriceThresholdLimits = [number, number, number];
export type PriceThresholds = { full: PriceThresholdLimits; spot: PriceThresholdLimits };

export interface ISpotPriceResponse {
    timePeriod: TimePeriod;
    summary: ISpotPriceSummary;
    prices: ISpotPrice[];
}

export interface ISpotPriceSummary {
    cheapest: ISpotPrice;
    mostExpensive: ISpotPrice;
    average: ISpotPrice;
}

export interface ISpotPrice {
    time?: Dayjs;
    currency: Currency;
    price: number;
    price_with_tax: number;
    year: number;
    month: number;
    day: number;
    hour: number;
}

export interface IUserAccess {
    accessId: string;
    type: string;
    accessName: string
    serviceAccess: {
        accessName: string
        availableFrom?: Dayjs
        availableTo?: Dayjs
    }
}

export interface IUserAccessResponse {
    accessId: string;
    type: string;
    accessName: string
    availableFrom?: Dayjs
    availableTo?: Dayjs
    /** AG01 (consumption) or AG02 (production) for metering points. */
    meteringPointType?: string
}

// Datahub consumptions
export interface IDatahubConsumptionResponse {
    timePeriod: TimePeriod;
    summary: IDatahubConsumption;
    consumptions: IDatahubConsumption[];
    consumptionEffect: IDatahubConsumptionEffectResponse;
}

export interface IDatahubConsumption {
    time: Dayjs;
    metering_point_code: string;
    measure_type: number;
    contract_type?: number | null;
    source?: string;
    measure_unit?: string;
    tax_percentage?: number;
    night?: boolean;
    spot_price: number;
    spot_price_tax: number;
    spot_price_with_tax: number;
    energy_basic_fee: number;
    transfer_basic_fee: number;
    energy_consumption: number;
    energy_consumption_night: number;
    energy_consumption_day: number;
    energy_consumption_avg: number;
    energy_fee: number;
    energy_fee_night: number;
    energy_fee_day: number;
    energy_fee_avg: number;
    energy_margin?: number;
    energy_margin_night?: number;
    energy_margin_day?: number;
    energy_margin_avg?: number;
    transfer_fee: number;
    transfer_fee_night: number;
    transfer_fee_day: number;
    transfer_fee_avg: number;
    transfer_tax_fee: number;
    transfer_tax_fee_night: number;
    transfer_tax_fee_day: number;
    transfer_tax_fee_avg: number;
    price: number;
    price_night: number;
    price_day: number;
    price_avg: number;
    energy_fee_spot_no_margin: number;
    price_spot_no_margin: number;
}

export interface IDatahubConsumptionEffect {
    energyConsumption: number;
    energyFeeSpotNoMargin: number;
    spotPriceWithTax: number;
    consumptionEffect: number;
}

export interface IDatahubConsumptionEffectResponse {
    wholePeriod: IDatahubConsumptionEffect | null;
    hybridPeriod: IDatahubConsumptionEffect | null;
}

// Datahub productions
export interface IDatahubProductionResponse {
    timePeriod: TimePeriod;
    summary: IDatahubProduction;
    productions: IDatahubProduction[];
}

export interface IDatahubProduction {
    time: Dayjs;
    metering_point_code: string;
    measure_type: number;
    contract_type?: number | null;
    source?: string;
    measure_unit?: string;
    tax_percentage: number;
    night: boolean;
    spot_price: number;
    spot_price_tax: number;
    spot_price_with_tax: number;
    energy_basic_fee?: number | null;
    transfer_basic_fee?: number | null;
    energy_production: number;
    energy_production_night: number;
    energy_production_day: number;
    energy_production_avg: number;
    energy_fee?: number | null;
    energy_fee_night: number;
    energy_fee_day: number;
    energy_fee_avg?: number | null;
    energy_margin?: number | null;
    energy_margin_night: number;
    energy_margin_day: number;
    energy_margin_avg?: number | null;
    transfer_fee?: number | null;
    transfer_fee_night: number;
    transfer_fee_day: number;
    transfer_fee_avg?: number | null;
    transfer_tax_fee?: number | null;
    transfer_tax_fee_night: number;
    transfer_tax_fee_day: number;
    transfer_tax_fee_avg?: number | null;
    price: number;
    price_night: number;
    price_day: number;
    price_avg?: number | null;
    energy_fee_spot_no_margin: number;
    price_spot_no_margin: number;
}

export interface IEnergyCostReport {
    Heating: number[];
    Cooling: number[];
    Auto: number[];
    Dry: number[];
    Fan: number[];
    Other: number[];
    TotalHeatingConsumed: number;
    TotalCoolingConsumed: number;
    TotalAutoConsumed: number;
    TotalDryConsumed: number;
    TotalFanConsumed: number;
    TotalOtherConsumed: number;
    LinkedDevicesIncludedInArregateEnergyReport?: string;
    LinkedDevicesNotIncludedInArregateEnergyReport?: string;
    UsageDisclaimerPercentages?: string;
    // Status: number;
    LabelType: number;
    TempLabels?: number[];
    Labels: number[];
    HasZone2?: boolean;
    CurrencySymbol: string;
    FromDate: string;
    ToDate: string;
    DeviceName: string;
    BuildingAddress: null | string;
    BuildingCity: null | string;
    BuildingCountry: null | string;
    CustomerName: null | string;
    costs: null | string;
    TotalMinutes?: number;
    MissingMinutes?: number;
}

export type SolarmanProductionResponse = {
    timePeriod: TimePeriod;
    summary?: SolarmanProductionSummary;
    productions: SolarmanProduction[];
}

export type SolarmanProductionSummary = {
    total?: SolarmanProduction;
    best?: SolarmanProduction;
}

export type SolarmanProduction = {
    time: Dayjs;
    plant_id: number;
    device_id: number;
    production: number;
}

export type SolarmanLatestProduction = {
    time: Dayjs;
    plant_id: number;
    device_id: number;
    output_power_active: number;
    solar_production_total: number;
    solar_production_today: number;
    solar_time_total: number;
    solar_time_today: number;
}

export type ShellyConsumptionResponse = {
    title: string;
    timePeriod: TimePeriod;
    summary?: ShellyConsumptionSummary;
    consumptions: ShellyConsumption[];
}

export type ShellyConsumptionSummary = {
    total: number;
    highest: ShellyConsumption;
    lowest: ShellyConsumption;
}

export type ShellyConsumption = {
    time: Dayjs;
    device_name?: string;
    device_id: string;
    consumption: number;
    avg_temperature_c: number;
    avg_temperature_f: number;
    avg_apower: number;
    avg_voltage: number;
    avg_freq: number;
    avg_current: number;
}

export type HomewizardMeasurementDirection = 'import' | 'export' | 'balanced';

export type HomewizardMeasurement = {
    bucket: Dayjs;
    unique_id: string;
    grid_import_kwh: number;
    grid_export_kwh: number;
    net_kwh: number;
    direction: HomewizardMeasurementDirection;
    power_avg_w: number | null;
    peak_import_power_w: number | null;
    peak_export_power_w: number | null;
    sample_count: number;
}

export type HomewizardResponse = {
    timePeriod: TimePeriod;
    measurements: HomewizardMeasurement[];
}
