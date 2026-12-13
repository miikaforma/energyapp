// Finnish labels for household roles, access levels and data source types.

export const roleLabels: Record<string, string> = {
  OWNER: "Omistaja",
  ADMIN: "Ylläpitäjä",
  MEMBER: "Jäsen",
  VIEWER: "Katselija",
};

export const roleDescriptions: Record<string, string> = {
  OWNER: "Kaikki oikeudet, myös roolien muutos ja kotitalouden poisto",
  ADMIN: "Hallitsee tietolähteitä ja jäseniä (ei omistajia eikä ylläpitäjiä)",
  MEMBER: "Näkee tiedot ja voi ohjata laitteita",
  VIEWER: "Näkee tiedot",
};

export const levelLabels: Record<string, string> = {
  VIEW: "Katselu",
  CONTROL: "Ohjaus",
  MANAGE: "Hallinta",
};

export const levelDescriptions: Record<string, string> = {
  VIEW: "Näkee tiedot",
  CONTROL: "Näkee tiedot ja voi ohjata (esim. ajastukset, sopimukset)",
  MANAGE: "Kaikki oikeudet, myös nimi, jakaminen ja siirto",
};

export const typeLabels: Record<string, string> = {
  SHELLY: "Shelly",
  RUUVI: "Ruuvi",
  HOMEWIZARD: "HomeWizard",
  MELCLOUD: "MELCloud",
  METERING_POINT: "Mittapaikka",
  SOLARMAN: "Aurinkovoimala",
  WATTIVAHTI_CONSUMPTION: "WattiVahti (kulutus)",
  WATTIVAHTI_PRODUCTION: "WattiVahti (tuotanto)",
};

export const ROLES = ["OWNER", "ADMIN", "MEMBER", "VIEWER"] as const;
export const LEVELS = ["VIEW", "CONTROL", "MANAGE"] as const;

export const userLabel = (user: { name: string | null; email: string | null }) =>
  user.email ?? user.name ?? "?";
