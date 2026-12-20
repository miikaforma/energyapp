'use client';

import PeriodBar, { PERIOD } from "@energyapp/app/_components/Navigation/period-bar";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react"

type ConsumptionNavigationProps = {
    hasDatahub: boolean;
    hasMelcloud: boolean;
    hasShelly: boolean;
}

export default function ConsumptionNavigation({ hasDatahub, hasMelcloud, hasShelly }: ConsumptionNavigationProps) {
    const router = useRouter()
    const pathname = usePathname()
    let currentPage = hasDatahub ? 'datahub' : hasMelcloud ? 'melcloud' : 'shelly'
    if (pathname) {
        const pathArray = pathname.split('/');
        if (pathArray.length > 2) {
            currentPage = pathArray[2]!;
        }
    }

    let currentRange = 'hourly'
    if (pathname) {
        const pathArray = pathname.split('/');
        if (pathArray.length > 3) {
            currentRange = pathArray[3]!;
        }
    }

    const [selectedType, setSelectedType] = useState((currentPage ?? (hasDatahub ? 'datahub' : hasMelcloud ? 'melcloud' : 'shelly')))
    const [selectedRange, setSelectedRange] = useState(currentRange ?? 'hourly')

    const onTypeChange = (value: string) => {
        if (value === 'datahub' && selectedRange === 'year') {
            setSelectedRange('hourly')
        }
        setSelectedType(value)
        router.push(`/consumptions/${value}`)
    }

    const onRangeChange = (value: string) => {
        setSelectedRange(value)
        router.push(`/consumptions/${currentPage}/${value}`)
    }

    // The type buttons only when there is a choice; the period buttons for Datahub always.
    const typeCount = [hasDatahub, hasMelcloud, hasShelly].filter(Boolean).length

    return (
        <>
            {typeCount > 1 && (
                <PeriodBar
                    value={selectedType}
                    onChange={onTypeChange}
                    options={[
                        ...(hasDatahub ? [{ value: "datahub", label: "Datahub" }] : []),
                        ...(hasMelcloud ? [{ value: "melcloud", label: "Melcloud" }] : []),
                        ...(hasShelly ? [{ value: "shelly", label: "Shelly" }] : []),
                    ]}
                />
            )}
            {selectedType === 'datahub' && (
                <PeriodBar
                    value={selectedRange}
                    onChange={onRangeChange}
                    options={[
                        { value: "monthly", ...PERIOD.month },
                        { value: "daily", ...PERIOD.day },
                        { value: "hourly", ...PERIOD.hour },
                        { value: "pt15m", ...PERIOD.min15 },
                    ]}
                />
            )}
        </>
    )
}
