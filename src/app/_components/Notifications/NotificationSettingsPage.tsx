'use client';

import { useEffect, useState } from 'react';
import { Alert, Box, Button, CircularProgress, FormControlLabel, Paper, Switch, TextField, Typography } from '@mui/material';
import { TRPCClientError } from '@trpc/client';
import toast from 'react-hot-toast';
import dayjs from 'dayjs';
import { api } from '@energyapp/trpc/react';
import { currentSubscription, pushUnavailableReason, subscribeBrowser, unsubscribeBrowser } from '@energyapp/app/_components/Helpers/push-subscription';
import Link from 'next/link';
import { formatMetricValue, isLimitMetric, METRIC_LABELS, MUTED_FOREVER } from '@energyapp/shared/ruuviAlerts';

// Asetukset → Ilmoitukset (#54): push on this browser, quiet hours, and which
// events the user wants.

type Type = 'SHELLY_RUN_STARTED' | 'SHELLY_RUN_ENDED' | 'SHELLY_OFFLINE' | 'SHELLY_ONLINE' | 'SPOT_PRICES_PUBLISHED' | 'DATAHUB_LOGIN_REQUIRED' | 'DATA_SOURCE_STALE';

const typeLabels: Record<Type, string> = {
    SHELLY_RUN_STARTED: 'Kulutus alkoi',
    SHELLY_RUN_ENDED: 'Kulutus loppui',
    SHELLY_OFFLINE: 'Yhteys katkesi',
    SHELLY_ONLINE: 'Yhteys palasi',
    SPOT_PRICES_PUBLISHED: 'Huomisen hinnat julkaistu',
    DATAHUB_LOGIN_REQUIRED: 'Datahub-tili vaatii kirjautumisen',
    DATA_SOURCE_STALE: 'Datalähde lakkaa päivittymästä',
};

const errorMessage = (err: unknown, fallback: string) => (err instanceof TRPCClientError || err instanceof Error ? err.message : fallback);

function Section({ title, caption, children }: { title: string; caption?: string; children: React.ReactNode }) {
    return (
        <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
            <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>{title}</Typography>
                {caption && <Typography variant="caption" color="text.secondary" display="block">{caption}</Typography>}
            </Box>
            {children}
        </Paper>
    );
}

type Subscription = { id: number; endpoint: string; service: string; createdAt: Date };

