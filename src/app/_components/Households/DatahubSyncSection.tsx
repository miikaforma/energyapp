'use client';

import { useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, Paper, TextField, ToggleButton, ToggleButtonGroup, Typography } from '@mui/material';
import dayjs from 'dayjs';
import { useDatahubSync } from '@energyapp/app/_hooks/queries/household/useHouseholdQueries';
import { useSetDatahubSync } from '@energyapp/app/_hooks/mutations/household/useHouseholdMutations';

// A household's automatic Datahub fetch (#51). Members see the status; the
// household's OWNER/ADMIN set the schedule.

type Mode = 'OFF' | 'INTERVAL' | 'TIMES';

const formatTime = (date: Date | null) => (date ? dayjs(date).format('D.M.YYYY HH:mm') : 'ei vielä');

const describeSchedule = (mode: Mode, intervalHours: number, times: string[]) => {
    if (mode === 'OFF') return 'Automaattinen haku on pois päältä.';
    if (mode === 'INTERVAL') return intervalHours === 1 ? 'Haetaan joka tunti.' : `Haetaan ${intervalHours} tunnin välein.`;
    return `Haetaan klo ${times.join(', ')}.`;
};

export default function DatahubSyncSection({ householdId }: { householdId: number }) {
    const { data } = useDatahubSync(householdId);
    const save = useSetDatahubSync();
    const [mode, setMode] = useState<Mode>('INTERVAL');
    const [intervalHours, setIntervalHours] = useState('6');
    const [times, setTimes] = useState<string[]>([]);
    const [newTime, setNewTime] = useState('07:00');

    useEffect(() => {
        if (!data) return;
        setMode(data.mode);
        setIntervalHours(String(data.intervalHours));
        setTimes(data.times);
    }, [data]);

    if (!data || data.meteringPointCount === 0) return null;

    const hours = Number(intervalHours);
    const intervalValid = Number.isInteger(hours) && hours >= 1 && hours <= 24;
    const canSave = mode !== 'TIMES' ? (mode === 'OFF' || intervalValid) : times.length > 0;
    const expired = data.accounts.filter((account) => account.loginRequiredAt);

    return (
        <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 1, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>Datahub-haku</Typography>
                <Typography variant="caption" color="text.secondary" display="block">
                    Kulutus- ja tuotantotiedot haetaan Datahubista automaattisesti. Verkkoyhtiöt toimittavat lukemat yleensä seuraavana päivänä, eri yhtiöt eri aikaan.
                </Typography>
            </Box>

            {!data.enabled && (
                <Alert severity="info">Automaattinen haku ei ole käytössä tällä palvelimella (DATAHUB_SYNC). Asetukset tallentuvat silti.</Alert>
            )}
            {expired.map((account) => (
                <Alert key={account.name} severity="error">
                    Datahub-tili {account.name} vaatii uuden kirjautumisen ({formatTime(account.loginRequiredAt)} alkaen). Sovelluksen ylläpitäjä hoitaa kirjautumisen; haku jatkuu sen jälkeen itsestään.
                </Alert>
            ))}
            {data.unlinkedCount > 0 && (
                <Alert severity="warning">
                    {data.unlinkedCount === 1 ? '1 mittapaikkaa' : `${data.unlinkedCount} mittapaikkaa`} ei ole liitetty Datahub-tiliin, joten niiden tietoja ei haeta. Sovelluksen ylläpitäjä liittää ne.
                </Alert>
            )}

            <Box>
                <Typography variant="body2">{describeSchedule(data.mode, data.intervalHours, data.times)}</Typography>
                <Typography variant="caption" color="text.secondary" display="block">
                    Viimeksi haettu: {formatTime(data.lastRunAt)} · viimeksi onnistunut: {formatTime(data.lastSuccessAt)}
                </Typography>
                {data.lastError && (
                    <Alert severity="warning" sx={{ mt: 1, whiteSpace: 'pre-line' }}>{data.lastError}</Alert>
                )}
            </Box>

            {data.canEdit && (
                <Box
                    component="form"
                    onSubmit={(e) => {
                        e.preventDefault();
                        save.mutate({ householdId, mode, intervalHours: intervalValid ? hours : data.intervalHours, times });
                    }}
                    sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}
                >
                    <ToggleButtonGroup
                        exclusive
                        fullWidth
                        size="small"
                        value={mode}
                        onChange={(_e, value: Mode | null) => { if (value) setMode(value); }}
                        aria-label="Hakutapa"
                    >
                        <ToggleButton value="OFF">Pois</ToggleButton>
                        <ToggleButton value="INTERVAL">Välein</ToggleButton>
                        <ToggleButton value="TIMES">Kellonaikoina</ToggleButton>
                    </ToggleButtonGroup>

                    {mode === 'INTERVAL' && (
                        <TextField
                            label="Väli (tuntia)"
                            type="number"
                            size="small"
                            value={intervalHours}
                            onChange={(e) => setIntervalHours(e.target.value)}
                            error={!intervalValid}
                            helperText={intervalValid ? 'Vähintään 1 tunti' : '1–24 tuntia'}
                            slotProps={{ htmlInput: { min: 1, max: 24, step: 1 } }}
                            sx={{ maxWidth: 200 }}
                        />
                    )}

                    {mode === 'TIMES' && (
                        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                            <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
                                {times.map((time) => (
                                    <Chip key={time} label={time} onDelete={() => setTimes(times.filter((t) => t !== time))} />
                                ))}
                                {times.length === 0 && <Typography variant="body2" color="text.secondary">Ei kellonaikoja.</Typography>}
                            </Box>
                            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                                <TextField
                                    label="Kellonaika"
                                    type="time"
                                    size="small"
                                    value={newTime}
                                    onChange={(e) => setNewTime(e.target.value)}
                                    slotProps={{ inputLabel: { shrink: true } }}
                                />
                                <Button
                                    variant="outlined"
                                    disabled={!/^\d{2}:\d{2}$/.test(newTime) || times.includes(newTime) || times.length >= 12}
                                    onClick={() => setTimes([...times, newTime].sort())}
                                >
                                    Lisää
                                </Button>
                            </Box>
                            <Typography variant="caption" color="text.secondary">Suomen aikaa.</Typography>
                        </Box>
                    )}

                    <Box>
                        <Button type="submit" variant="contained" disabled={!canSave || save.isLoading}>Tallenna</Button>
                    </Box>
                </Box>
            )}
        </Paper>
    );
}
