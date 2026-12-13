'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { Alert, Box, Button, Chip, CircularProgress, IconButton, Paper, TextField, Typography } from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { useHousehold, useHouseholds } from '@energyapp/app/_hooks/queries/household/useHouseholdQueries';
import { useDeleteHousehold, useRenameHousehold } from '@energyapp/app/_hooks/mutations/household/useHouseholdMutations';
import MembersSection from './MembersSection';
import SourceCard from './SourceCard';
import MelcloudAccountsSection from './MelcloudAccountsSection';
import DatahubSyncSection from './DatahubSyncSection';
import { roleLabels } from './household-display';

export default function HouseholdPage({ householdId }: { householdId: number }) {
    const router = useRouter();
    const { data: session } = useSession();
    const currentUserId = session?.user?.id ?? '';
    const { data: household, isLoading, isError } = useHousehold(householdId);
    const { data: households } = useHouseholds();
    const rename = useRenameHousehold();
    const remove = useDeleteHousehold();
    const [name, setName] = useState('');
    // A link like /settings/households/1#<accessId> opens that data source.
    const [hash, setHash] = useState('');

    useEffect(() => { setName(household?.name ?? ''); }, [household?.name]);
    useEffect(() => { setHash(decodeURIComponent(window.location.hash.slice(1))); }, []);
    useEffect(() => {
        if (hash && household) document.getElementById(hash)?.scrollIntoView({ behavior: 'smooth' });
    }, [hash, household]);

    if (isLoading) {
        return (
            <Box sx={{ display: 'grid', placeItems: 'center', py: 6 }}>
                <CircularProgress aria-label="Ladataan kotitaloutta" />
            </Box>
        );
    }
    if (isError || !household) {
        return <Alert severity="error">Kotitaloutta ei löytynyt tai sinulla ei ole siihen pääsyä.</Alert>;
    }

    const isManager = household.role === 'OWNER' || household.role === 'ADMIN';
    // Moving needs OWNER/ADMIN in both households.
    const moveTargets = isManager
        ? (households ?? []).filter((h) => h.id !== household.id && (h.role === 'OWNER' || h.role === 'ADMIN'))
        : [];

    return (
        <Box sx={{ width: '100%', maxWidth: 900, mx: 'auto', display: 'flex', flexDirection: 'column', gap: 2 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <IconButton aria-label="Takaisin" onClick={() => router.push('/settings/households')}>
                    <ArrowBackIcon />
                </IconButton>
                <Box sx={{ minWidth: 0, mr: 'auto' }}>
                    <Typography variant="h6" component="h1" sx={{ lineHeight: 1.2, overflowWrap: 'anywhere' }}>
                        {household.name}
                    </Typography>
                    <Chip
                        size="small"
                        variant="outlined"
                        label={household.role ? roleLabels[household.role] : 'Jaettu sinulle'}
                        sx={{ borderRadius: 1, mt: 0.5 }}
                    />
                </Box>
            </Box>

            {isManager && (
                <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 1 }}>
                    <Box
                        component="form"
                        onSubmit={(e) => { e.preventDefault(); rename.mutate({ id: household.id, name }); }}
                        sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}
                    >
                        <TextField label="Kotitalouden nimi" size="small" value={name} onChange={(e) => setName(e.target.value)} sx={{ flex: '1 1 220px' }} />
                        <Button type="submit" variant="outlined" disabled={!name.trim() || name === household.name}>Tallenna</Button>
                        {household.role === 'OWNER' && (
                            <Button
                                color="error"
                                disabled={household.sources.length > 0}
                                title={household.sources.length > 0 ? 'Siirrä tietolähteet ensin toiseen kotitalouteen' : undefined}
                                onClick={() => {
                                    if (window.confirm(`Poistetaanko kotitalous ${household.name}?`)) {
                                        remove.mutate({ id: household.id }, { onSuccess: () => router.push('/settings/households') });
                                    }
                                }}
                            >
                                Poista kotitalous
                            </Button>
                        )}
                    </Box>
                </Paper>
            )}

            {household.role && (
                <MembersSection
                    householdId={household.id}
                    role={household.role}
                    members={household.members}
                    currentUserId={currentUserId}
                />
            )}

            <Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>Tietolähteet</Typography>
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
                    {household.role ? 'Tietolähteet, joihin sinulla on pääsy.' : 'Sinulle jaetut tietolähteet.'}
                    {' '}Hallinta-oikeudella voit muuttaa nimeä, näkyvyyttä ja käyttöoikeuksia.
                </Typography>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                    {household.sources.map((source) => (
                        <SourceCard
                            key={source.accessId}
                            source={source}
                            currentUserId={currentUserId}
                            moveTargets={moveTargets}
                            initiallyOpen={source.accessId === hash}
                        />
                    ))}
                    {household.sources.length === 0 && (
                        <Typography variant="body2" color="text.secondary">Ei tietolähteitä.</Typography>
                    )}
                </Box>
            </Box>

            {household.role && <DatahubSyncSection householdId={household.id} />}

            {isManager && <MelcloudAccountsSection householdId={household.id} />}
        </Box>
    );
}
