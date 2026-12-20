'use client';

import PeriodBar, { PERIOD } from "@energyapp/app/_components/Navigation/period-bar";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react"

type ProductionNavigationProps = {
    hasDatahub: boolean;
    hasSolarman: boolean;
}

export default function ProductionNavigation({ hasDatahub, hasSolarman }: ProductionNavigationProps) {
    const router = useRouter()
    const pathname = usePathname()
    let currentPage = 'datahub'
    if (pathname) {
        const pathArray = pathname.split('/');
        if (pathArray.length > 2) {
            currentPage = pathArray[2]!;
        }
    }

    let currentRange = 'PT1H'
    if (pathname) {
        const pathArray = pathname.split('/');
        if (pathArray.length > 3) {
            currentRange = pathArray[3]!;
        }
    }

    const [selectedType, setSelectedType] = useState(currentPage ?? 'datahub')
    const [selectedRange, setSelectedRange] = useState(currentRange ?? 'PT1H')

    const onTypeChange = (value: string) => {
        if (value === 'datahub' && selectedRange === 'year') {
            setSelectedRange('PT1H')
        }
        setSelectedType(value)
        router.push(`/productions/${value}`)
    }

    const onRangeChange = (value: string) => {
        setSelectedRange(value)
        router.push(`/productions/${currentPage}/${value}`)
    }

    const hasBothTypes = hasSolarman && hasDatahub

    return (
        <>
            {hasBothTypes && (
                <PeriodBar
                    value={selectedType}
                    onChange={onTypeChange}
                    options={[
                        { value: "datahub", label: "Datahub" },
                        { value: "solarman", label: "Solarman" },
                    ]}
                />
            )}
            {selectedType === 'datahub' && (
                <PeriodBar
                    value={selectedRange}
                    onChange={onRangeChange}
                    options={[
                        { value: "P1M", ...PERIOD.month },
                        { value: "P1D", ...PERIOD.day },
                        { value: "PT1H", ...PERIOD.hour },
                        { value: "PT15M", ...PERIOD.min15 },
                    ]}
                />
            )}
            {selectedType === 'solarman' && (
                <PeriodBar
                    value={selectedRange}
                    onChange={onRangeChange}
                    options={[
                        { value: "P1M", ...PERIOD.month },
                        { value: "P1D", ...PERIOD.day },
                        { value: "PT1H", ...PERIOD.hour },
                        { value: "PT15M", ...PERIOD.min15 },
                    ]}
                />
            )}
        </>
    )
}
