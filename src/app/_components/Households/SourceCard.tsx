'use client';

import { useState } from 'react';
import {
    Box,
    Button,
    Chip,
    Collapse,
    Divider,
    FormControlLabel,
    IconButton,
    MenuItem,
    Paper,
    Switch,
    TextField,
    Typography,
} from '@mui/material';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import {
    useMoveSource,
    useRemoveGrant,
    useRenameSource,
    useSetGrant,
    useSetRestricted,
    useSetSourceActive,
} from '@energyapp/app/_hooks/mutations/household/useHouseholdMutations';
import { LEVELS, levelDescriptions, levelLabels, typeLabels, userLabel } from './household-display';

type Level = (typeof LEVELS)[number];

export type Source = {
    accessId: string;
    accessName: string | null;
    type: string;
    restricted: boolean;
    availableTo: Date | null;
    level: Level;
    grants: { userId: string; level: Level; user: { name: string | null; email: string | null } }[];
};

export default function SourceCard({
    source,
    currentUserId,
    moveTargets,
    initiallyOpen,
}: {
    source: Source;
    currentUserId: string;
    /** Other households the user can move data sources to. */
    moveTargets: { id: number; name: string }[];
    initiallyOpen: boolean;
}) {
    const canManage = source.level === 'MANAGE';
    const [open, setOpen] = useState(initiallyOpen);
    const [name, setName] = useState(source.accessName ?? '');
    const [email, setEmail] = useState('');
    const [grantLevel, setGrantLevel] = useState<Level>('VIEW');
    const [target, setTarget] = useState<number | ''>('');

    const renameSource = useRenameSource();
    const setRestricted = useSetRestricted();
    const setSourceActive = useSetSourceActive();
    const setGrant = useSetGrant();
    const removeGrant = useRemoveGrant();
    const moveSource = useMoveSource();

    const inactive = source.availableTo !== null && new Date(source.availableTo) <= new Date();
    const title = source.accessName ?? source.accessId;

    const addGrant = async () => {
        const ok = await setGrant.mutateAsync({ accessId: source.accessId, email, level: grantLevel }).catch(() => null);
        if (ok) setEmail('');
    };

    return (
        <Paper id={source.accessId} variant="outlined" sx={{ borderRadius: 1, overflow: 'hidden', scrollMarginTop: 80 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 2, py: 1.25 }}>
                <Box sx={{ minWidth: 0, mr: 'auto' }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                        <Typography sx={{ fontWeight: 700, overflowWrap: 'anywhere' }}>{title}</Typography>
                        <Chip size="small" variant="outlined" label={typeLabels[source.type] ?? source.type} sx={{ borderRadius: 1 }} />
                        {source.restricted && <Chip size="small" color="warning" variant="outlined" label="Rajattu" sx={{ borderRadius: 1 }} />}
                        {inactive && <Chip size="small" variant="outlined" label="Pois käytöstä" sx={{ borderRadius: 1 }} />}
                    </Box>
                    <Typography variant="caption" color="text.secondary" sx={{ overflowWrap: 'anywhere' }}>
                        {source.accessId} · oikeutesi: {levelLabels[source.level]}
                    </Typography>
                </Box>
                {canManage && (
                    <IconButton
                        aria-label={open ? `Sulje: ${title}` : `Hallinnoi: ${title}`}
                        aria-expanded={open}
                        onClick={() => setOpen(!open)}
                        sx={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 150ms' }}
                    >
                        <ExpandMoreIcon />
                    </IconButton>
                )}
            </Box>

            {canManage && (
                <Collapse in={open} unmountOnExit>
                    <Divider />
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, p: 2 }}>
                        <Box
                            component="form"
                            onSubmit={(e) => { e.preventDefault(); renameSource.mutate({ accessId: source.accessId, name }); }}
                            sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}
                        >
                            <TextField label="Nimi" size="small" value={name} onChange={(e) => setName(e.target.value)} sx={{ flex: '1 1 220px' }} />
                            <Button type="submit" variant="outlined" disabled={!name.trim() || name === source.accessName}>Tallenna</Button>
                        </Box>

                        <FormControlLabel
                            control={
                                <Switch
                                    checked={source.restricted}
                                    onChange={(e) => setRestricted.mutate({ accessId: source.accessId, restricted: e.target.checked })}
                                />
                            }
                            label={
                                <Box>
                                    <Typography>Rajattu</Typography>
                                    <Typography variant="caption" color="text.secondary">
                                        Vain omistajat, ylläpitäjät ja alla luetellut näkevät tämän.
                                    </Typography>
                                </Box>
                            }
                        />

                        <Box>
                            <Typography sx={{ fontWeight: 600 }}>Käyttöoikeudet</Typography>
                            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
                                Lisäoikeuksia yksittäisille käyttäjille, myös kotitalouden ulkopuolisille.
                            </Typography>
                            {source.grants.length === 0 && (
                                <Typography variant="body2" color="text.secondary">Ei lisättyjä käyttöoikeuksia.</Typography>
                            )}
                            {source.grants.map((grant) => (
                                <Box key={grant.userId} sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap', mb: 0.5 }}>
                                    <Typography variant="body2" sx={{ flex: '1 1 180px', minWidth: 0, overflowWrap: 'anywhere' }}>
                                        {userLabel(grant.user)}
                                    </Typography>
                                    <TextField
                                        select
                                        size="small"
                                        value={grant.level}
                                        onChange={(e) => setGrant.mutate({ accessId: source.accessId, email: grant.user.email ?? '', level: e.target.value as Level })}
                                        disabled={!grant.user.email}
                                        sx={{ width: 140 }}
                                        aria-label={`Taso: ${userLabel(grant.user)}`}
                                    >
                                        {LEVELS.map((l) => <MenuItem key={l} value={l}>{levelLabels[l]}</MenuItem>)}
                                    </TextField>
                                    <IconButton
                                        aria-label={`Poista käyttöoikeus: ${userLabel(grant.user)}`}
                                        disabled={grant.userId === currentUserId}
                                        onClick={() => removeGrant.mutate({ accessId: source.accessId, userId: grant.userId })}
                                    >
                                        <DeleteOutlineIcon />
                                    </IconButton>
                                </Box>
                            ))}
                            <Box
                                component="form"
                                onSubmit={(e) => { e.preventDefault(); void addGrant(); }}
                                sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 1 }}
                            >
                                <TextField
                                    label="Sähköposti"
                                    type="email"
                                    size="small"
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    sx={{ flex: '1 1 200px' }}
                                />
                                <TextField
                                    select
                                    size="small"
                                    label="Taso"
                                    value={grantLevel}
                                    onChange={(e) => setGrantLevel(e.target.value as Level)}
                                    helperText={levelDescriptions[grantLevel]}
                                    sx={{ width: 140 }}
                                >
                                    {LEVELS.map((l) => <MenuItem key={l} value={l}>{levelLabels[l]}</MenuItem>)}
                                </TextField>
                                <Button type="submit" variant="outlined" disabled={!email.trim() || setGrant.isLoading} sx={{ alignSelf: 'flex-start' }}>
                                    Anna oikeus
                                </Button>
                            </Box>
                        </Box>

                        {moveTargets.length > 0 && (
                            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
                                <TextField
                                    select
                                    size="small"
                                    label="Siirrä kotitalouteen"
                                    value={target}
                                    onChange={(e) => setTarget(Number(e.target.value))}
                                    sx={{ flex: '1 1 220px' }}
                                >
                                    {moveTargets.map((h) => <MenuItem key={h.id} value={h.id}>{h.name}</MenuItem>)}
                                </TextField>
                                <Button
                                    variant="outlined"
                                    disabled={target === ''}
                                    onClick={() => {
                                        if (target !== '' && window.confirm(`Siirretäänkö ${title}?`)) {
                                            moveSource.mutate({ accessId: source.accessId, householdId: target });
                                        }
                                    }}
                                >
                                    Siirrä
                                </Button>
                            </Box>
                        )}

                        <Box>
                            <Button
                                color={inactive ? 'primary' : 'warning'}
                                variant="text"
                                onClick={() => {
                                    if (inactive || window.confirm(`Poistetaanko ${title} käytöstä? Historiatiedot säilyvät.`)) {
                                        setSourceActive.mutate({ accessId: source.accessId, active: inactive });
                                    }
                                }}
                            >
                                {inactive ? 'Ota takaisin käyttöön' : 'Poista käytöstä'}
                            </Button>
                        </Box>
                    </Box>
                </Collapse>
            )}
        </Paper>
    );
}
