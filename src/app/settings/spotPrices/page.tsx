"use client";

import { type MutableRefObject, type ReactNode, useMemo, useRef } from "react";
import dayjs from "dayjs";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { Button, Form, Input, InputNumber, Segmented, Slider, Switch, type SliderSingleProps } from "antd";
import { SaveOutlined } from "@ant-design/icons";
import SimpleSnackbar from "@energyapp/app/_components/snackbar";
import useSettingsForm, { type SettingsFormValues } from "@energyapp/app/_hooks/forms/useSettingsForm";
import { useSettingsStore } from "@energyapp/app/_stores/settings/settings";
import { useMeteringPointStore } from "@energyapp/app/_stores/meteringPoint/meteringPoint";
import MeteringPointPicker from "@energyapp/app/_components/FormItems/metering-point-picker";
import {
  formatHours,
  formatNumber,
  getContractTypeLabel,
  usesMargin,
} from "@energyapp/app/_components/Contracts/contract-display";
import { api } from "@energyapp/trpc/react";
import { type PriceThresholdLimits } from "@energyapp/shared/interfaces";
import { DEFAULT_PRICE_THRESHOLDS } from "@energyapp/utils/spotPriceDay";

const card = "w-full rounded-2xl bg-white/5 p-4 text-left ring-1 ring-white/10";
const cKWh = <span>c/kWh</span>;

/** Slider positions → hours for the night transfer range (21–9). */
const marks: Record<number, number> = { 0: 21, 1: 22, 2: 23, 3: 0, 4: 1, 5: 2, 6: 3, 7: 4, 8: 5, 9: 6, 10: 7, 11: 8, 12: 9 };

const sliderFormatter: NonNullable<SliderSingleProps["tooltip"]>["formatter"] = (value) =>
  value !== undefined && value in marks ? `klo ${marks[value]?.toString().padStart(2, "0")}` : value;

function Section({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <section className={card}>
      <h2 className="text-lg font-semibold">{title}</h2>
      {description && <p className="mb-3 mt-1 text-sm text-gray-400">{description}</p>}
      {children}
    </section>
  );
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <>
      <span className="text-gray-400">{label}</span>
      <span className="text-right tabular-nums">{value}</span>
    </>
  );
}

/** The contract valid now for the chosen consumption metering point. */
function CurrentContract() {
  const meteringPointEan = useMeteringPointStore((state) => state.selected.AG01);
  const now = useMemo(() => dayjs().startOf("minute"), []);
  const { data, isLoading } = api.contract.getPricingContracts.useQuery({
    startTime: now.toISOString(),
    endTime: now.toISOString(),
    meteringPointEan,
  });
  if (isLoading) return <div className="text-sm text-gray-400">Ladataan sopimusta…</div>;
  if (!data?.meteringPointEan) {
    return (
      <div className="text-sm text-amber-300">
        Valitussa kotitaloudessa ei ole kulutuksen mittapaikkaa, joten hinnat lasketaan omilla asetuksilla.
      </div>
    );
  }
  const contract = data.contracts[0];
  if (!contract) {
    return (
      <div className="text-sm text-amber-300">
        Mittapaikalla ei ole nyt voimassa olevaa sopimusta, joten hinnat lasketaan omilla asetuksilla.{" "}
        <Link href="/settings/meteringPoints" className="text-sky-300">
          Lisää sopimus
        </Link>
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
      <Row label="Sopimus" value={getContractTypeLabel(contract.contract_type)} />
      <Row
        label="Voimassa"
        value={`${dayjs(contract.start_date).format("D.M.YYYY")} – ${contract.end_date ? dayjs(contract.end_date).format("D.M.YYYY") : "toistaiseksi"}`}
      />
      {usesMargin(contract.contract_type) && <Row label="Marginaali" value={`${formatNumber(contract.margin)} c/kWh`} />}
      <Row label="Siirto päivä" value={`${formatNumber(contract.day_fee_transfer)} c/kWh`} />
      <Row label="Siirto yö" value={`${formatNumber(contract.night_fee_transfer)} c/kWh`} />
      <Row
        label="Yöaika (siirto)"
        value={formatHours(
          contract.night_start_hour_transfer ?? contract.night_start_hour,
          contract.night_end_hour_transfer ?? contract.night_end_hour,
        )}
      />
      <Row label="Sähkövero" value={`${formatNumber(contract.tax_fee_transfer)} c/kWh`} />
      <Row label="ALV" value={`${formatNumber(contract.tax_percentage)} %`} />
      <div className="col-span-2 mt-2 text-xs text-gray-500">
        Sähkön hinta = spot × (1 + ALV) + siirto + sähkövero{usesMargin(contract.contract_type) ? " + marginaali" : ""}. Kiinteän ja
        hybridin energiamaksua ei käytetä, jotta tunteja voi verrata.{" "}
        <Link href="/settings/meteringPoints" className="text-sky-300">
          Muokkaa sopimuksia
        </Link>
      </div>
    </div>
  );
}

const LEVELS = [
  { color: "#22c55e", text: "Halpa alle" },
  { color: "#eab308", text: "Kohtuullinen alle" },
  { color: "#f97316", text: "Kallis alle" },
] as const;

/** Colour limits for one price kind; a limit can't go below the one before it. */
function ThresholdRow({
  title,
  value,
  fallback,
  onChange,
}: {
  title: string;
  value: PriceThresholdLimits;
  fallback: PriceThresholdLimits;
  onChange: (value: PriceThresholdLimits) => void;
}) {
  const set = (i: number, v: number | null) => {
    const next = [...value] as PriceThresholdLimits;
    next[i] = v ?? fallback[i]!;
    // Keep the limits in order.
    for (let j = 1; j < 3; j++) if (next[j]! < next[j - 1]!) next[j] = next[j - 1]!;
    onChange(next);
  };
  return (
    <div className="mb-4">
      <div className="mb-2 font-medium">{title}</div>
      <div className="flex flex-col gap-2">
        {LEVELS.map((level, i) => (
          <div key={level.text} className="flex items-center gap-3 text-sm">
            <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: level.color }} />
            <span className="w-36 text-gray-300">{level.text}</span>
            <InputNumber
              size="small"
              value={value[i]}
              min={i === 0 ? -100 : value[i - 1]}
              step={1}
              decimalSeparator=","
              precision={2}
              suffix={cKWh}
              onChange={(v) => set(i, v)}
              style={{ width: 140 }}
            />
          </div>
        ))}
        <div className="flex items-center gap-3 text-sm">
          <span className="h-3 w-3 shrink-0 rounded-full" style={{ backgroundColor: "#ef4444" }} />
          <span className="text-gray-300">Erittäin kallis siitä ylöspäin</span>
        </div>
      </div>
    </div>
  );
}

