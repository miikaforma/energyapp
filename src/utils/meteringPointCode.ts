/**
 * The code `energies.metering_point_code` uses for a metering point EAN.
 *
 * An EAN (GSRN) is 64YYYYYYY VVVVVVVV T: the GS1 company ID (9 digits), the
 * service reference number (8 digits) and a check digit. The old WattiVahti
 * service used the service reference number, without leading zeros, as the
 * metering point code, and the Datahub data keeps that so old and new rows
 * line up.
 */
export const meteringPointCode = (ean: string) => parseInt(ean.slice(-9, -1), 10).toString();
