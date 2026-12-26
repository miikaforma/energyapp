'use client';

import { useState } from 'react';
import { Alert, Box, Button, CircularProgress, MenuItem, Paper, TextField, Typography } from '@mui/material';
import dayjs from 'dayjs';
import { useAdminHouseholds, useHouseholdMe, useUnassignedShellys } from '@energyapp/app/_hooks/queries/household/useHouseholdQueries';
import { useAdminCreateHousehold, useAdminSetOwner, useAssignShelly } from '@energyapp/app/_hooks/mutations/household/useHouseholdMutations';
import DatahubAccountsAdminSection from '@energyapp/app/_components/Households/DatahubAccountsAdminSection';
import DataSourcesAdminSection from '@energyapp/app/_components/Households/DataSourcesAdminSection';

const sectionSx = { p: { xs: 1.5, sm: 2 }, borderRadius: 1 } as const;

function HouseholdRow({ household }: { household: { id: number; name: string; owners: string[]; memberCount: number; sourceCount: number } }) {
    const setOwner = useAdminSetOwner();
    const [email, setEmail] = useState('');
    return (
        <Box sx={{ py: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Typography sx={{ fontWeight: 700 }}>{household.name}</Typography>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ overflowWrap: 'anywhere' }}>
                Omistajat: {household.owners.length > 0 ? household.owners.join(', ') : 'ei omistajaa'}
                {` · ${household.memberCount} jäsentä · ${household.sourceCount} tietolähdettä`}
            </Typography>
            <Box
                component="form"
                onSubmit={(e) => {
                    e.preventDefault();
                    setOwner.mutate({ householdId: household.id, email }, { onSuccess: () => setEmail('') });
                }}
                sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 1 }}
            >
                <TextField label="Lisää omistaja (sähköposti)" type="email" size="small" value={email} onChange={(e) => setEmail(e.target.value)} sx={{ flex: '1 1 220px' }} />
                <Button type="submit" variant="outlined" disabled={!email.trim()}>Lisää</Button>
            </Box>
        </Box>
    );
}

function UnassignedShellyRow({ device, households }: { device: { deviceId: string; lastSeenAt: Date; isOnline: boolean }; households: { id: number; name: string }[] }) {
    const assign = useAssignShelly();
    const [name, setName] = useState('');
    const [householdId, setHouseholdId] = useState<number | ''>(households.length === 1 ? households[0]!.id : '');
    return (
        <Box sx={{ py: 1, borderBottom: '1px solid', borderColor: 'divider' }}>
            <Typography sx={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{device.deviceId}</Typography>
            <Typography variant="caption" color="text.secondary">
                {device.isOnline ? 'Verkossa' : 'Ei verkossa'} · nähty {dayjs(device.lastSeenAt).format('D.M.YYYY HH:mm')}
            </Typography>
            <Box
                component="form"
                onSubmit={(e) => {
                    e.preventDefault();
                    if (householdId !== '') assign.mutate({ deviceId: device.deviceId, householdId, name });
                }}
                sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 1 }}
            >
                <TextField label="Nimi" size="small" value={name} onChange={(e) => setName(e.target.value)} sx={{ flex: '1 1 160px' }} />
                <TextField select label="Kotitalous" size="small" value={householdId} onChange={(e) => setHouseholdId(Number(e.target.value))} sx={{ flex: '1 1 160px' }}>
                    {households.map((h) => <MenuItem key={h.id} value={h.id}>{h.name}</MenuItem>)}
                </TextField>
                <Button type="submit" variant="outlined" disabled={!name.trim() || householdId === '' || assign.isLoading}>Lisää</Button>
            </Box>
        </Box>
    );
}

export default function AdminPage() {
    const { data: me, isLoading: meLoading } = useHouseholdMe();
    const isAdmin = me?.isInstanceAdmin ?? false;
    const { data: households } = useAdminHouseholds(isAdmin);
    const { data: unassigned } = useUnassignedShellys(isAdmin);
    const create = useAdminCreateHousehold();
    const [name, setName] = useState('');
    const [ownerEmail, setOwnerEmail] = useState('');

    if (meLoading) {
        return <Box sx={{ display: 'grid', placeItems: 'center', py: 6 }}><CircularProgress aria-label="Ladataan" /></Box>;
    }
    if (!isAdmin) {
        return <Alert severity="warning">Tämä sivu on vain sovelluksen ylläpitäjälle.</Alert>;
    }

    return (
        <Box sx={{ width: '100%', maxWidth: 900, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
            <Box>
                <Typography variant="h6" component="h1" sx={{ lineHeight: 1.2 }}>Ylläpito</Typography>
                <Typography variant="caption" color="text.secondary">
                    Datalähteet, kotitaloudet, uudet laitteet ja Datahub-tilit. Ylläpitäjänä et näe kotitalouksien tietoja, ellet ole jäsen.
                </Typography>
            </Box>

            <DataSourcesAdminSection />

            <Paper variant="outlined" sx={sectionSx}>
                <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1 }}>Uusi kotitalous</Typography>
                <Box
                    component="form"
                    onSubmit={(e) => {
                        e.preventDefault();
                        create.mutate({ name, ownerEmail }, { onSuccess: () => { setName(''); setOwnerEmail(''); } });
                    }}
                    sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}
                >
                    <TextField label="Nimi" size="small" value={name} onChange={(e) => setName(e.target.value)} sx={{ flex: '1 1 180px' }} />
                    <TextField label="Omistajan sähköposti" type="email" size="small" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} sx={{ flex: '1 1 220px' }} />
                    <Button type="submit" variant="contained" disabled={!name.trim() || !ownerEmail.trim() || create.isLoading}>Luo</Button>
                </Box>
            </Paper>

            <Paper variant="outlined" sx={sectionSx}>
                <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>Kotitaloudet</Typography>
                {(households ?? []).map((household) => <HouseholdRow key={household.id} household={household} />)}
                {households?.length === 0 && <Typography variant="body2" color="text.secondary">Ei kotitalouksia.</Typography>}
            </Paper>

            <Paper variant="outlined" sx={sectionSx}>
                <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>Uudet Shelly-laitteet</Typography>
                <Typography variant="caption" color="text.secondary" display="block">
                    Laitteet, jotka lähettävät tietoja mutta eivät vielä kuulu mihinkään kotitalouteen.
                </Typography>
                {(unassigned ?? []).map((device) => (
                    <UnassignedShellyRow key={device.deviceId} device={device} households={households ?? []} />
                ))}
                {unassigned?.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Ei uusia laitteita.</Typography>}
            </Paper>

            <DatahubAccountsAdminSection />
        </Box>
    );
}
