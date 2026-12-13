'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, Box, Button, ButtonBase, Chip, CircularProgress, Paper, TextField, Typography } from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import { useHouseholdMe, useHouseholds } from '@energyapp/app/_hooks/queries/household/useHouseholdQueries';
import { useCreateHousehold } from '@energyapp/app/_hooks/mutations/household/useHouseholdMutations';
import { roleLabels } from '@energyapp/app/_components/Households/household-display';

export default function HouseholdsPage() {
    const router = useRouter();
    const { data: me } = useHouseholdMe();
    const { data, isLoading, isError } = useHouseholds();
    const create = useCreateHousehold();
    const [creating, setCreating] = useState(false);
    const [name, setName] = useState('');
    const households = data ?? [];

    const submit = async () => {
        const created = await create.mutateAsync({ name }).catch(() => null);
        if (created) {
            setCreating(false);
            setName('');
            router.push(`/settings/households/${created.id}`);
        }
    };

    return (
        <Box sx={{ width: '100%', maxWidth: 900, mx: 'auto' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
                <Box sx={{ minWidth: 0, mr: 'auto' }}>
                    <Typography variant="h6" component="h1" sx={{ lineHeight: 1.2 }}>
                        Kotitaloudet
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                        Jäsenet, tietolähteet ja käyttöoikeudet
                    </Typography>
                </Box>
                {me?.canCreateHousehold && !creating && (
                    <Button variant="contained" startIcon={<AddIcon />} onClick={() => setCreating(true)} sx={{ flexShrink: 0 }}>
                        Lisää
                    </Button>
                )}
            </Box>

            {creating && (
                <Paper variant="outlined" sx={{ borderRadius: 1, p: 2, mb: 2 }}>
                    <Box
                        component="form"
                        onSubmit={(e) => { e.preventDefault(); void submit(); }}
                        sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}
                    >
                        <TextField
                            label="Kotitalouden nimi"
                            value={name}
                            onChange={(e) => setName(e.target.value)}
                            size="small"
                            autoFocus
                            sx={{ flex: '1 1 220px' }}
                        />
                        <Button type="submit" variant="contained" disabled={!name.trim() || create.isLoading}>
                            Luo
                        </Button>
                        <Button color="inherit" onClick={() => setCreating(false)}>Peruuta</Button>
                    </Box>
                </Paper>
            )}

            {isLoading ? (
                <Box sx={{ display: 'grid', placeItems: 'center', py: 6 }}>
                    <CircularProgress aria-label="Ladataan kotitalouksia" />
                </Box>
            ) : isError ? (
                <Alert severity="error">Virhe ladattaessa kotitalouksia.</Alert>
            ) : households.length === 0 ? (
                <Paper variant="outlined" sx={{ borderRadius: 1, p: 3, textAlign: 'center' }}>
                    <Typography>Et kuulu vielä yhteenkään kotitalouteen.</Typography>
                </Paper>
            ) : (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                    {households.map((household) => (
                        <Paper key={household.id} variant="outlined" sx={{ borderRadius: 1, overflow: 'hidden' }}>
                            <ButtonBase
                                onClick={() => router.push(`/settings/households/${household.id}`)}
                                sx={{ width: '100%', display: 'flex', alignItems: 'center', gap: 1, textAlign: 'left', px: 2, py: 1.5 }}
                            >
                                <Box sx={{ minWidth: 0, mr: 'auto' }}>
                                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                                        <Typography variant="subtitle1" sx={{ fontWeight: 700, lineHeight: 1.3 }}>
                                            {household.name}
                                        </Typography>
                                        <Chip
                                            size="small"
                                            variant="outlined"
                                            label={household.role ? roleLabels[household.role] : 'Jaettu sinulle'}
                                            sx={{ borderRadius: 1 }}
                                        />
                                    </Box>
                                    <Typography variant="caption" color="text.secondary">
                                        {household.memberCount === 1 ? '1 jäsen' : `${household.memberCount} jäsentä`}
                                        {' · '}
                                        {household.sourceCount === 1 ? '1 tietolähde' : `${household.sourceCount} tietolähdettä`}
                                    </Typography>
                                </Box>
                                <ChevronRightIcon sx={{ color: 'text.secondary', flexShrink: 0 }} />
                            </ButtonBase>
                        </Paper>
                    ))}
                </Box>
            )}
        </Box>
    );
}
