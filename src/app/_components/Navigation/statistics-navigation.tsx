"use client";

import PeriodBar from "@energyapp/app/_components/Navigation/period-bar";
import { useSession } from "next-auth/react";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";

type StatisticsNavigationProps = {
  hasRuuvi: boolean;
}

export default function StatisticsNavigation({ hasRuuvi }: StatisticsNavigationProps) {
  const { status } = useSession();

  const router = useRouter();
  const pathname = usePathname();
  let currentPage = "fingrid";
  if (pathname) {
    const pathArray = pathname.split("/");
    if (pathArray.length > 2) {
      currentPage = pathArray[2]!;
    }
  }

  const [selectedType, setSelectedType] = useState(currentPage ?? "fingrid");

  const onTypeChange = (value: string) => {
    setSelectedType(value);
    router.push(`/statistics/${value}`);
  };

  return (
    <PeriodBar
      value={selectedType}
      onChange={onTypeChange}
      options={[
        { value: "fingrid", label: "Fingrid" },
        ...(status === "authenticated" ? [{ value: "solar", label: "Aurinko" }] : []),
        ...(hasRuuvi ? [{ value: "ruuvi", label: "Ruuvi" }] : []),
      ]}
    />
  );
}
