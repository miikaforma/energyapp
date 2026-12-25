"use client";

// The app bar: one row of live values (each a link to its page), a panel with
// every value and sensor, and the account menu with the household switch.
// Readings older than STALE_MIN are dimmed and show their age.
import { useState, type ReactNode } from "react";
import Link from "next/link";
import { type Session } from "next-auth";
import dayjs, { type Dayjs } from "dayjs";
import EuroIcon from "@mui/icons-material/Euro";
import BoltIcon from "@mui/icons-material/ElectricBolt";
import SolarPowerIcon from "@mui/icons-material/SolarPower";
import ThermostatIcon from "@mui/icons-material/Thermostat";
import { type homewizard_measurements } from "@energyapp/generated/client";
import { type IUserAccessResponse } from "@energyapp/shared/interfaces";
import { HOUSEHOLD_COOKIE } from "@energyapp/shared/constants";
import { api } from "@energyapp/trpc/react";
import useGetCurrentSpotPrice from "@energyapp/app/_hooks/queries/useGetCurrentSpotPrice";
import useGetLatestSolarmanProduction from "@energyapp/app/_hooks/queries/useGetLatestSolarmanProduction";
import useGetRuuviDevicesWithInfo from "@energyapp/app/_hooks/queries/ruuvi/useGetRuuviDevicesWithInfo";
import useHomewizardSubscription from "@energyapp/app/_hooks/subscriptions/useHomewizardSubscription";
import usePriceLevel from "@energyapp/app/_hooks/usePriceLevel";
import { roleLabels } from "@energyapp/app/_components/Households/household-display";

type Props = {
  session: Session | null;
  userAccesses: IUserAccessResponse[];
  homeWizardData: homewizard_measurements | null;
  householdSelection: HouseholdSelection | null;
};

export type HouseholdSelection = {
  households: { id: number; name: string }[];
  selectedId: number | null;
  role: string | null;
  isInstanceAdmin: boolean;
};

type Time = Date | string | Dayjs;
const fmt = (n: number, d = 1) =>
  n.toLocaleString("fi-FI", {
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  });
const watts = (w: number) =>
  Math.abs(w) >= 1000 ? `${fmt(w / 1000, 2)} kW` : `${Math.round(w)} W`;
const tempColor = (t: number) =>
  t < 0 ? "#67e8f9" : t < 15 ? "#86efac" : t < 25 ? "#fde047" : "#fca5a5";
