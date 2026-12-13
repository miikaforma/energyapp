import { redirect } from 'next/navigation'
import { api } from "@energyapp/trpc/server";
import { hasProductionMeteringPoint } from "@energyapp/shared/accessChecks";

export default async function Productions() {
    const userAccesses = await api.access.getUserAccesses.query();

    const hasDatahubProduction = hasProductionMeteringPoint(userAccesses);
    if (hasDatahubProduction) {
        redirect(`/productions/datahub`)
    }
    const hasSolarman = userAccesses.some((access: { type: string }) => access.type === "SOLARMAN");
    if (hasSolarman) {
        redirect(`/productions/solarman`)
    }
    redirect(`/_not-found`)
}