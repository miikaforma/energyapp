"use client";

import { DayDatePicker } from "@energyapp/app/_components/FormItems/antd-day-datepicker";
import { api } from "@energyapp/trpc/react";
import {
  Button,
  Card,
  Col,
  Modal,
  Row,
  Space,
  Statistic,
  Table,
  Tabs,
  Tag,
  Switch,
  Typography,
} from "antd";
const { Column } = Table;
import { ArrowLeftOutlined, CaretRightFilled, SettingOutlined } from "@ant-design/icons";
import dayjs, { type Dayjs } from "dayjs";
import { useEffect, useState } from "react";
import isSameOrAfter from "dayjs/plugin/isSameOrAfter";
import isSameOrBefore from "dayjs/plugin/isSameOrBefore";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { ShellyViewType, TimePeriod } from "@energyapp/shared/enums";
import { type ShellyConsumption } from "@energyapp/shared/interfaces";
import {
  isCurrentDay,
  isCurrentHour,
  isCurrentMinute,
  isCurrentMonth,
  isCurrentYear,
} from "@energyapp/utils/timeHelpers";
import { YearDatePicker } from "@energyapp/app/_components/FormItems/antd-year-datepicker";
import { MonthDatePicker } from "@energyapp/app/_components/FormItems/antd-month-datepicker";
import { useSession } from "next-auth/react";
import { YearRangeDatePicker } from "@energyapp/app/_components/FormItems/antd-year-range-datepicker";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import useGetShellyRange from "@energyapp/app/_hooks/queries/shelly/useGetShellyRange";
import useGetShellyConsumptions from "@energyapp/app/_hooks/queries/shelly/useGetShellyConsumptions";
import { CircularProgress } from "@mui/material";
import PeriodBar, { PERIOD } from "../Navigation/period-bar";
import {
  convertAmps,
  convertFrequency,
  convertMilliwatts,
  convertVoltage,
  convertWatts,
  getTemperatureC,
} from "@energyapp/utils/powerHelpers";
import useGetShellyGroup from "@energyapp/app/_hooks/queries/shelly/useGetShellyGroup";
import useGetSolarmanProductions from "@energyapp/app/_hooks/queries/useGetSolarmanProductions";
import { ProductionConsumptionDiffColumn } from "../ColumnRenders/production-consumption-diff";
import { DateNoWrap } from "../ColumnRenders/date-nowrap";
import ShellyRunTable, { formatEnergy, useShellyRuns } from "../Shelly/run-history";
import { formatDuration } from "@energyapp/utils/scheduleDisplay";
import { dateToShortSpotTimeString } from "@energyapp/utils/timeHelpers";
import ShellyDeviceSettings from "../Shelly/device-settings";

dayjs.extend(isSameOrAfter);
dayjs.extend(isSameOrBefore);
dayjs.extend(utc);
dayjs.extend(timezone);

type ShellyConsumptionPageProps = {
  timePeriod: TimePeriod;
  viewType: ShellyViewType;
};

const getDefaultStartDate = (timePeriod: TimePeriod, dateQuery?: Dayjs) => {
  switch (timePeriod) {
    case TimePeriod.PT15M:
      return dayjs().hour(0).minute(0).second(0).millisecond(0);
    case TimePeriod.PT1H:
      if (dateQuery) {
        return dateQuery.hour(0).minute(0).second(0).millisecond(0);
      }
      return dayjs().hour(0).minute(0).second(0).millisecond(0);
    case TimePeriod.P1D:
      return dayjs()
        .startOf("month")
        .hour(0)
        .minute(0)
        .second(0)
        .millisecond(0);
    case TimePeriod.P1M:
      return dayjs().startOf("year").hour(0).minute(0).second(0).millisecond(0);
    case TimePeriod.P1Y:
      return dayjs()
        .add(-5, "year")
        .startOf("year")
        .hour(0)
        .minute(0)
        .second(0)
        .millisecond(0);
    default:
      return dayjs().add(-1, "day").hour(0).minute(0).second(0).millisecond(0);
  }
};

