// The Finnish message for a metering point that a Datahub update couldn't
// fully update (#50, #51): shown in the update toast and stored as the
// household's sync error. null when the point is fine.

type PointResult = { name: string | null; ean: string; accountName: string | null; status: string };

export const describeDatahubProblem = ({ name, ean, accountName, status }: PointResult): string | null => {
  const point = name ?? ean;
  switch (status) {
    case "no_account":
      return `${point}: ei liitetty Datahub-tiliin`;
    case "login_required":
      return `${point}: Datahub-tilin ${accountName ?? ""} kirjautuminen vanhentunut`;
    case "fetch_failed":
      return `${point}: tietojen haku Datahubista epäonnistui`;
    case "missing_contract":
      return `${point}: osalta ajasta puuttuu sopimus, niitä tunteja ei laskettu`;
    case "failed":
      return `${point}: laskenta epäonnistui`;
    default:
      return null;
  }
};
