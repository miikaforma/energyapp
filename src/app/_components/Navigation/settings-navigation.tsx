'use client';

import PeriodBar from "@energyapp/app/_components/Navigation/period-bar";
import { BellOutlined, FileTextOutlined, HomeOutlined, ThunderboltOutlined, ToolOutlined } from "@ant-design/icons";
import { usePathname, useRouter } from "next/navigation";

export default function SettingsNavigation({ hasSession, isInstanceAdmin }: { hasSession: boolean; isInstanceAdmin: boolean }) {
    const router = useRouter()
    const pathname = usePathname()
    let currentPage = 'spotPrices'
    if (pathname) {
        const pathArray = pathname.split('/');
        if (pathArray.length > 2) {
            currentPage = pathArray[2]!;
        }
    }

    const onTabChange = (value: string) => {
        router.push(`/settings/${value}`)
    }

    return (
        <>
            <PeriodBar
                value={currentPage}
                onChange={onTabChange}
                scroll
                options={[
                    { value: "spotPrices", label: "Tuntihinnat", short: "Hinnat", icon: <ThunderboltOutlined /> },
                    ...(hasSession
                        ? [
                              { value: "meteringPoints", label: "Sopimukset", icon: <FileTextOutlined /> },
                              { value: "households", label: "Kotitaloudet", short: "Kodit", icon: <HomeOutlined /> },
                              { value: "notifications", label: "Ilmoitukset", icon: <BellOutlined /> },
                          ]
                        : []),
                    ...(isInstanceAdmin ? [{ value: "admin", label: "Ylläpito", icon: <ToolOutlined /> }] : []),
                ]}
            />
        </>
    )
}
