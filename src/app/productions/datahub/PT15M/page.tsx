import DatahubProductionPage from "@energyapp/app/_components/Pages/datahub-production-page";
import { TimePeriod } from "@energyapp/shared/enums";

export default function Page() {
    return <DatahubProductionPage timePeriod={TimePeriod.PT15M} />
}