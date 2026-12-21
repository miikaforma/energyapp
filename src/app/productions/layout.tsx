import ProductionNavigation from "@energyapp/app/_components/Navigation/production-navigation";
import { type ReactNode } from "react";
import { api } from "@energyapp/trpc/server";
import { hasProductionMeteringPoint } from "@energyapp/shared/accessChecks";

export default async function ProductionLayout({
  children, // will be a page or nested layout
}: {
  children: ReactNode,
}) {
  const userAccesses = await api.access.getUserAccesses.query();

  const hasSolarman = userAccesses.some((access: { type: string }) => access.type === "SOLARMAN");
  const hasDatahubProduction = hasProductionMeteringPoint(userAccesses);

  return (
    <main className="flex min-h-screen-nhf flex-col items-center justify-center app-main-background text-white">
      <div className="container flex flex-col items-center justify-center gap-2 px-4 pt-4 pb-6 sm:py-10 ">
        <div className="text-center">
          <ProductionNavigation hasSolarman={hasSolarman} hasDatahub={hasDatahubProduction} />
        </div>
        {children}
      </div>
    </main>
  )
}
