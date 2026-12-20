"use client";

import { Button, Form, InputNumber, Typography } from "antd";
import { useEffect } from "react";
import toast from "react-hot-toast";
import { api } from "@energyapp/trpc/react";

type Values = { powerThresholdW: number | null; offlineDelayMinutes: number | null };

/**
 * The device's power threshold and offline delay (#56), read by ShellyLogger.
 * Household OWNER/ADMIN can change them; others see them. Empty = the logger's default.
 */
export default function ShellyDeviceSettings({ deviceId, onSaved }: { deviceId?: string; onSaved?: () => void }) {
  const utils = api.useUtils();
  const [form] = Form.useForm<Values>();
  const { data } = api.shellyRun.getDeviceSettings.useQuery({ deviceId: deviceId ?? "" }, { enabled: !!deviceId });
  const save = api.shellyRun.setDeviceSettings.useMutation({
    onSuccess: () => {
      toast.success("Asetukset tallennettu. Logger ottaa ne käyttöön minuutin sisällä.");
      void utils.shellyRun.getDeviceSettings.invalidate();
      onSaved?.();
    },
    onError: (err) => toast.error(err.message || "Tallennus epäonnistui"),
  });

  useEffect(() => {
    if (!data) return;
    form.setFieldsValue({
      powerThresholdW: data.powerThresholdW,
      offlineDelayMinutes: data.offlineDelaySeconds === null ? null : Math.round(data.offlineDelaySeconds / 60),
    });
  }, [data, form]);

  if (!deviceId || !data) return null;

  const onFinish = (values: Values) =>
    save.mutate({
      deviceId,
      powerThresholdW: values.powerThresholdW ?? null,
      offlineDelaySeconds: values.offlineDelayMinutes == null ? null : values.offlineDelayMinutes * 60,
    });

  return (
    <Form form={form} layout="vertical" onFinish={onFinish} disabled={!data.canManage}>
      <Form.Item
        name="powerThresholdW"
        label="Kulutusraja (W)"
        extra="Laite kuluttaa, kun rele on päällä ja teho on vähintään tämä. Ratkaisee kulutusjaksot ja niiden ilmoitukset. Tyhjä = loggerin oletus."
      >
        <InputNumber min={0.1} max={10000} step={1} placeholder="oletus" style={{ width: 160 }} />
      </Form.Item>
      <Form.Item
        name="offlineDelayMinutes"
        label="Offline-ilmoituksen viive (min)"
        extra="Ilmoitus laitteen katoamisesta lähtee, kun laite on ollut näin kauan tavoittamattomissa. Tyhjä = loggerin oletus."
      >
        <InputNumber min={1} max={10080} step={1} precision={0} placeholder="oletus" style={{ width: 160 }} />
      </Form.Item>
      {data.canManage ? (
        <Button type="primary" htmlType="submit" loading={save.isLoading}>
          Tallenna
        </Button>
      ) : (
        <Typography.Text type="secondary">Vain kotitalouden omistaja tai ylläpitäjä voi muuttaa asetuksia.</Typography.Text>
      )}
    </Form>
  );
}