function BrowserSection({ vapidPublicKey, subscribedEndpoints, subscriptions }: { vapidPublicKey: string; subscribedEndpoints: string[]; subscriptions: Subscription[] }) {
    const utils = api.useUtils();
    const subscribe = api.notification.subscribe.useMutation();
    const unsubscribe = api.notification.unsubscribe.useMutation();
    const remove = api.notification.removeSubscription.useMutation({
        onSuccess: () => { toast.success('Laite poistettu'); void utils.notification.invalidate(); },
        onError: (err) => toast.error(errorMessage(err, 'Poisto epäonnistui')),
    });
    const sendTest = api.notification.sendTest.useMutation({
        onSuccess: () => toast.success('Testi-ilmoitus lähetetty'),
        onError: (err) => toast.error(errorMessage(err, 'Testi-ilmoituksen lähetys epäonnistui')),
    });
    const [endpoint, setEndpoint] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    // Checked in the browser after the first render: the server can't know.
    const [browser, setBrowser] = useState<{ unavailable: string | null; blocked: boolean } | null>(null);

    useEffect(() => {
        const unavailable = pushUnavailableReason();
        setBrowser({ unavailable, blocked: unavailable === null && Notification.permission === 'denied' });
        if (unavailable === null) {
            void currentSubscription().then((subscription) => setEndpoint(subscription?.endpoint ?? null)).catch(() => setEndpoint(null));
        }
    }, []);

    const active = endpoint !== null && subscribedEndpoints.includes(endpoint);
    const supported = browser !== null && browser.unavailable === null;
    const blocked = browser?.blocked ?? false;

    const turnOn = async () => {
        setBusy(true);
        try {
            const keys = await subscribeBrowser(vapidPublicKey);
            await subscribe.mutateAsync(keys);
            setEndpoint(keys.endpoint);
            await utils.notification.invalidate();
            toast.success('Ilmoitukset käytössä tällä laitteella');
        } catch (err) {
            toast.error(errorMessage(err, 'Ilmoitusten käyttöönotto epäonnistui'));
        } finally {
            setBusy(false);
        }
    };

    const turnOff = async () => {
        setBusy(true);
        try {
            const old = await unsubscribeBrowser();
            if (old) await unsubscribe.mutateAsync({ endpoint: old });
            setEndpoint(null);
            await utils.notification.invalidate();
            toast.success('Ilmoitukset poistettu käytöstä tällä laitteella');
        } catch (err) {
            toast.error(errorMessage(err, 'Ilmoitusten poisto epäonnistui'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Section title="Tämä laite" caption="Ilmoitukset tulevat jokaiselle laitteelle, jolla ne on otettu käyttöön. Puhelimessa sovellus kannattaa asentaa kotivalikkoon.">
            {browser?.unavailable && <Alert severity="info">{browser.unavailable}</Alert>}
            {blocked && <Alert severity="warning">Ilmoitukset on estetty selaimen asetuksista. Salli ne sivuston asetuksista ja yritä uudelleen.</Alert>}
            {supported && (
                <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
                    <Typography variant="body2" sx={{ mr: 'auto' }}>{active ? 'Ilmoitukset ovat käytössä.' : 'Ilmoitukset eivät ole käytössä.'}</Typography>
                    {active ? (
                        <>
                            <Button variant="outlined" disabled={busy || sendTest.isLoading} onClick={() => endpoint && sendTest.mutate({ endpoint })}>Testaa</Button>
                            <Button variant="outlined" color="error" disabled={busy} onClick={() => void turnOff()}>Poista käytöstä</Button>
                        </>
                    ) : (
                        <Button variant="contained" disabled={busy || blocked} onClick={() => void turnOn()}>Ota käyttöön</Button>
                    )}
                </Box>
            )}
            {subscriptions.length > 0 && (
                <Box>
                    <Typography variant="caption" color="text.secondary" display="block">Laitteet, joille ilmoitukset lähetetään:</Typography>
                    {subscriptions.map((subscription) => (
                        <Box key={subscription.id} sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 0.5, borderTop: 1, borderColor: 'divider' }}>
                            <Box sx={{ mr: 'auto', minWidth: 0 }}>
                                <Typography variant="body2">
                                    {subscription.service}
                                    {subscription.endpoint === endpoint && <Typography component="span" variant="body2" color="primary" sx={{ fontWeight: 700 }}> · tämä laite</Typography>}
                                </Typography>
                                <Typography variant="caption" color="text.secondary">
                                    Lisätty {dayjs(subscription.createdAt).format('D.M.YYYY')} · …{subscription.endpoint.slice(-8)}
                                </Typography>
                            </Box>
                            <Button size="small" color="error" disabled={remove.isLoading} onClick={() => (subscription.endpoint === endpoint ? void turnOff() : remove.mutate({ id: subscription.id }))}>Poista</Button>
                        </Box>
                    ))}
                </Box>
            )}
        </Section>
    );
}

function QuietHoursSection({ start, end }: { start: string | null; end: string | null }) {
    const utils = api.useUtils();
    const save = api.notification.setQuietHours.useMutation({
        onSuccess: () => { toast.success('Hiljaiset tunnit tallennettu'); void utils.notification.invalidate(); },
        onError: (err) => toast.error(errorMessage(err, 'Tallennus epäonnistui')),
    });
    const [enabled, setEnabled] = useState(Boolean(start && end));
    const [from, setFrom] = useState(start ?? '22:00');
    const [to, setTo] = useState(end ?? '07:00');

    useEffect(() => {
        setEnabled(Boolean(start && end));
        if (start) setFrom(start);
        if (end) setTo(end);
    }, [start, end]);

    return (
        <Section title="Hiljaiset tunnit" caption="Näinä aikoina ilmoituksia ei lähetetä lainkaan (Suomen aikaa).">
            <FormControlLabel control={<Switch checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />} label="Käytössä" />
            {enabled && (
                <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                    <TextField label="Alkaa" type="time" size="small" value={from} onChange={(e) => setFrom(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
                    <TextField label="Päättyy" type="time" size="small" value={to} onChange={(e) => setTo(e.target.value)} slotProps={{ inputLabel: { shrink: true } }} />
                </Box>
            )}
            <Box>
                <Button variant="contained" disabled={save.isLoading || (enabled && from === to)} onClick={() => save.mutate(enabled ? { start: from, end: to } : null)}>
                    Tallenna
                </Button>
            </Box>
        </Section>
    );
}

function Toggle({ type, target, checked }: { type: Type; target: string; checked: boolean }) {
    const utils = api.useUtils();
    const set = api.notification.setPreference.useMutation({
        onSuccess: () => void utils.notification.invalidate(),
        onError: (err) => toast.error(errorMessage(err, 'Tallennus epäonnistui')),
    });
    return (
        <FormControlLabel
            control={<Switch size="small" checked={checked} disabled={set.isLoading} onChange={(e) => set.mutate({ type, target, enabled: e.target.checked })} />}
            label={<Typography variant="body2">{typeLabels[type]}</Typography>}
        />
    );
}

function TargetRow({ name, target, types, enabled }: { name: string; target: string; types: Type[]; enabled: Type[] }) {
    return (
        <Box sx={{ py: 0.5, borderTop: 1, borderColor: 'divider' }}>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{name}</Typography>
            <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1 }}>
                {types.map((type) => <Toggle key={type} type={type} target={target} checked={enabled.includes(type)} />)}
            </Box>
        </Box>
    );
}

/** The user's own Ruuvi alert rules (#64); they are edited on each sensor's page. */
function RuuviAlertsSection() {
    const { data: rules } = api.ruuviAlert.mine.useQuery();
    const condition = (rule: NonNullable<typeof rules>[number]) => {
        if (rule.metric === 'OFFLINE') {
            const minutes = rule.offlineMinutes ?? 30;
            return `ei mittauksia ${minutes < 60 ? `${minutes} min` : `${minutes / 60} h`}`;
        }
        if (rule.metric === 'BATTERY') return 'paristo vähissä';
        if (!isLimitMetric(rule.metric)) return '';
        const metric = rule.metric;
        return [
            rule.lowLimit !== null ? `alle ${formatMetricValue(metric, rule.lowLimit)}` : null,
            rule.highLimit !== null ? `yli ${formatMetricValue(metric, rule.highLimit)}` : null,
        ].filter(Boolean).join(' tai ');
    };
    const status = (rule: NonNullable<typeof rules>[number]) => {
        if (!rule.hasAccess) return 'ei käyttöoikeutta';
        if (!rule.enabled) return 'pois päältä';
        if (rule.mutedUntil && new Date(rule.mutedUntil) > new Date()) {
            return new Date(rule.mutedUntil).getTime() >= MUTED_FOREVER.getTime()
                ? 'hiljennetty'
                : `hiljennetty ${dayjs(rule.mutedUntil).format('D.M. HH:mm')} asti`;
        }
        if (rule.activeSince) return 'hälytys päällä';
        return null;
    };
    return (
        <Section title="Ruuvi-hälytykset" caption="Omat hälytyksesi. Lisää ja muuta niitä anturin sivulta kellosta.">
            {!rules || rules.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                    Ei hälytyksiä. Avaa anturi kohdasta <Link href="/statistics/ruuvi" className="underline">Tilastot → Ruuvi</Link> ja paina kelloa.
                </Typography>
            ) : (
                rules.map((rule) => {
                    const state = status(rule);
                    return (
                        <Link key={rule.id} href={`/statistics/ruuvi/${rule.accessId}`} className="block border-t border-white/10 py-1 hover:bg-white/5">
                            <Typography variant="body2" sx={{ fontWeight: 600 }}>
                                {rule.sensorName} · {METRIC_LABELS[rule.metric]}
                            </Typography>
                            <Typography variant="caption" color={state === 'hälytys päällä' ? 'error' : 'text.secondary'}>
                                {condition(rule)}
                                {rule.ignoreQuietHours ? ' · myös hiljaisina tunteina' : ''}
                                {state ? ` · ${state}` : ''}
                            </Typography>
                        </Link>
                    );
                })
            )}
        </Section>
    );
}