/** Older than this, a reading is shown dimmed with its age. */
const STALE_MIN = 30;
const isStale = (t: Time) => dayjs().diff(dayjs(t), "minute") > STALE_MIN;
const age = (t: Time) => {
  const m = dayjs().diff(dayjs(t), "minute");
  if (m < 1) return "nyt";
  if (m < 60) return `${m} min sitten`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h} h sitten`;
  const d = Math.floor(h / 24);
  return d < 60 ? `${d} pv sitten` : `${Math.floor(d / 30)} kk sitten`;
};

const AIR_MAC = "C6D1A71DE3F8";
type Sensor = {
  id: string;
  name: string;
  temperature: number;
  humidity: number | null;
  time: Time;
  /** The user has an active (not muted) Ruuvi alert for it (#65). */
  alert: boolean;
};
type Live = {
  price: { value: number; noVat: number; slot: string; color: string } | null;
  solar: { watts: number; time: Time } | null;
  power: { total: number; phases: number[]; time: Time } | null;
  sensors: Sensor[];
  main: Sensor | undefined;
};

function useLive({ userAccesses, homeWizardData }: Props): Live {
  const has = (type: string) => userAccesses.some((a) => a.type === type);
  const level = usePriceLevel();
  const { data: price } = useGetCurrentSpotPrice();
  const { data: solar } = useGetLatestSolarmanProduction({
    enabled: has("SOLARMAN"),
  });
  const { data: devices } = useGetRuuviDevicesWithInfo({
    enabled: has("RUUVI"),
  });
  const { data: alerts } = api.ruuviAlert.active.useQuery(undefined, {
    enabled: has("RUUVI"),
    refetchInterval: 60_000,
  });
  const alerting = new Set((alerts ?? []).filter((a) => !a.muted).map((a) => a.accessId));
  const [hw, setHw] = useState<homewizard_measurements | null>(homeWizardData);
  useHomewizardSubscription((d) => setHw(d), has("HOMEWIZARD"));

  const sensors: Sensor[] = (devices ?? [])
    .filter((d) => d.latestData?.temperature != null)
    .map((d) => ({
      id: d.accessId,
      name: d.serviceAccess.accessName ?? d.accessId,
      temperature: Number(d.latestData!.temperature),
      humidity:
        d.latestData!.humidity == null ? null : Number(d.latestData!.humidity),
      time: d.latestData!.time,
      alert: alerting.has(d.accessId),
    }));

  return {
    price: price
      ? {
          value: price.price_with_tax,
          noVat: price.price,
          slot: `${dayjs(price.time).format("HH:mm")}–${dayjs(price.time).add(15, "minute").format("HH:mm")}`,
          color: level(price.price_with_tax, "spot").color,
        }
      : null,
    solar:
      has("SOLARMAN") && solar
        ? { watts: solar.output_power_active, time: solar.time }
        : null,
    power:
      has("HOMEWIZARD") && hw
        ? {
            total: hw.power_w ?? 0,
            phases: [
              hw.power_l1_w ?? 0,
              hw.power_l2_w ?? 0,
              hw.power_l3_w ?? 0,
            ],
            time: hw.timestamp,
          }
        : null,
    sensors,
    main: sensors.find((s) => s.id.includes(AIR_MAC)) ?? sensors[0],
  };
}

const selectHousehold = (id: number) => {
  document.cookie = `${HOUSEHOLD_COOKIE}=${id}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
  window.location.reload();
};

const bar =
  "sticky top-0 z-[1100] w-full border-b border-white/10 bg-[#1b1b1b] text-white";
const iconSx = { fontSize: 15 };

/* ---------- shared pieces ---------- */

/** A red dot in the corner: the user has an active Ruuvi alert here. */
const AlertDot = () => (
  <span aria-label="Hälytys" className="absolute right-1 top-1 h-2 w-2 rounded-full bg-red-500" />
);

/** One live value: big number, small caption; dimmed with its age when stale. */
function Stat({
  href,
  icon,
  value,
  caption,
  color,
  time,
  alert,
}: {
  href: string;
  icon: ReactNode;
  value: ReactNode;
  caption: ReactNode;
  color: string;
  time?: Time;
  alert?: boolean;
}) {
  const stale = time ? isStale(time) : false;
  return (
    <Link
      href={href}
      className="relative flex min-w-0 flex-1 flex-col items-center rounded-lg px-1 py-1 hover:bg-white/10"
    >
      {alert && <AlertDot />}
      <span
        className={`flex items-center gap-1 whitespace-nowrap text-[15px] font-semibold tabular-nums ${stale ? "opacity-40" : ""}`}
        style={{ color }}
      >
        {icon}
        {value}
      </span>
      <span
        className={`max-w-full truncate text-[10px] ${stale ? "text-amber-400" : "text-gray-500"}`}
      >
        {stale && time ? age(time) : caption}
      </span>
    </Link>
  );
}

/** Three tiny bars for L1–L3; import is drawn upwards in green, use in pink. */
function Phases({ phases }: { phases: number[] }) {
  const max = Math.max(1000, ...phases.map(Math.abs));
  return (
    <span
      className="flex h-2.5 items-end gap-[2px]"
      aria-label={phases.map((p, i) => `L${i + 1} ${watts(p)}`).join(", ")}
    >
      {phases.map((p, i) => (
        <span
          key={i}
          className="w-1 rounded-sm"
          style={{
            height: `${Math.max(15, (Math.abs(p) / max) * 100)}%`,
            background: p < 0 ? "#86efac" : "#f9a8d4",
          }}
        />
      ))}
    </span>
  );
}

