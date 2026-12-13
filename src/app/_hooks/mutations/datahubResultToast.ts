import toast from "react-hot-toast";

import type { DatahubPointResult } from "@energyapp/server/datahubUpdate";
import { describeDatahubProblem } from "@energyapp/shared/datahubStatus";

// Shows the per-point outcome of a Datahub update or recalculation (#50).

export const showDatahubResults = (results: DatahubPointResult[]) => {
  if (results.length === 0) {
    toast.error("Valitussa kotitaloudessa ei ole mittapaikkoja.");
    return;
  }
  const problems = results.map(describeDatahubProblem).filter((line): line is string => line !== null);
  if (problems.length === 0) {
    toast.success(
      results.every((result) => result.status === "no_data")
        ? "Valitulta ajalta ei löytynyt kulutustietoja."
        : "Kulutukset päivitetty onnistuneesti.",
    );
    return;
  }
  const updated = results.length - problems.length;
  const heading = updated > 0
    ? `${updated}/${results.length} mittapaikkaa päivitetty.`
    : "Mittapaikkoja ei voitu päivittää.";
  toast.error([heading, ...problems].join("\n"), { duration: 10_000, style: { whiteSpace: "pre-line" } });
};
