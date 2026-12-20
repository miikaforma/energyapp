'use client';

import PeriodBar, { PERIOD } from "@energyapp/app/_components/Navigation/period-bar";
import { usePathname, useRouter } from "next/navigation";
import { TimePeriod } from "@energyapp/shared/enums";

export default function HomeWizardNavigation() {
    const router = useRouter()
    const pathname = usePathname()
    let currentPage = TimePeriod.PT1H.toString()
    if (pathname) {
        const pathArray = pathname.split('/');
        if (pathArray.length > 2) {
            currentPage = pathArray[2]!;
        }
    }

    const onRangeChange = (value: string) => {
        router.push(`/homewizard/${value}`)
    }

    return (
        <>
            <PeriodBar
                value={currentPage}
                onChange={onRangeChange}
                options={[
                    { value: TimePeriod.P1Y, ...PERIOD.year },
                    { value: TimePeriod.P1M, ...PERIOD.month },
                    { value: TimePeriod.P1D, ...PERIOD.day },
                    { value: TimePeriod.PT1H, ...PERIOD.hour },
                    { value: TimePeriod.PT15M, ...PERIOD.min15 },
                ]}
            />
        </>
    )
}