function AccountMenu({
  session,
  households,
}: {
  session: Session | null;
  households: HouseholdSelection | null;
}) {
  const [open, setOpen] = useState(false);
  if (!session)
    return (
      <Link
        href="/api/auth/signin"
        className="shrink-0 whitespace-nowrap rounded-md bg-white/10 px-3 py-1 text-sm font-semibold"
      >
        Kirjaudu sisään
      </Link>
    );
  const initial = (session.user?.name ?? session.user?.email ?? "?")
    .slice(0, 1)
    .toUpperCase();
  const current = households?.households.find(
    (h) => h.id === households.selectedId,
  );
  return (
    <div className="relative shrink-0">
      <button
        onClick={() => setOpen((o) => !o)}
        className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-sm font-semibold"
        aria-label="Tili"
        aria-expanded={open}
      >
        {initial}
      </button>
      {open && <div className="fixed inset-0 z-0" onClick={() => setOpen(false)} />}
      {open && (
        <div
          className="absolute right-0 top-10 z-10 w-56 rounded-xl bg-[#262626] p-2 text-sm shadow-2xl ring-1 ring-white/10"
          onClick={() => setOpen(false)}
        >
          <div className="px-2 py-1">
            <div className="truncate font-semibold">
              {session.user?.name ?? session.user?.email}
            </div>
            {session.user?.name && session.user.email && (
              <div className="truncate text-xs text-gray-400">
                {session.user.email}
              </div>
            )}
            {current && (
              <div className="truncate text-xs text-gray-400">
                {current.name}:{" "}
                {households?.role
                  ? roleLabels[households.role]
                  : "jaettu käyttö"}
              </div>
            )}
            {households?.isInstanceAdmin && (
              <div className="text-xs text-gray-400">
                Järjestelmän ylläpitäjä
              </div>
            )}
          </div>
          {households && households.households.length > 1 && (
            <>
              <div className="px-2 pt-2 text-[10px] uppercase tracking-wide text-gray-500">
                Kotitalous
              </div>
              {households.households.map((h) => (
                <button
                  key={h.id}
                  onClick={() =>
                    h.id !== households.selectedId && selectHousehold(h.id)
                  }
                  className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 hover:bg-white/10"
                >
                  {h.name}
                  {h.id === households.selectedId && (
                    <span className="text-sky-400">✓</span>
                  )}
                </button>
              ))}
            </>
          )}
          <div className="my-1 border-t border-white/10" />
          <Link
            href="/settings"
            className="block rounded-lg px-2 py-1.5 hover:bg-white/10"
          >
            Asetukset
          </Link>
          <Link
            href="/api/auth/signout"
            className="block rounded-lg px-2 py-1.5 hover:bg-white/10"
          >
            Kirjaudu ulos
          </Link>
        </div>
      )}
    </div>
  );
}

function Stats({ live }: { live: Live }) {
  return (
    <>
      {live.price && (
        <Stat
          href="/spotPrices/PT15M"
          icon={<EuroIcon sx={iconSx} />}
          value={fmt(live.price.value, 2)}
          caption={`c/kWh · ${live.price.slot.slice(0, 5)}`}
          color={live.price.color}
        />
      )}
      {live.power && (
        <Stat
          href="/homewizard"
          icon={<Phases phases={live.power.phases} />}
          value={watts(live.power.total)}
          caption={live.power.total < 0 ? "myynti" : "kulutus"}
          color={live.power.total < 0 ? "#86efac" : "#f9a8d4"}
          time={live.power.time}
        />
      )}
      {live.solar && (
        <Stat
          href="/productions/solarman/PT15M"
          icon={<SolarPowerIcon sx={iconSx} />}
          value={watts(live.solar.watts)}
          caption="aurinko"
          color="#fcd34d"
          time={live.solar.time}
        />
      )}
      {live.main && (
        <Stat
          href={`/statistics/ruuvi/${live.main.id}`}
          icon={<ThermostatIcon sx={iconSx} />}
          value={`${fmt(live.main.temperature)}°`}
          caption={live.main.name}
          color={tempColor(live.main.temperature)}
          time={live.main.time}
          alert={live.main.alert}
        />
      )}
    </>
  );
}

