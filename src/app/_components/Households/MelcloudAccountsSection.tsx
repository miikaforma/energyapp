'use client';

import { useState } from 'react';
import {
    Alert,
    Box,
    Button,
    Checkbox,
    Chip,
    CircularProgress,
    FormControlLabel,
    Paper,
    TextField,
    Typography,
} from '@mui/material';
import { useCredentials, useMelcloudAccountDevices } from '@energyapp/app/_hooks/queries/household/useHouseholdQueries';
import {
    useAddMelcloudDevices,
    useConnectMelcloud,
    useRemoveCredential,
    useUpdateCredentialPassword,
} from '@energyapp/app/_hooks/mutations/household/useHouseholdMutations';

// MELCloud logins of a household (OWNER/ADMIN only). The password is stored
// encrypted on the server and never sent back; the UI only shows that it is set.

type AccountDevice = { deviceId: string; name: string; status: 'available' | 'added' | 'inactive' | 'otherHousehold' };

const statusLabels: Record<AccountDevice['status'], string> = {
    available: '',
    added: 'Lisätty',
    inactive: 'Pois käytöstä – valitse ottaaksesi käyttöön',
    otherHousehold: 'Toisessa kotitaloudessa',
};

/** Checkbox list of an account's devices; already added or foreign ones can't be picked. */
function DevicePicker({ credentialId, devices, onDone }: { credentialId: number; devices: AccountDevice[]; onDone: () => void }) {
    const selectable = devices.filter((d) => d.status === 'available' || d.status === 'inactive');
    const [selected, setSelected] = useState<string[]>(selectable.filter((d) => d.status === 'available').map((d) => d.deviceId));
    const add = useAddMelcloudDevices();

    if (devices.length === 0) {
        return <Typography variant="body2" color="text.secondary">Tilillä ei ole laitteita.</Typography>;
    }
    return (
        <Box sx={{ display: 'flex', flexDirection: 'column' }}>
            {devices.map((device) => {
                const canPick = device.status === 'available' || device.status === 'inactive';
                return (
                    <FormControlLabel
                        key={device.deviceId}
                        disabled={!canPick}
                        control={
                            <Checkbox
                                checked={device.status === 'added' || selected.includes(device.deviceId)}
                                onChange={(e) => setSelected((s) => e.target.checked ? [...s, device.deviceId] : s.filter((id) => id !== device.deviceId))}
                            />
                        }
                        label={
                            <Box component="span">
                                {device.name}
                                {statusLabels[device.status] && (
                                    <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                                        {statusLabels[device.status]}
                                    </Typography>
                                )}
                            </Box>
                        }
                    />
                );
            })}
            <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
                <Button
                    variant="contained"
                    disabled={selected.length === 0 || add.isLoading}
                    onClick={() => add.mutate({ credentialId, deviceIds: selected }, { onSuccess: onDone })}
                >
                    Lisää valitut ({selected.length})
                </Button>
                <Button onClick={onDone}>Sulje</Button>
            </Box>
        </Box>
    );
}

function AddAccountForm({ householdId, onClose }: { householdId: number; onClose: () => void }) {
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const connect = useConnectMelcloud();

    if (connect.data) {
        return (
            <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 1 }}>
                <Typography variant="subtitle2" sx={{ mb: 1 }}>Valitse lisättävät laitteet</Typography>
                <DevicePicker credentialId={connect.data.credentialId} devices={connect.data.devices} onDone={onClose} />
            </Paper>
        );
    }
    return (
        <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 1 }}>
            <Box
                component="form"
                onSubmit={(e) => { e.preventDefault(); connect.mutate({ householdId, email, password }); }}
                sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'flex-start' }}
            >
                <TextField label="MELCloud-sähköposti" type="email" size="small" autoComplete="off" value={email}
                    onChange={(e) => setEmail(e.target.value)} sx={{ flex: '1 1 220px' }} />
                <TextField label="Salasana" type="password" size="small" autoComplete="new-password" value={password}
                    onChange={(e) => setPassword(e.target.value)} sx={{ flex: '1 1 180px' }} />
                <Button type="submit" variant="contained" disabled={!email.trim() || !password || connect.isLoading}
                    startIcon={connect.isLoading ? <CircularProgress size={16} /> : undefined}>
                    Yhdistä
                </Button>
                <Button onClick={onClose}>Peruuta</Button>
            </Box>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
                Tunnukset tarkistetaan kirjautumalla MELCloudiin. Salasana tallennetaan salattuna.
            </Typography>
        </Paper>
    );
}

