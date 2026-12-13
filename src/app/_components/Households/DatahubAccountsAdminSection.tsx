'use client';

import { useState } from 'react';
import { Alert, Box, Button, MenuItem, Paper, TextField, Typography } from '@mui/material';
import dayjs from 'dayjs';
import { useDatahubAccounts, useDatahubMeteringPoints } from '@energyapp/app/_hooks/queries/household/useHouseholdQueries';
import {
    useCreateDatahubAccount,
    useDeleteDatahubAccount,
    useLinkDatahubAccount,
    useUpdateDatahubAccount,
} from '@energyapp/app/_hooks/mutations/household/useHouseholdMutations';
import { accountingPointTypeLabels, formatEan } from '@energyapp/app/_components/Contracts/metering-point-display';

// Ylläpito: Datahub accounts (#49). Each account is one person's Datahub login,
// served by its own FingridDatahubLogger instance at `endpoint`.

const sectionSx = { p: { xs: 1.5, sm: 2 }, borderRadius: 1 } as const;
const rowSx = { py: 1, borderBottom: '1px solid', borderColor: 'divider' } as const;

type Account = { id: number; name: string; endpoint: string; loginRequiredAt: Date | null; meteringPointCount: number };

function AccountForm({ initial, submitLabel, busy, onSubmit, onCancel }: {
    initial?: { name: string; endpoint: string };
    submitLabel: string;
    busy: boolean;
    onSubmit: (values: { name: string; endpoint: string }, reset: () => void) => void;
    onCancel?: () => void;
}) {
    const [name, setName] = useState(initial?.name ?? '');
    const [endpoint, setEndpoint] = useState(initial?.endpoint ?? '');
    const reset = () => { setName(''); setEndpoint(''); };
    return (
        <Box
            component="form"
            onSubmit={(e) => { e.preventDefault(); onSubmit({ name, endpoint }, reset); }}
            sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 1 }}
        >
            <TextField label="Nimi" size="small" value={name} onChange={(e) => setName(e.target.value)} sx={{ flex: '1 1 140px' }} />
            <TextField
                label="Loggerin osoite"
                placeholder="http://datahub-logger:80"
                size="small"
                value={endpoint}
                onChange={(e) => setEndpoint(e.target.value)}
                sx={{ flex: '2 1 240px' }}
            />
            <Button type="submit" variant="contained" disabled={!name.trim() || !endpoint.trim() || busy}>{submitLabel}</Button>
            {onCancel && <Button color="inherit" onClick={onCancel}>Peruuta</Button>}
        </Box>
    );
}

function AccountRow({ account }: { account: Account }) {
    const update = useUpdateDatahubAccount();
    const remove = useDeleteDatahubAccount();
    const [editing, setEditing] = useState(false);
    return (
        <Box sx={rowSx}>
            <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, flexWrap: 'wrap' }}>
                <Box sx={{ minWidth: 0, mr: 'auto' }}>
                    <Typography sx={{ fontWeight: 700 }}>{account.name}</Typography>
                    <Typography variant="caption" color="text.secondary" display="block" sx={{ overflowWrap: 'anywhere' }}>
                        {account.endpoint} · {account.meteringPointCount === 1 ? '1 mittapaikka' : `${account.meteringPointCount} mittapaikkaa`}
                    </Typography>
                </Box>
                {!editing && (
                    <Box sx={{ display: 'flex', gap: 0.5 }}>
                        <Button size="small" onClick={() => setEditing(true)}>Muokkaa</Button>
                        <Button
                            size="small"
                            color="error"
                            disabled={remove.isLoading}
                            onClick={() => {
                                const question = account.meteringPointCount > 0
                                    ? `Poistetaanko Datahub-tili ${account.name}? Sen ${account.meteringPointCount} mittapaikan tietoja ei enää haeta, ennen kuin ne liitetään toiseen tiliin.`
                                    : `Poistetaanko Datahub-tili ${account.name}?`;
                                if (window.confirm(question)) remove.mutate({ id: account.id });
                            }}
                        >
                            Poista
                        </Button>
                    </Box>
                )}
            </Box>
            {account.loginRequiredAt && (
                <Alert severity="warning" sx={{ mt: 1 }}>
                    Vaatii uuden kirjautumisen {dayjs(account.loginRequiredAt).format('D.M.YYYY HH:mm')} alkaen: aja InitialLogin, vaihda loggerin cookies.txt ja käynnistä se uudelleen.
                    Tila poistuu, kun seuraava haku onnistuu.
                </Alert>
            )}
            {editing && (
                <AccountForm
                    initial={account}
                    submitLabel="Tallenna"
                    busy={update.isLoading}
                    onSubmit={(values) => update.mutate({ id: account.id, ...values }, { onSuccess: () => setEditing(false) })}
                    onCancel={() => setEditing(false)}
                />
            )}
        </Box>
    );
}