const getDefaultEndDate = (timePeriod: TimePeriod, dateQuery?: Dayjs) => {
  switch (timePeriod) {
    case TimePeriod.PT15M:
      return dayjs().hour(23).minute(59).second(59).millisecond(999);
    case TimePeriod.PT1H:
      if (dateQuery) {
        return dateQuery.hour(23).minute(59).second(59).millisecond(999);
      }
      return dayjs().hour(23).minute(59).second(59).millisecond(999);
    case TimePeriod.P1D:
      return dayjs()
        .endOf("month")
        .hour(23)
        .minute(59)
        .second(59)
        .millisecond(999);
    case TimePeriod.P1M:
      return dayjs()
        .endOf("year")
        .hour(23)
        .minute(59)
        .second(59)
        .millisecond(999);
    case TimePeriod.P1Y:
      return dayjs()
        .endOf("year")
        .hour(23)
        .minute(59)
        .second(59)
        .millisecond(999);
    default:
      return dayjs()
        .add(-1, "day")
        .hour(23)
        .minute(59)
        .second(59)
        .millisecond(999);
  }
};

const getSelectedDate = (date: dayjs.Dayjs) => {
  // Yesterday
  if (date.isSame(dayjs().subtract(1, "day"), "day")) {
    return "yesterday";
  }
  // Today
  else if (date.isSame(dayjs(), "day")) {
    return "today";
  }
  // Tomorrow
  else if (date.isSame(dayjs().add(1, "day"), "day")) {
    return "tomorrow";
  }
  // Other
  else {
    return "";
  }
};

