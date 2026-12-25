"use client";

import { useEffect, useState } from "react";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { Button, Drawer, Dropdown, Input, InputNumber, Switch } from "antd";
import { BellFilled, BellOutlined } from "@ant-design/icons";
import toast from "react-hot-toast";
import { api } from "@energyapp/trpc/react";
import {
  formatMetricValue,
  isLimitMetric,
  LIMIT_METRICS,
  METRIC_LABELS,
  MUTED_FOREVER,
  OFFLINE_MINUTES,
  type RuuviAlertMetric,
} from "@energyapp/shared/ruuviAlerts";
import { ruuviCard } from "./device-views";

dayjs.extend(utc);
dayjs.extend(timezone);

// The user's own alert rules for one Ruuvi sensor (#64), opened from the bell
// in the sensor page's header.

type Rule = {
  id: number;
  metric: RuuviAlertMetric;
  enabled: boolean;
  lowLimit: number | null;
  highLimit: number | null;
  offlineMinutes: number | null;
  description: string | null;
  ignoreQuietHours: boolean;
  mutedUntil: Date | null;
  activeSince: Date | null;
  activeSide: string | null;
  activeValue: number | null;
};

type Draft = {
  enabled: boolean;
  lowLimit: number | null;
  highLimit: number | null;
  offlineMinutes: number;
  description: string;
  ignoreQuietHours: boolean;
};

const ORDER: RuuviAlertMetric[] = ["TEMPERATURE", "HUMIDITY", "CO2", "PM25", "OFFLINE", "BATTERY"];

const durationText = (since: Date) => {
  const minutes = Math.max(0, dayjs().diff(since, "minute"));
  const hours = Math.floor(minutes / 60);
  return hours > 0 ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
};

/** What an active alert is, e.g. "Alle 5,0 °C · 12 min". */
export const describeAlert = (alert: { metric: RuuviAlertMetric; side: string | null; limit: number | null; since: Date }) => {
  const duration = durationText(alert.since);
  if (alert.metric === "OFFLINE") return `Ei dataa · ${duration}`;
  if (alert.metric === "BATTERY") return "Paristo vähissä";
  const limit = alert.limit !== null && isLimitMetric(alert.metric) ? formatMetricValue(alert.metric, alert.limit) : "";
  const label = alert.metric === "TEMPERATURE" ? "" : `${LIMIT_METRICS[alert.metric].label} `;
  return `${label}${alert.side === "low" ? "alle" : "yli"} ${limit} · ${duration}`.replace(/^./, (c) => c.toUpperCase());
};

const mutedText = (mutedUntil: Date) =>
  new Date(mutedUntil).getTime() >= MUTED_FOREVER.getTime()
    ? "Hiljennetty, kunnes kytket takaisin"
    : `Hiljennetty ${dayjs(mutedUntil).tz("Europe/Helsinki").format("D.M. HH:mm")} asti`;

const draftOf = (metric: RuuviAlertMetric, rule?: Rule): Draft => ({
  enabled: rule?.enabled ?? true,
  lowLimit: rule ? rule.lowLimit : isLimitMetric(metric) ? LIMIT_METRICS[metric].suggestion.low : null,
  highLimit: rule ? rule.highLimit : isLimitMetric(metric) ? LIMIT_METRICS[metric].suggestion.high : null,
  offlineMinutes: rule?.offlineMinutes ?? OFFLINE_MINUTES.default,
  description: rule?.description ?? "",
  ignoreQuietHours: rule?.ignoreQuietHours ?? false,
});