function MeteringPointRow({ point, accounts }: {
    point: { ean: string; type: string; householdName: string | null; datahubAccountId: number | null };
    accounts: Account[];
}) {
    const link = useLinkDatahubAccount();
    return (
        <Box sx={{ ...rowSx, display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <Box sx={{ minWidth: 0, mr: 'auto' }}>
                <Typography sx={{ fontWeight: 700, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
                    {formatEan(point.ean)}
                </Typography>
                <Typography variant="caption" color="text.secondary">
                    {accountingPointTypeLabels[point.type] ?? point.type}
                    {` · ${point.householdName ?? 'ei kotitaloutta'}`}
                </Typography>
            </Box>
            <TextField
                select
                label="Datahub-tili"
                size="small"
                value={point.datahubAccountId ?? ''}
                disabled={link.isLoading}
                onChange={(e) => link.mutate({ ean: point.ean, datahubAccountId: e.target.value === '' ? null : Number(e.target.value) })}
                sx={{ flex: '0 1 220px', minWidth: 160 }}
                error={point.datahubAccountId === null}
            >
                <MenuItem value=""><em>Ei tiliä</em></MenuItem>
                {accounts.map((account) => <MenuItem key={account.id} value={account.id}>{account.name}</MenuItem>)}
            </TextField>
        </Box>
    );
}

export default function DatahubAccountsAdminSection() {
    const { data: accounts } = useDatahubAccounts();
    const { data: points } = useDatahubMeteringPoints();
    const create = useCreateDatahubAccount();

    return (
        <Paper variant="outlined" sx={sectionSx}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>Datahub-tilit</Typography>
            <Typography variant="caption" color="text.secondary" display="block">
                Jokainen tili on yhden henkilön Datahub-kirjautuminen omassa FingridDatahubLogger-instanssissaan.
                Mittapaikan tiedot haetaan sen tilin kautta, johon se on liitetty.
            </Typography>

            {(accounts ?? []).map((account) => <AccountRow key={account.id} account={account} />)}
            {accounts?.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Ei Datahub-tilejä.</Typography>}

            <Typography variant="subtitle2" sx={{ fontWeight: 700, mt: 2 }}>Uusi tili</Typography>
            <AccountForm
                submitLabel="Lisää"
                busy={create.isLoading}
                onSubmit={(values, reset) => create.mutate(values, { onSuccess: reset })}
            />

            <Typography variant="subtitle2" sx={{ fontWeight: 700, mt: 2 }}>Mittapaikat</Typography>
            <Typography variant="caption" color="text.secondary" display="block">
                Liittämättömät ensin. Liittämättömän mittapaikan tietoja ei haeta.
            </Typography>
            {(points ?? []).map((point) => <MeteringPointRow key={point.ean} point={point} accounts={accounts ?? []} />)}
            {points?.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>Ei mittapaikkoja.</Typography>}
        </Paper>
    );
}