export default function ShellyConsumptionPage({
  timePeriod,
  viewType,
}: ShellyConsumptionPageProps) {
  const params = useParams();
  const deviceId = params.deviceId;
  const groupKey = params.groupKey;
  const shellyId =
    viewType === ShellyViewType.DEVICE
      ? deviceId?.toString()
      : groupKey?.toString();

  const router = useRouter();
  const searchParams = useSearchParams();
  const dateQuery = searchParams.get("date");

  const { data: session } = useSession();
  const [startDate, setStartDate] = useState(
    getDefaultStartDate(timePeriod, dateQuery ? dayjs(dateQuery) : undefined),
  );
  const [endDate, setEndDate] = useState(
    getDefaultEndDate(timePeriod, dateQuery ? dayjs(dateQuery) : undefined),
  );

  const [showNonZero, setShowNonZero] = useState(true);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const utils = api.useUtils();

  // Get the current hour
  const [currentHour, setCurrentHour] = useState(new Date().getHours());
  const [selectedDate, setSelectedDate] = useState(
    getSelectedDate(dateQuery ? dayjs(dateQuery) : dayjs()),
  );

  // Get shelly range
  const { data: shellyRange } = useGetShellyRange({
    timePeriod: timePeriod,
  });

  // Get consumptions
  const {
    data: shellyConsumptions,
    isLoading,
  } = useGetShellyConsumptions({
    timePeriod: timePeriod,
    startTime: startDate,
    endTime: endDate,
    viewType: viewType,
    id: shellyId,
  });

  const { data: group } = useGetShellyGroup({
    groupKey: viewType === ShellyViewType.GROUP ? shellyId : undefined,
  });
  const runs = useShellyRuns({
    target: viewType === ShellyViewType.DEVICE ? "DEVICE" : "GROUP",
    id: shellyId,
    from: startDate,
    to: endDate,
  });

  
  // Get productions
  const {
    data: response,
    isLoading: productionLoading,
  } = useGetSolarmanProductions({
    timePeriod: timePeriod,
    startTime: startDate,
    endTime: endDate,
  });
  const productions = response?.productions ?? [];

  // Prefetch consumptions when date changes
  useEffect(() => {
    // Set an interval to check every 10 seconds if the hour has changed
    const intervalId = setInterval(() => {
      console.log("Checking if the hour has changed");
      const newHour = new Date().getHours();
      if (newHour !== currentHour) {
        // If the hour has changed, update the state and refresh the data
        setCurrentHour(newHour);

        // If the date has changed, change to the current date
        const currentDate = dayjs();
        if (!currentDate.isSame(startDate, "day")) {
          // If the day has changed, update the selected date
          onDateChange(currentDate);
        }
      }
    }, 10 * 1000); // 10 * 1000 ms = 10 seconds

    // Clear the interval when the component unmounts
    return () => clearInterval(intervalId);
  }, [currentHour, startDate, endDate]);

  // When date is changed from the date picker
  const onDateChange = (
    date: string | number | dayjs.Dayjs | Date | null | undefined,
  ) => {
    let startDate = dayjs(date);
    let endDate = dayjs(date);
    switch (timePeriod) {
      case TimePeriod.P1D: {
        startDate = startDate.startOf("month");
        endDate = endDate.endOf("month");
        break;
      }
      case TimePeriod.P1M: {
        startDate = startDate.startOf("year");
        endDate = endDate.endOf("year");
        break;
      }
      case TimePeriod.PT15M:
      case TimePeriod.PT1H: {
        setSelectedDate(getSelectedDate(dayjs(date)));
        break;
      }
    }

    setStartDate(startDate.hour(0).minute(0).second(0).millisecond(0));
    setEndDate(endDate.hour(23).minute(59).second(59).millisecond(999));
  };

  // When selected date from the quick menu changes
  const changeSelectedDate = (selectedDate: string) => {
    setSelectedDate(selectedDate);
    switch (selectedDate) {
      case "yesterday": {
        setStartDate(
          dayjs().add(-1, "day").hour(0).minute(0).second(0).millisecond(0),
        );
        setEndDate(
          dayjs()
            .add(-1, "day")
            .hour(23)
            .minute(59)
            .second(59)
            .millisecond(999),
        );
        break;
      }
      case "today":
      default: {
        setStartDate(dayjs().hour(0).minute(0).second(0).millisecond(0));
        setEndDate(dayjs().hour(23).minute(59).second(59).millisecond(999));
        break;
      }
      case "tomorrow": {
        setStartDate(
          dayjs().add(1, "day").hour(0).minute(0).second(0).millisecond(0),
        );
        setEndDate(
          dayjs().add(1, "day").hour(23).minute(59).second(59).millisecond(999),
        );
        break;
      }
    }
  };

  const onDateRangeChange = (start: Dayjs, end: Dayjs) => {
    setStartDate(
      dayjs(start).startOf("year").hour(0).minute(0).second(0).millisecond(0),
    );
    setEndDate(
      dayjs(end).endOf("year").hour(23).minute(59).second(59).millisecond(999),
    );
  };

  const filters = () => {
    switch (timePeriod) {
      case TimePeriod.PT15M:
      case TimePeriod.PT1H:
        return (
          <Row style={{ paddingBottom: 8 }}>
            <Col flex="auto">
              <DayDatePicker
                value={startDate}
                onChange={onDateChange}
                disabledNextDays={0}
                minDate={session ? shellyRange?.min : undefined}
                maxDate={session ? shellyRange?.max : undefined}
              ></DayDatePicker>
            </Col>
          </Row>
        );
      case TimePeriod.P1D:
        return (
          <Row style={{ paddingBottom: 8 }}>
            <Col flex="auto">
              <MonthDatePicker
                value={startDate}
                onChange={onDateChange}
                minDate={session ? shellyRange?.min : undefined}
                maxDate={session ? shellyRange?.max : undefined}
              ></MonthDatePicker>
            </Col>
          </Row>
        );
      case TimePeriod.P1M:
        return (
          <Row style={{ paddingBottom: 8 }}>
            <Col flex="auto">
              <YearDatePicker
                value={startDate}
                onChange={onDateChange}
                minDate={session ? shellyRange?.min : undefined}
                maxDate={session ? shellyRange?.max : undefined}
              ></YearDatePicker>
            </Col>
          </Row>
        );
      case TimePeriod.P1Y:
        return (
          <Row style={{ paddingBottom: 8 }}>
            <Col flex="auto">
              <YearRangeDatePicker
                startYear={startDate}
                endYear={endDate}
                onChange={onDateRangeChange}
                minDate={session ? shellyRange?.min : undefined}
                maxDate={session ? shellyRange?.max : undefined}
              />
            </Col>
          </Row>
        );
      default:
        return <></>;
    }
  };

  const isCurrentTimePeriod = (
    time: string | number | Date | Dayjs | undefined,
  ) => {
    switch (timePeriod) {
      case TimePeriod.PT15M:
        return isCurrentMinute(time);
      case TimePeriod.PT1H:
        return isCurrentHour(time);
      case TimePeriod.P1D:
        return isCurrentDay(time);
      case TimePeriod.P1M:
        return isCurrentMonth(time);
      case TimePeriod.P1Y:
        return isCurrentYear(time);
      default:
        return false;
    }
  };


  // Filter data based on toggle
  const filteredConsumptions = showNonZero
    ? shellyConsumptions?.consumptions.filter((item) => item.consumption > 0)
    : shellyConsumptions?.consumptions;

  const summary = shellyConsumptions?.summary;
  const title = shellyConsumptions?.title ?? group?.name ?? "";
  const extraValues = (record: ShellyConsumption) => [
    { label: "Lämpötila", value: getTemperatureC(record.avg_temperature_c) },
    { label: "Jännite", value: convertVoltage(record.avg_voltage) },
    { label: "Taajuus", value: convertFrequency(record.avg_freq) },
    { label: "Virta", value: convertAmps(record.avg_current) },
  ];

  const consumptionTable = (
    <>
      <div style={{ textAlign: "left", marginBottom: 8 }}>
        <Switch
          checked={showNonZero}
          onChange={(checked) => setShowNonZero(checked)}
          checkedChildren="Vain kulutus"
          unCheckedChildren="Kaikki rivit"
        />
      </div>
      <Table<ShellyConsumption>
        rowClassName={(record) => (isCurrentTimePeriod(record.time) ? "table-row-current" : "")}
        rowKey="time"
        size="small"
        dataSource={filteredConsumptions}
        pagination={false}
        loading={isLoading}
        expandable={{
          expandRowByClick: true,
          expandedRowRender: (record) => (
            <Space wrap size={[16, 4]}>
              {extraValues(record).map(({ label, value }) => (
                <span key={label}>
                  <Typography.Text type="secondary">{label}: </Typography.Text>
                  {value}
                </span>
              ))}
            </Space>
          ),
        }}
      >
        <Column
          title=""
          dataIndex="time"
          key="current"
          width={24}
          render={(data: string | number | Date) => <>{isCurrentTimePeriod(data) && <CaretRightFilled />}</>}
        />
        <Column
          title="Aika"
          dataIndex="time"
          key="time"
          render={(data: Dayjs) => <DateNoWrap date={data} timePeriod={timePeriod} />}
        />
        <Column
          title="Kulutus"
          dataIndex="consumption"
          key="consumption"
          render={(_data: number, record: ShellyConsumption) => {
            if (productionLoading) {
              return <CircularProgress size={16} />;
            }
            const production = productions.find((prod) => dayjs(prod.time).isSame(dayjs(record.time)));
            return ProductionConsumptionDiffColumn({
              production: production?.production ?? 0,
              consumption: record.consumption,
              time: dayjs(production?.time ?? record.time),
              timePeriod,
            });
          }}
        />
        <Column
          title="Teho"
          dataIndex="avg_apower"
          key="avg_apower"
          align="right"
          render={(data: number) => convertWatts(data)}
        />
      </Table>
    </>
  );

  return (
    <Space orientation="vertical" size={12} style={{ width: "calc(100vw - 32px)", maxWidth: 960 }}>
      <Row align="middle" wrap={false} gutter={8}>
        <Col flex="none">
          <Button
            type="text"
            icon={<ArrowLeftOutlined />}
            onClick={() => router.push("/consumptions/shelly")}
            aria-label="Takaisin laitevalintaan"
          />
        </Col>
        <Col flex="auto" style={{ minWidth: 0, textAlign: "left" }}>
          <Typography.Title level={4} style={{ margin: 0 }} ellipsis>
            {title}
          </Typography.Title>
        </Col>
        {viewType === ShellyViewType.DEVICE && (
          <Col flex="none">
            <Button icon={<SettingOutlined />} onClick={() => setSettingsOpen(true)}>
              Asetukset
            </Button>
          </Col>
        )}
      </Row>

      {viewType === ShellyViewType.GROUP && group && group.devices.length > 0 && (
        <div style={{ textAlign: "left" }}>
          {group.devices.map((device) => (
            <Tag
              key={device.accessId}
              style={{ cursor: "pointer", marginBottom: 4 }}
              onClick={() => router.push(`/consumptions/shelly/device/${device.accessId}`)}
            >
              {device.accessName ?? device.accessId}
            </Tag>
          ))}
        </div>
      )}

      <PeriodBar
        value={timePeriod}
        onChange={(value) => router.push(`${value}`)}
        style={{ marginBottom: 0 }}
        block
        options={[
          { value: TimePeriod.P1Y, ...PERIOD.year },
          { value: TimePeriod.P1M, ...PERIOD.month },
          { value: TimePeriod.P1D, ...PERIOD.day },
          { value: TimePeriod.PT1H, ...PERIOD.hour },
          { value: TimePeriod.PT15M, ...PERIOD.min15 },
        ]}
      />

      <Row gutter={8} align="middle" wrap={false}>
        {(timePeriod === TimePeriod.PT15M || timePeriod === TimePeriod.PT1H) && (
          <Col flex="none">
            <PeriodBar
              value={selectedDate}
              onChange={changeSelectedDate}
              style={{ marginBottom: 0 }}
              options={[
                { value: "yesterday", label: "Eilen" },
                { value: "today", label: "Tänään" },
              ]}
            />
          </Col>
        )}
        <Col flex="auto" style={{ minWidth: 0 }}>
          {filters()}
        </Col>
      </Row>

      <Row gutter={[8, 8]}>
        <Col xs={12} sm={8}>
          <Card size="small">
            <Statistic title="Kulutus yhteensä" value={summary ? convertMilliwatts(summary.total) : "–"} />
          </Card>
        </Col>
        <Col xs={12} sm={8}>
          <Card size="small">
            <Statistic
              title={
                summary?.highest?.consumption
                  ? `Suurin ${dateToShortSpotTimeString(summary.highest.time, timePeriod)}`
                  : "Suurin kulutus"
              }
              value={summary?.highest?.consumption ? convertMilliwatts(summary.highest.consumption) : "–"}
            />
          </Card>
        </Col>
        <Col xs={24} sm={8}>
          <Card size="small">
            <Statistic
              title={`Kulutusjaksot (${runs.runs.length})`}
              value={runs.runs.length ? `${formatDuration(runs.totalMs)} · ${formatEnergy(runs.totalWh)}` : "–"}
            />
          </Card>
        </Col>
      </Row>

      <Tabs
        defaultActiveKey="consumption"
        items={[
          { key: "consumption", label: "Kulutus", children: consumptionTable },
          {
            key: "runs",
            label: `Kulutusjaksot${runs.runs.length ? ` (${runs.runs.length})` : ""}`,
            children: <ShellyRunTable query={runs} />,
          },
        ]}
      />

      {viewType === ShellyViewType.DEVICE && (
        <Modal
          title="Laitteen asetukset"
          open={settingsOpen}
          onCancel={() => setSettingsOpen(false)}
          footer={null}
          destroyOnHidden
        >
          <ShellyDeviceSettings deviceId={shellyId} onSaved={() => setSettingsOpen(false)} />
        </Modal>
      )}
    </Space>
  );
}