type Credential = {
    id: number;
    email: string;
    hasPassword: boolean;
    loginError: string | null;
    devices: { accessId: string; accessName: string | null; active: boolean }[];
};

function AccountCard({ credential }: { credential: Credential }) {
    const [mode, setMode] = useState<'none' | 'password' | 'devices'>('none');
    const [password, setPassword] = useState('');
    const updatePassword = useUpdateCredentialPassword();
    const remove = useRemoveCredential();
    const accountDevices = useMelcloudAccountDevices(credential.id, mode === 'devices');
    const hasActive = credential.devices.some((d) => d.active);

    return (
        <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                <Typography sx={{ fontWeight: 600, overflowWrap: 'anywhere', mr: 'auto' }}>{credential.email}</Typography>
                <Chip size="small" variant="outlined" sx={{ borderRadius: 1 }}
                    label={credential.hasPassword ? 'Salasana asetettu' : 'Ei salasanaa'} />
            </Box>
            {credential.loginError && (
                <Alert severity="warning">
                    Kirjautuminen epäonnistui – päivitä salasana. Tietoja ei haeta ennen sitä.
                    <Typography variant="caption" display="block">{credential.loginError}</Typography>
                </Alert>
            )}
            <Typography variant="body2" color="text.secondary">
                {credential.devices.length === 0 ? 'Ei laitteita' : credential.devices
                    .map((d) => `${d.accessName ?? d.accessId}${d.active ? '' : ' (pois käytöstä)'}`).join(', ')}
            </Typography>

            {mode === 'password' && (
                <Box
                    component="form"
                    onSubmit={(e) => {
                        e.preventDefault();
                        updatePassword.mutate({ credentialId: credential.id, password }, {
                            onSuccess: () => { setPassword(''); setMode('none'); },
                        });
                    }}
                    sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}
                >
                    <TextField label="Uusi salasana" type="password" size="small" autoComplete="new-password" value={password}
                        onChange={(e) => setPassword(e.target.value)} sx={{ flex: '1 1 200px' }} />
                    <Button type="submit" variant="contained" disabled={!password || updatePassword.isLoading}>Tallenna</Button>
                    <Button onClick={() => setMode('none')}>Peruuta</Button>
                </Box>
            )}
            {mode === 'devices' && (
                accountDevices.isLoading ? <CircularProgress size={24} aria-label="Haetaan laitteita" />
                    : accountDevices.isError ? <Alert severity="error">{accountDevices.error.message}</Alert>
                        : <DevicePicker credentialId={credential.id} devices={accountDevices.data ?? []} onDone={() => setMode('none')} />
            )}
            {mode === 'none' && (
                <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                    <Button size="small" variant="outlined" onClick={() => setMode('password')}>Vaihda salasana</Button>
                    <Button size="small" variant="outlined" disabled={!!credential.loginError} onClick={() => setMode('devices')}>
                        Lisää laitteita
                    </Button>
                    <Button
                        size="small"
                        color="error"
                        disabled={hasActive}
                        onClick={() => {
                            if (window.confirm(`Poistetaanko MELCloud-tili ${credential.email}?`)) remove.mutate({ credentialId: credential.id });
                        }}
                    >
                        Poista tili
                    </Button>
                </Box>
            )}
            {mode === 'none' && hasActive && (
                <Typography variant="caption" color="text.secondary">
                    Tilin voi poistaa, kun sen laitteet on poistettu käytöstä.
                </Typography>
            )}
        </Paper>
    );
}

export default function MelcloudAccountsSection({ householdId }: { householdId: number }) {
    const { data: credentials } = useCredentials(householdId);
    const [adding, setAdding] = useState(false);

    return (
        <Box>
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>MELCloud-tilit</Typography>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
                Lämpöpumppujen MELCloud-tunnukset. Salasanaa ei näytetä tallennuksen jälkeen.
            </Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                {(credentials ?? []).map((credential) => <AccountCard key={credential.id} credential={credential} />)}
                {adding
                    ? <AddAccountForm householdId={householdId} onClose={() => setAdding(false)} />
                    : (
                        <Box>
                            <Button variant="outlined" onClick={() => setAdding(true)}>Lisää MELCloud-tili</Button>
                        </Box>
                    )}
            </Box>
        </Box>
    );
}