export default function NotificationSettingsPage() {
    const { data, isLoading, isError } = api.notification.get.useQuery();

    if (isLoading) {
        return <Box sx={{ display: 'grid', placeItems: 'center', py: 6 }}><CircularProgress aria-label="Ladataan ilmoitusasetuksia" /></Box>;
    }
    if (isError || !data) return <Alert severity="error">Ilmoitusasetusten haku epäonnistui.</Alert>;

    return (
        <Box sx={{ width: '100%', maxWidth: 900, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            <Box>
                <Typography variant="h6" component="h1" sx={{ lineHeight: 1.2 }}>Ilmoitukset</Typography>
                <Typography variant="caption" color="text.secondary">Valitse, mistä haluat ilmoituksen</Typography>
            </Box>

            <BrowserSection vapidPublicKey={data.vapidPublicKey} subscribedEndpoints={data.subscribedEndpoints} subscriptions={data.subscriptions} />
            <QuietHoursSection start={data.quietHoursStart} end={data.quietHoursEnd} />

            <Section title="Sähkön hinta">
                <Toggle type="SPOT_PRICES_PUBLISHED" target="" checked={data.spotPrices} />
            </Section>

            <Section title="Shelly" caption="Valitun kotitalouden laitteet ja omat ryhmäsi.">
                {data.devices.length === 0 && data.groups.length === 0 && (
                    <Typography variant="body2" color="text.secondary">Ei Shelly-laitteita.</Typography>
                )}
                {data.groups.map((group) => (
                    <TargetRow key={group.target} name={`${group.name} (ryhmä)`} target={group.target} types={['SHELLY_RUN_STARTED', 'SHELLY_RUN_ENDED']} enabled={group.enabled} />
                ))}
                {data.devices.map((device) => (
                    <TargetRow key={device.target} name={device.name} target={device.target} types={['SHELLY_RUN_STARTED', 'SHELLY_RUN_ENDED', 'SHELLY_OFFLINE', 'SHELLY_ONLINE']} enabled={device.enabled} />
                ))}
            </Section>

            <RuuviAlertsSection />

            {data.isInstanceAdmin && (
                <Section title="Ylläpito">
                    <Toggle type="DATAHUB_LOGIN_REQUIRED" target="" checked={data.datahubLogin} />
                    <Toggle type="DATA_SOURCE_STALE" target="" checked={data.dataSources} />
                </Section>
            )}
        </Box>
    );
}
