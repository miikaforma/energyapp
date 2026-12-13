import { Tooltip, Tag } from "antd";
import { type IDatahubConsumption } from "@energyapp/shared/interfaces";
import { formatNumberToFI } from "@energyapp/utils/numberFormat";

export function DatahubConsumptionEffect({ consumption }: { consumption: IDatahubConsumption }) {
    const consumptionEffect = (consumption?.energy_fee_spot_no_margin - consumption?.energy_consumption * consumption?.spot_price_with_tax) / consumption?.energy_consumption
    const avgSpotPrice = consumption?.energy_fee_spot_no_margin / consumption?.energy_consumption
    const color = consumptionEffect > 0 ? 'red' : 'green'

    return (
        <Tooltip placement={'left'} title={formatNumberToFI(avgSpotPrice)} trigger={'click'}>
            <Tag color={color} key={consumptionEffect}>
                {formatNumberToFI(consumptionEffect)} c/kWh
            </Tag>
        </Tooltip>
    );
}