export default function SpotPriceSettings() {
  const { status } = useSession();
  const signedIn = status === "authenticated";
  const settingsStore = useSettingsStore();
  const settings = settingsStore.settings;
  const priceSource = settings.priceSource ?? "contract";
  const thresholds = settings.priceThresholds ?? DEFAULT_PRICE_THRESHOLDS;
  const { form, validator, initialValues } = useSettingsForm(settings);
  const snackBarOpen = useRef<() => void | null>(null);
  const nightTransfer = Form.useWatch("nightTransfer", form);

  const onFinish = (values: SettingsFormValues) => {
    const [start, end] = values.nightRange ?? [];
    settingsStore.setSettings({
      // Keep the choices that aren't on this form (price source, day view).
      ...settingsStore.settings,
      ...values,
      nightStart: start !== undefined ? (marks[start] ?? 22) : 22,
      nightEnd: end !== undefined ? (marks[end] ?? 7) : 7,
    });
    snackBarOpen.current?.();
  };

  const usingOwn = !signedIn || priceSource === "settings";

  return (
    <div className="flex w-full max-w-xl flex-col gap-4 pb-28">
      {signedIn && (
        <Section
          title="Hinnan laskenta"
          description="Tunti- ja 15 min -näkymän sähkön hinta lasketaan joko sopimuksesi tai omien asetustesi mukaan."
        >
          <Segmented
            block
            value={priceSource}
            onChange={(value) => settingsStore.setSettings({ ...settings, priceSource: value as "contract" | "settings" })}
            options={[
              { value: "contract", label: "Sopimus" },
              { value: "settings", label: "Omat asetukset" },
            ]}
          />
          {priceSource === "contract" && (
            <div className="mt-4 flex flex-col gap-3">
              <MeteringPointPicker type="AG01" width="100%" />
              <CurrentContract />
            </div>
          )}
        </Section>
      )}

      <Form
        form={form}
        layout="vertical"
        onFinish={onFinish}
        initialValues={initialValues}
        className="flex flex-col gap-4"
      >
        <Form.Item name="showSpot" hidden>
          <Input type="hidden" />
        </Form.Item>

        <Section
          title="Omat hinta-asetukset"
          description={
            usingOwn
              ? "Näillä lasketaan sähkön hinta."
              : "Käytetään, kun et ole kirjautunut tai jollekin ajalle ei ole sopimusta."
          }
        >
          <Form.Item
            name="margin"
            label="Marginaali"
            extra="Vaihtelee sähköyhtiöittäin, esimerkiksi Oomilla 0,59 c/kWh."
            rules={[validator]}
          >
            <InputNumber style={{ width: "100%" }} decimalSeparator="," precision={2} suffix={cKWh} />
          </Form.Item>
          <Form.Item name="transferDay" label="Siirtohinta (päivä)" rules={[validator]}>
            <InputNumber style={{ width: "100%" }} decimalSeparator="," precision={2} suffix={cKWh} />
          </Form.Item>
          <Form.Item name="nightTransfer" label="Yösiirto" valuePropName="checked" rules={[validator]}>
            <Switch />
          </Form.Item>
          <Form.Item name="transferNight" label="Siirtohinta (yö)" hidden={!nightTransfer} rules={[validator]}>
            <InputNumber style={{ width: "100%" }} decimalSeparator="," precision={2} suffix={cKWh} />
          </Form.Item>
          <Form.Item
            style={{ paddingBottom: 24 }}
            name="nightRange"
            label="Yösiirron aikaväli"
            hidden={!nightTransfer}
            rules={[validator]}
          >
            <Slider
              range
              step={1}
              min={0}
              max={12}
              tooltip={{ formatter: sliderFormatter, open: nightTransfer, placement: "bottom", zIndex: 0 }}
              disabled={!nightTransfer}
            />
          </Form.Item>
          <Form.Item
            name="addElectricityTax"
            label="Sähkövero"
            valuePropName="checked"
            extra="2,917875 c/kWh (sis. ALV 25,5 % ja huoltovarmuusmaksun) 1.4.2026 alkaen; aiemmille ajoille sen ajan vero."
            rules={[validator]}
          >
            <Switch />
          </Form.Item>
        </Section>

        <Section title="Näyttö">
          <Form.Item
            name="additionalHourInSpotPrices"
            label="Näytä lisätunti spot-hinnoissa"
            extra="Seuraavan vuorokauden ensimmäinen tunti. Tunti- ja 15 min -näkymä näyttää huomisen jo kokonaan."
            valuePropName="checked"
            rules={[validator]}
          >
            <Switch />
          </Form.Item>
          {signedIn && (
            <>
              <Form.Item
                name="showConsumptionEffects"
                label="Näytä kulutusvaikutukset kulutussivuilla"
                valuePropName="checked"
                rules={[validator]}
              >
                <Switch />
              </Form.Item>
              <Form.Item
                name="addMarginToShowSpot"
                label="Lisää marginaali kiinteän ja hybridin spot-vertailuun"
                valuePropName="checked"
                rules={[validator]}
              >
                <Switch />
              </Form.Item>
            </>
          )}
        </Section>

        <Form.Item shouldUpdate noStyle>
          {() =>
            form.isFieldsTouched() && (
              <div className="fixed bottom-14 left-0 z-10 flex w-full justify-center bg-black/40 py-3">
                <Button type="primary" htmlType="submit" icon={<SaveOutlined />} style={{ width: 164 }}>
                  Tallenna
                </Button>
              </div>
            )
          }
        </Form.Item>
      </Form>
      <Section
        title="Hintojen värit"
        description="Rajat, joilla tuntihinnat ja keskihinnat väritetään. Sähkön hintaa käytetään Tunti- ja 15 min -näkymän sähkön hinnalle, spot-hintaa spot-näkymälle ja Päivä-, Kuukausi- ja Vuosinäkymille."
      >
        <ThresholdRow
          title="Sähkön hinta"
          value={thresholds.full}
          fallback={DEFAULT_PRICE_THRESHOLDS.full}
          onChange={(full) => settingsStore.setSettings({ ...settings, priceThresholds: { ...thresholds, full } })}
        />
        <ThresholdRow
          title="Spot-hinta (sis. alv)"
          value={thresholds.spot}
          fallback={DEFAULT_PRICE_THRESHOLDS.spot}
          onChange={(spot) => settingsStore.setSettings({ ...settings, priceThresholds: { ...thresholds, spot } })}
        />
        {settings.priceThresholds && (
          <Button size="small" onClick={() => settingsStore.setSettings({ ...settings, priceThresholds: undefined })}>
            Palauta oletukset
          </Button>
        )}
      </Section>
      <SimpleSnackbar clickHandler={snackBarOpen as MutableRefObject<() => void | null>}>
        {"Asetukset tallennettu onnistuneesti!"}
      </SimpleSnackbar>
    </div>
  );
}
