"use client";

import { DayDatePicker } from "@energyapp/app/_components/FormItems/antd-day-datepicker";
import { api } from "@energyapp/trpc/react";
import { Button, Col, Row, Space, Switch, Table } from "antd";
import { RedoOutlined } from "@ant-design/icons";
import dayjs, { type Dayjs } from "dayjs";

import { useEffect, useState } from "react";

import isSameOrAfter from "dayjs/plugin/isSameOrAfter";
import isSameOrBefore from "dayjs/plugin/isSameOrBefore";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { TimePeriod } from "@energyapp/shared/enums";
import { type IDatahubConsumption } from "@energyapp/shared/interfaces";
import { dateToSpotTimeString } from "@energyapp/utils/timeHelpers";
import useGetDatahubConsumptions from "@energyapp/app/_hooks/queries/useGetDatahubConsumptions";
import DatahubConsumptionSummary from "@energyapp/app/_components/Descriptions/datahub-consumption-summary";
import { DatahubConsumption } from "@energyapp/app/_components/ColumnRenders/Datahub/datahub-consumption";
import { DatahubConsumptionPrice } from "@energyapp/app/_components/ColumnRenders/Datahub/datahub-consumption-price";
import { AlertWarning } from "@energyapp/app/_components/Alerts/alert-warning";
import DatahubConsumptionsChart from "@energyapp/app/_components/Charts/datahub-consumptions-chart";
import { useSession } from "next-auth/react";
import useUpdateDatahub from "@energyapp/app/_hooks/mutations/useUpdateDatahub";
import useRecalculateDatahub from "@energyapp/app/_hooks/mutations/useRecalculateDatahub";
import { useSettingsStore } from "@energyapp/app/_stores/settings/settings";

dayjs.extend(isSameOrAfter);
dayjs.extend(isSameOrBefore);
dayjs.extend(utc);
dayjs.extend(timezone);

export default function Page() {
  const timePeriod = TimePeriod.PT15M;

  const { data: session } = useSession();
  const settingsStore = useSettingsStore();
  const settings = settingsStore.settings;

  const [startDate, setStartDate] = useState(
    dayjs().add(-1, "day").hour(0).minute(0).second(0).millisecond(0),
  );
  const [endDate, setEndDate] = useState(
    dayjs().add(-1, "day").hour(23).minute(59).second(59).millisecond(999),
  );
  const [showSpot, setShowSpot] = useState<boolean>(settings.showSpot);
  const utils = api.useUtils();

  // Get consumptions
  const {
    data: consumptionResponse,
    isLoading,
    prefetch: prefetchConsumptions,
  } = useGetDatahubConsumptions({
    timePeriod: timePeriod,
    startTime: startDate,
    endTime: endDate,
  });
  const consumptions = consumptionResponse?.consumptions ?? [];

  // Update consumptions
  const { mutate: updateConsumptions, isLoading: isUpdating } =
    useUpdateDatahub();
  const { mutate: recalculateDatahub, isLoading: isRecalculating } =
    useRecalculateDatahub();

  // Prefetch consumptions when date changes
  useEffect(() => {
    prefetchConsumptions({
      utils,
      timePeriod: timePeriod,
      startTime: startDate,
      endTime: endDate,
    });
  }, [startDate, endDate]);

  // When date is changed from the date picker
  const onDateChange = (
    date: string | number | dayjs.Dayjs | Date | null | undefined,
  ) => {
    setStartDate(dayjs(date).hour(0).minute(0).second(0).millisecond(0));
    setEndDate(dayjs(date).hour(23).minute(59).second(59).millisecond(999));
  };

  const executeUpdateConsumptions = () => {
    updateConsumptions({
      startTime: startDate,
      endTime: endDate,
      timePeriod: timePeriod,
    });
  };

  const executeRecalculateConsumptions = () => {
    recalculateDatahub({
      startTime: startDate,
      endTime: endDate,
    });
  };

  const hasFixedConsumption = consumptions.some(
    (consumption) => consumption.contract_type === 2,
  );
  const hasHybridConsumption = consumptions.some(
    (consumption) => consumption.contract_type === 4,
  );
  const hasHybridOrFixedConsumption =
    hasFixedConsumption || hasHybridConsumption;

  const columns = [
    {
      title: "Aika",
      dataIndex: "time",
      key: "time",
      render: (data: Dayjs) => dateToSpotTimeString(data, timePeriod),
    },
    {
      title: "Kulutus",
      dataIndex: "energy_consumption",
      key: "energy_consumption",
      render: (_data: number, row: IDatahubConsumption) =>
        DatahubConsumption({ consumption: row, timePeriod }),
    },
    {
      title: "Hinta",
      dataIndex: "price",
      key: "price",
      render: (_data: number, row: IDatahubConsumption) =>
        DatahubConsumptionPrice({ consumption: row, timePeriod }),
    },
  ];

  const hoursInDay = () => {
    const startOfDay = dayjs(startDate).tz("Europe/Helsinki").startOf("day");
    const endOfDay = dayjs(startDate).tz("Europe/Helsinki").endOf("day");
    const hoursInDay = endOfDay.diff(startOfDay, "hour");
    return hoursInDay + 1;
  };

  return (
    <Space
      orientation="vertical"
      className="text-center"
      style={{ width: "calc(100vw - 32px)" }}
    >
      <Row style={{ paddingBottom: 8 }}>
        <Col flex="auto">
          <DayDatePicker
            value={startDate}
            onChange={onDateChange}
          ></DayDatePicker>
        </Col>
        <Col flex="none">
          {
            <Button
              loading={isUpdating}
              onClick={executeUpdateConsumptions}
              icon={!isUpdating && <RedoOutlined />}
            ></Button>
          }
        </Col>
      </Row>
      {!isLoading &&
        (consumptionResponse?.consumptions.length ?? 0) < hoursInDay() && (
          <AlertWarning
            title="Huom!"
            message="Kaikkia päivän kulutuksia ei ole vielä saatavilla."
            type="borderedWithAccent"
          />
        )}
      {hasHybridOrFixedConsumption && (
        <Row style={{ paddingBottom: 8 }} justify="end">
          <Col>
            <Switch
              value={showSpot}
              onChange={(val) => {
                setShowSpot(val);
                settingsStore.setSettings({
                  ...settings,
                  showSpot: val,
                });
              }}
              checkedChildren="Spot-hinnalla"
              unCheckedChildren="Sopimuksen hinnalla"
            />
          </Col>
        </Row>
      )}
      <DatahubConsumptionSummary
        timePeriod={timePeriod}
        summary={consumptionResponse?.summary}
        consumptionEffect={consumptionResponse?.consumptionEffect}
        isLoading={isLoading}
        hasFixedConsumption={hasFixedConsumption}
        hasHybridConsumption={hasHybridConsumption}
        showSpot={showSpot}
      />
      <DatahubConsumptionsChart
        datahubResponse={consumptionResponse}
        startDate={startDate}
        isLoading={isLoading}
        endDate={endDate}
      />
      <Table
        rowKey={"time"}
        size={"small"}
        dataSource={consumptions}
        columns={columns}
        pagination={false}
      />
      {session && (
        <Row>
          {
            <Col xs={24} style={{ textAlign: "right" }}>
              {
                <Space>
                  <Button
                    loading={isRecalculating}
                    onClick={executeRecalculateConsumptions}
                  >
                    Laske uudelleen
                  </Button>
                </Space>
              }
            </Col>
          }
        </Row>
      )}
    </Space>
  );
}