/* ---------- panel with every value and sensor ---------- */
function Tile({
  href,
  label,
  value,
  sub,
  color,
  time,
  alert,
}: {
  href: string;
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  color: string;
  time?: Time;
  alert?: boolean;
}) {
  const stale = time ? isStale(time) : false;
  return (
    <Link
      href={href}
      className={`relative flex min-w-0 flex-col rounded-xl px-3 py-2 ring-1 hover:bg-white/10 ${alert ? "bg-red-500/10 ring-red-500/50" : "bg-white/5 ring-white/10"}`}
    >
      {alert && <AlertDot />}
      <span className="truncate text-[11px] text-gray-400">{label}</span>
      <span
        className={`text-lg font-semibold tabular-nums ${stale ? "opacity-40" : ""}`}
        style={{ color }}
      >
        {value}
      </span>
      <span
        className={`truncate text-[11px] ${stale ? "text-amber-400" : "text-gray-500"}`}
      >
        {stale && time ? age(time) : sub}
      </span>
    </Link>
  );
}

export default function MenuAppBar(props: Props) {
  const live = useLive(props);
  const [open, setOpen] = useState(false);
  return (
    <div className={bar}>
      <div className="mx-auto flex max-w-5xl items-center gap-1 px-2 py-1">
        <div className="flex min-w-0 flex-1">
          <Stats live={live} />
        </div>
        {props.session && (
          <button
            onClick={() => setOpen((o) => !o)}
            className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-gray-300 hover:bg-white/10"
            aria-expanded={open}
            aria-label="Näytä kaikki"
          >
            {open ? "▴" : "▾"}
            {/* An alert on a sensor that isn't shown in the bar itself. */}
            {live.sensors.some((sensor) => sensor.alert && sensor.id !== live.main?.id) && <AlertDot />}
          </button>
        )}
        <AccountMenu
          session={props.session}
          households={props.householdSelection}
        />
      </div>
      {open && <div className="fixed inset-0 z-0" onClick={() => setOpen(false)} />}
      {open && (
        <div
          className="absolute inset-x-0 top-full z-10 max-h-[75vh] overflow-y-auto border-b border-white/10 bg-[#1b1b1b] p-3 shadow-2xl"
          onClick={() => setOpen(false)}
        >
          <div className="mx-auto grid max-w-5xl grid-cols-2 gap-2 sm:grid-cols-4">
            {live.price && (
              <Tile
                href="/spotPrices/PT15M"
                label={`Spot ${live.price.slot}`}
                value={`${fmt(live.price.value, 2)} c`}
                sub={`alv 0 % ${fmt(live.price.noVat, 2)}`}
                color={live.price.color}
              />
            )}
            {live.power && (
              <Tile
                href="/homewizard"
                label="Kulutus nyt"
                value={watts(live.power.total)}
                sub={age(live.power.time)}
                color="#f9a8d4"
                time={live.power.time}
              />
            )}
            {live.power?.phases.map((p, i) => (
              <Tile
                key={i}
                href="/homewizard"
                label={`Vaihe L${i + 1}`}
                value={watts(p)}
                color={p < 0 ? "#86efac" : "#f9a8d4"}
                time={live.power!.time}
              />
            ))}
            {live.solar && (
              <Tile
                href="/productions/solarman/PT15M"
                label="Aurinko"
                value={watts(live.solar.watts)}
                sub={age(live.solar.time)}
                color="#fcd34d"
                time={live.solar.time}
              />
            )}
            {live.sensors.map((s) => (
              <Tile
                key={s.id}
                href={`/statistics/ruuvi/${s.id}`}
                label={s.name}
                value={`${fmt(s.temperature)} °C`}
                sub={`${s.humidity != null ? `${fmt(s.humidity, 0)} % · ` : ""}${age(s.time)}`}
                color={tempColor(s.temperature)}
                time={s.time}
                alert={s.alert}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