function RuleCard({ deviceId, metric, rule }: { deviceId: string; metric: RuuviAlertMetric; rule?: Rule }) {
  const utils = api.useUtils();
  const [open, setOpen] = useState(Boolean(rule));
  const [draft, setDraft] = useState<Draft>(() => draftOf(metric, rule));
  useEffect(() => {
    setDraft(draftOf(metric, rule));
    setOpen(Boolean(rule));
  }, [metric, rule]);

  const refresh = () => {
    void utils.ruuviAlert.forSensor.invalidate({ accessId: deviceId });
    void utils.ruuviAlert.mine.invalidate();
    void utils.ruuviAlert.active.invalidate();
  };
  const onError = (error: { message: string }) => toast.error(error.message);
  const save = api.ruuviAlert.save.useMutation({ onSuccess: () => { refresh(); toast.success("Hälytys tallennettu"); }, onError });
  const mute = api.ruuviAlert.mute.useMutation({ onSuccess: refresh, onError });
  const remove = api.ruuviAlert.remove.useMutation({ onSuccess: () => { refresh(); toast.success("Hälytys poistettu"); }, onError });

  const submit = (next: Draft) =>
    save.mutate({
      accessId: deviceId,
      metric,
      enabled: next.enabled,
      lowLimit: next.lowLimit,
      highLimit: next.highLimit,
      offlineMinutes: metric === "OFFLINE" ? next.offlineMinutes : null,
      description: next.description.trim() || null,
      ignoreQuietHours: next.ignoreQuietHours,
    });

  const saved = draftOf(metric, rule);
  const dirty = !rule || JSON.stringify(saved) !== JSON.stringify(draft);
  const muted = rule?.mutedUntil && new Date(rule.mutedUntil) > new Date();
  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
  const limit = isLimitMetric(metric) ? LIMIT_METRICS[metric] : null;

  return (
    <div className={`${ruuviCard} flex flex-col gap-3`}>
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{METRIC_LABELS[metric]}</div>
          {rule?.activeSince && rule.enabled && (
            <div className="text-xs text-red-300">
              Hälytys päällä: {describeAlert({ metric, side: rule.activeSide, since: rule.activeSince, limit: rule.activeSide === "low" ? rule.lowLimit : rule.highLimit })}
            </div>
          )}
          {muted && <div className="text-xs text-amber-300">{mutedText(rule.mutedUntil!)}</div>}
        </div>
        <Switch
          checked={rule ? rule.enabled : open}
          loading={save.isLoading}
          aria-label={`${METRIC_LABELS[metric]} käytössä`}
          onChange={(checked) => {
            if (!rule) {
              setOpen(checked);
              return;
            }
            // An existing rule turns on and off right away, with its saved values.
            submit({ ...saved, enabled: checked });
          }}
        />
      </div>

      {(open || rule) && (rule?.enabled ?? true) && (
        <>
          {limit && (
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-xs text-gray-400">
                Alle
                <InputNumber
                  value={draft.lowLimit}
                  min={limit.min}
                  max={limit.max}
                  step={limit.step}
                  decimalSeparator=","
                  suffix={limit.unit}
                  placeholder="ei rajaa"
                  onChange={(value) => set({ lowLimit: value ?? null })}
                  style={{ width: "100%" }}
                />
              </label>
              <label className="flex flex-col gap-1 text-xs text-gray-400">
                Yli
                <InputNumber
                  value={draft.highLimit}
                  min={limit.min}
                  max={limit.max}
                  step={limit.step}
                  decimalSeparator=","
                  suffix={limit.unit}
                  placeholder="ei rajaa"
                  onChange={(value) => set({ highLimit: value ?? null })}
                  style={{ width: "100%" }}
                />
              </label>
            </div>
          )}

          {metric === "OFFLINE" && (
            <div className="flex flex-col gap-1 text-xs text-gray-400">
              Kun mittauksia ei ole tullut
              <div className="flex flex-wrap items-center gap-2">
                {OFFLINE_MINUTES.presets.map((minutes) => (
                  <Button
                    key={minutes}
                    size="small"
                    type={draft.offlineMinutes === minutes ? "primary" : "default"}
                    onClick={() => set({ offlineMinutes: minutes })}
                  >
                    {minutes < 60 ? `${minutes} min` : `${minutes / 60} h`}
                  </Button>
                ))}
                <InputNumber
                  size="small"
                  value={draft.offlineMinutes}
                  min={OFFLINE_MINUTES.min}
                  max={OFFLINE_MINUTES.max}
                  suffix="min"
                  onChange={(value) => set({ offlineMinutes: value ?? OFFLINE_MINUTES.default })}
                  style={{ width: 100 }}
                />
              </div>
            </div>
          )}

          {metric === "BATTERY" && (
            <div className="text-xs text-gray-400">
              Ilmoittaa, kun paristo on ollut tunnin alle 2,5 V. Pakkasella jännite laskee itsestään, joten raja on silloin
              alempi: 2,3 V alle 0 °C:ssa ja 2,0 V alle −20 °C:ssa. Uusi ilmoitus vasta pariston vaihdon jälkeen.
            </div>
          )}

          <Input
            value={draft.description}
            maxLength={200}
            placeholder="Oma viesti ilmoitukseen (valinnainen)"
            onChange={(event) => set({ description: event.target.value })}
          />

          {metric !== "BATTERY" && (
            <label className="flex items-center justify-between gap-3 text-sm">
              Hälytä myös hiljaisina tunteina
              <Switch size="small" checked={draft.ignoreQuietHours} onChange={(checked) => set({ ignoreQuietHours: checked })} />
            </label>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button type="primary" disabled={!dirty} loading={save.isLoading} onClick={() => submit({ ...draft, enabled: true })}>
              Tallenna
            </Button>
            {rule && (
              <>
                {muted ? (
                  <Button onClick={() => mute.mutate({ id: rule.id, duration: "off" })} loading={mute.isLoading}>
                    Poista hiljennys
                  </Button>
                ) : (
                  <Dropdown
                    trigger={["click"]}
                    menu={{
                      items: [
                        { key: "1h", label: "1 tunniksi" },
                        { key: "8h", label: "8 tunniksi" },
                        { key: "24h", label: "24 tunniksi" },
                        { key: "forever", label: "Kunnes kytken takaisin" },
                      ],
                      onClick: ({ key }) => mute.mutate({ id: rule.id, duration: key as "1h" | "8h" | "24h" | "forever" }),
                    }}
                  >
                    <Button loading={mute.isLoading}>Hiljennä</Button>
                  </Dropdown>
                )}
                <Button danger type="text" className="ml-auto" loading={remove.isLoading} onClick={() => remove.mutate({ id: rule.id })}>
                  Poista
                </Button>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

export function RuuviAlertRules({ deviceId }: { deviceId: string }) {
  const { data, isLoading, isError } = api.ruuviAlert.forSensor.useQuery({ accessId: deviceId });
  if (isLoading) return <div className="py-6 text-center text-gray-400">Ladataan…</div>;
  if (isError || !data) return <div className="py-6 text-center text-red-300">Hälytysten haku epäonnistui.</div>;
  const metrics = ORDER.filter((metric) => data.metrics.includes(metric));
  return (
    <div className="flex flex-col gap-3">
      <div className="text-xs text-gray-400">
        Hälytykset ovat omiasi: muut eivät näe niitä. Raja-arvon pitää olla ylittynyt 5 minuuttia ennen ilmoitusta, ja
        palautumisesta tulee oma ilmoitus. Ilmoitukset tulevat laitteille, joilla ne on otettu käyttöön kohdassa
        Asetukset → Ilmoitukset.
      </div>
      {metrics.map((metric) => (
        <RuleCard key={metric} deviceId={deviceId} metric={metric} rule={data.rules.find((rule) => rule.metric === metric) as Rule | undefined} />
      ))}
    </div>
  );
}

/** The bell in the sensor page's header; filled when the user has rules, with a dot for an active alert. */
export function RuuviAlertButton({ deviceId, name }: { deviceId: string; name?: string | null }) {
  const [open, setOpen] = useState(false);
  const { data: rules } = api.ruuviAlert.forSensor.useQuery({ accessId: deviceId });
  const { data: active } = api.ruuviAlert.active.useQuery(undefined, { refetchInterval: 60_000 });
  const hasRules = (rules?.rules ?? []).some((rule) => rule.enabled);
  const alerting = (active ?? []).some((alert) => alert.accessId === deviceId && !alert.muted);
  return (
    <>
      <button
        type="button"
        aria-label="Hälytykset"
        title="Hälytykset"
        onClick={() => setOpen(true)}
        className={`relative ml-auto flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-xl transition hover:bg-white/10 ${
          hasRules ? "text-white" : "text-gray-400"
        }`}
      >
        {hasRules ? <BellFilled /> : <BellOutlined />}
        {alerting && <span className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-[#121212]" />}
      </button>
      <Drawer
        open={open}
        onClose={() => setOpen(false)}
        title={`Hälytykset${name ? ` – ${name}` : ""}`}
        size="min(480px, 100vw)"
        destroyOnHidden
      >
        <RuuviAlertRules deviceId={deviceId} />
      </Drawer>
    </>
  );
}

/** The user's active alerts for one sensor, as red badges (#65). */
export function RuuviAlertBadges({ deviceId }: { deviceId: string }) {
  const { data: active } = api.ruuviAlert.active.useQuery(undefined, { refetchInterval: 60_000 });
  const alerts = (active ?? []).filter((alert) => alert.accessId === deviceId);
  if (alerts.length === 0) return null;
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {alerts.map((alert) => (
        <span
          key={alert.id}
          className={`rounded-full px-2 py-0.5 text-xs font-medium ${alert.muted ? "bg-white/10 text-gray-400" : "bg-red-500/20 text-red-200 ring-1 ring-red-500/40"}`}
          title={alert.muted ? "Hiljennetty" : undefined}
        >
          {describeAlert({ metric: alert.metric, side: alert.side, limit: alert.limit, since: alert.since })}
          {alert.muted ? " · hiljennetty" : ""}
        </span>
      ))}
    </div>
  );
}
