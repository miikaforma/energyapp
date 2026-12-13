import { redirect } from "next/navigation";
import { api } from "@energyapp/trpc/server";
import { hasConsumptionMeteringPoint } from "@energyapp/shared/accessChecks";

export default async function Consumptions() {
  const userAccesses = await api.access.getUserAccesses.query();

  const hasDatahubConsumption = hasConsumptionMeteringPoint(userAccesses);
  if (hasDatahubConsumption) {
    redirect(`/consumptions/datahub`);
  }

  const hasMelcloud = userAccesses.some(
    (access: { type: string }) => access.type === "MELCLOUD",
  );
  if (hasMelcloud) {
    redirect(`/consumptions/melcloud`);
  }

  const hasShelly = userAccesses.some(
    (access: { type: string }) => access.type === "SHELLY",
  );
  if (hasShelly) {
    redirect(`/consumptions/shelly`);
  }
  redirect(`/_not-found`);
}
