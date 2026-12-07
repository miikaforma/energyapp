import dayjs from "dayjs";

export const contractTypeLabels: Record<number, string> = {
  1: "Ei sopimusta",
  2: "Kiinteä",
  3: "Tuntihinnoittelu",
  4: "Hybridi",
};

export const contractTypeDescriptions: Record<number, string> = {
  1: "Vain siirto ja verot, ei energiasopimusta.",
  2: "Kiinteä päivä- ja yöhinta.",
  3: "Pörssisähkö: spot-hinta + marginaali.",
  4: "Kiinteä hinta + kulutusvaikutus, joka selviää kuukauden lopussa.",
};

export const getContractTypeLabel = (contractType: number) =>
  contractTypeLabels[contractType] ?? `Tuntematon (${contractType})`;

export const usesFixedEnergyFees = (contractType: number) =>
  contractType === 2 || contractType === 4;

export const usesMargin = (contractType: number) => contractType === 3;

export const formatNumber = (value: number | null | undefined, maximumFractionDigits = 4) =>
  value === null || value === undefined
    ? "–"
    : value.toLocaleString("fi-FI", { maximumFractionDigits });

export const formatHours = (start: number | null | undefined, end: number | null | undefined) =>
  start === null || start === undefined || end === null || end === undefined
    ? "–"
    : `${String(start).padStart(2, "0")}–${String(end).padStart(2, "0")}`;

export const formatContractRange = (startDate: Date | string, endDate: Date | string | null) =>
  `${dayjs(startDate).format("D.M.YYYY")} – ${endDate ? dayjs(endDate).format("D.M.YYYY") : "toistaiseksi"}`;

export const isContractActive = (
  startDate: Date | string,
  endDate: Date | string | null,
  now = Date.now(),
) =>
  new Date(startDate).valueOf() <= now &&
  (endDate === null || now <= new Date(endDate).valueOf());
