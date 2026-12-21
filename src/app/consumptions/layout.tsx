import ConsumptionNavigation from "@energyapp/app/_components/Navigation/consumption-navigation";
import { type ReactNode } from "react";
import { api } from "@energyapp/trpc/server";
import { hasConsumptionMeteringPoint } from "@energyapp/shared/accessChecks";

export default async function ConsumptionLayout({
  children, // will be a page or nested layout
}: {
  children: ReactNode,
}) {
  const userAccesses = await api.access.getUserAccesses.query();

  const hasMelcloud = userAccesses.some((access: { type: string }) => access.type === "MELCLOUD");
  const hasDatahubConsumption = hasConsumptionMeteringPoint(userAccesses);
  const hasShelly = userAccesses.some((access: { type: string }) => access.type === "SHELLY");


  return (
    <main className="flex min-h-screen-nhf flex-col items-center justify-center app-main-background text-white">
      <div className="container flex flex-col items-center justify-center gap-2 px-4 pt-4 pb-6 sm:py-10 ">
        <div className="text-center">
          <ConsumptionNavigation hasMelcloud={hasMelcloud} hasShelly={hasShelly} hasDatahub={hasDatahubConsumption} />
        </div>
        {children}
      </div>
    </main>
  )
}
