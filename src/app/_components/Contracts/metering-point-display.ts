export const accountingPointTypeLabels: Record<string, string> = {
  AG01: "Kulutus",
  AG02: "Tuotanto",
};

export const accountingPointTypeDescriptions: Record<string, string> = {
  AG01: "AG01 – sähkön kulutus",
  AG02: "AG02 – sähkön tuotanto (esim. aurinkopaneelit)",
};

/** "Katu 1, 00100 Helsinki", skipping missing parts. */
export const formatAddress = (point: {
  street_name: string | null;
  building_number: string | null;
  postal_code: string | null;
  post_office: string | null;
}) => {
  const street = [point.street_name, point.building_number].filter(Boolean).join(" ");
  const city = [point.postal_code, point.post_office].filter(Boolean).join(" ");
  return [street, city].filter(Boolean).join(", ");
};

/** 18-digit EANs grouped in sixes for readability. */
export const formatEan = (ean: string) =>
  /^\d{18}$/.test(ean) ? ean.replace(/(\d{6})(?=\d)/g, "$1 ") : ean;
