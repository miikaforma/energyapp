'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
    Autocomplete,
    Box,
    Button,
    Chip,
    CircularProgress,
    IconButton,
    Paper,
    Stack,
    TextField,
    ToggleButton,
    ToggleButtonGroup,
    Typography,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { accountingPointTypeDescriptions, accountingPointTypeLabels, formatEan } from '@energyapp/app/_components/Contracts/metering-point-display';
import { useForm } from '@tanstack/react-form';
import { accountingPointType } from '@energyapp/generated/enums';
import useUpsertMeteringPoint from '@energyapp/app/_hooks/mutations/contract/useUpsertMeteringPoint';
import useGetMeteringPoint from '@energyapp/app/_hooks/queries/contract/useGetMeteringPoint';
import useGetMeteringPointUserAccesses from '@energyapp/app/_hooks/queries/contract/useGetMeteringPointUserAccesses';
import useGetMeteringPointAccessUsers from '@energyapp/app/_hooks/queries/contract/useGetMeteringPointAccessUsers';
import useSetMeteringPointUserAccesses from '@energyapp/app/_hooks/mutations/contract/useSetMeteringPointUserAccesses';
import { type meteringPoint as MeteringPointType } from "@energyapp/generated/client";
import dayjs from 'dayjs';

export default function MeteringPointForm() {
    const router = useRouter();
    const params = useParams();
    const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
    const meteringPointId = Array.isArray(params.meteringPointId) ? params.meteringPointId[0] : params.meteringPointId;
    const isEdit = Boolean(meteringPointId);

    // Fetch metering point data if editing
    const { data: meteringPoint, isLoading: isMeteringPointLoading } = useGetMeteringPoint({ meteringPointId });
    const { data: userAccesses } = useGetMeteringPointUserAccesses({ meteringPointId });
    const { data: users } = useGetMeteringPointAccessUsers({ enabled: isEdit });

    const setUserAccesses = useSetMeteringPointUserAccesses();

    useEffect(() => {
        if (!isEdit || !userAccesses) return;
        setSelectedUserIds(userAccesses.map((access) => access.userId));
    }, [isEdit, userAccesses]);

    const upsert = useUpsertMeteringPoint();
    const savedUserIds = (userAccesses ?? []).map((access) => access.userId);
    const accessesChanged =
        isEdit &&
        userAccesses !== undefined &&
        (savedUserIds.length !== selectedUserIds.length ||
            savedUserIds.some((id) => !selectedUserIds.includes(id)));

    const initialValues = useMemo<MeteringPointFormValues>(() => {
        if (isEdit && meteringPoint) {
            return {
                metering_point_ean: meteringPoint.metering_point_ean,
                type: meteringPoint.type || 'AG01',
                street_name: meteringPoint.street_name || '',
                building_number: meteringPoint.building_number || '',
                postal_code: meteringPoint.postal_code || '',
                post_office: meteringPoint.post_office || '',
                start_date: meteringPoint.start_date instanceof Date ? meteringPoint.start_date : new Date(meteringPoint.start_date ?? Date.now()),
            };
        }
        return {
            metering_point_ean: '',
            type: 'AG01',
            street_name: '',
            building_number: '',
            postal_code: '',
            post_office: '',
            start_date: new Date(),
        };
    }, [isEdit, meteringPoint]);

    const form = useForm({
        defaultValues: initialValues,
        onSubmit: async ({ value }) => {
            const payload = {
                ...value,
                street_name: value.street_name ?? undefined,
                building_number: value.building_number ?? undefined,
                postal_code: value.postal_code ?? undefined,
                post_office: value.post_office ?? undefined,
                start_date:
                    value.start_date instanceof Date
                        ? dayjs(value.start_date).format('YYYY-MM-DDTHH:mm:ssZ')
                        : value.start_date,
            };

            try {
                await upsert.mutateAsync(payload);
                if (accessesChanged && meteringPointId) {
                    await setUserAccesses.mutateAsync({
                        metering_point_ean: meteringPointId,
                        userIds: selectedUserIds,
                    });
                }
            } catch {
                // The hooks show an error toast; stay on the page.
                return;
            }
            router.push('/settings/meteringPoints');
        },
    });

    if (isEdit && isMeteringPointLoading) {
        return (
            <Box sx={{ display: 'grid', placeItems: 'center', py: 6 }}>
                <CircularProgress aria-label="Ladataan mittapaikkaa" />
            </Box>
        );
    }

    const sectionSx = { p: { xs: 1.5, sm: 2 }, borderRadius: 1 } as const;
    const sectionTitle = (title: string, caption?: string) => (
        <Box sx={{ mb: 1.5 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>{title}</Typography>
            {caption && (
                <Typography variant="caption" color="text.secondary">{caption}</Typography>
            )}
        </Box>
    );
    const userLabel = (user: { id: string; email: string | null; name: string | null }) =>
        user.email ?? user.name ?? user.id;
    const selectedUsers = (users ?? []).filter((user) => selectedUserIds.includes(user.id));

    return (
        <Box sx={{ width: '100%', maxWidth: 640, mx: 'auto' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
                <IconButton aria-label="Takaisin mittapaikkoihin" onClick={() => router.push('/settings/meteringPoints')} sx={{ ml: -1 }}>
                    <ArrowBackIcon />
                </IconButton>
                <Box sx={{ minWidth: 0 }}>
                    <Typography variant="h6" component="h1" sx={{ lineHeight: 1.2 }}>
                        {isEdit ? 'Muokkaa mittapaikkaa' : 'Uusi mittapaikka'}
                    </Typography>
                    {isEdit && meteringPointId && (
                        <Typography variant="caption" color="text.secondary" display="block" sx={{ overflowWrap: 'anywhere' }}>
                            EAN {formatEan(meteringPointId)}
                        </Typography>
                    )}
                </Box>
            </Box>

            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    void form.handleSubmit();
                }}
                noValidate
            >
                <Stack spacing={2}>
                    <Paper variant="outlined" sx={sectionSx}>
                        {sectionTitle('Mittapaikka')}
                        <Stack spacing={2}>
                            <form.Field
                                name="metering_point_ean"
                                validators={{
                                    onBlur: ({ value }) => !value.trim() ? 'EAN-tunnus on pakollinen' : undefined,
                                    onSubmit: ({ value }) => !value.trim() ? 'EAN-tunnus on pakollinen' : undefined,
                                }}
                            >
                                {(field) => (
                                    <TextField
                                        label="EAN-tunnus"
                                        value={field.state.value}
                                        onChange={(e) => field.handleChange(e.target.value.replace(/\s/g, ''))}
                                        onBlur={field.handleBlur}
                                        required
                                        disabled={isEdit}
                                        error={field.state.meta.isTouched && !field.state.meta.isValid}
                                        helperText={
                                            field.state.meta.isTouched && !field.state.meta.isValid
                                                ? field.state.meta.errors.join(', ')
                                                : isEdit
                                                    ? 'EAN-tunnusta ei voi muuttaa'
                                                    : '18-numeroinen tunnus sähkölaskulta'
                                        }
                                        slotProps={{ htmlInput: { inputMode: 'numeric', autoComplete: 'off' } }}
                                    />
                                )}
                            </form.Field>

                            <form.Field name="type">
                                {(field) => (
                                    <Box>
                                        <ToggleButtonGroup
                                            exclusive
                                            fullWidth
                                            value={field.state.value}
                                            onChange={(_e, value: accountingPointType | null) => {
                                                if (value) field.handleChange(value);
                                            }}
                                            aria-label="Mittapaikan tyyppi"
                                        >
                                            {Object.values(accountingPointType).map((t) => (
                                                <ToggleButton key={t} value={t}>
                                                    {accountingPointTypeLabels[t] ?? t}
                                                </ToggleButton>
                                            ))}
                                        </ToggleButtonGroup>
                                        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5, mx: 1.75 }}>
                                            {accountingPointTypeDescriptions[field.state.value]}
                                        </Typography>
                                    </Box>
                                )}
                            </form.Field>

                            <form.Field name="start_date">
                                {(field) => (
                                    <TextField
                                        label="Aloituspäivä"
                                        type="date"
                                        value={
                                            field.state.value instanceof Date
                                                ? dayjs(field.state.value).format('YYYY-MM-DD')
                                                : ''
                                        }
                                        onChange={(e) => {
                                            const [year, month, day] = e.target.value.split('-').map(Number);
                                            if (!year || !month || !day) return;
                                            field.handleChange(new Date(year, month - 1, day, 0, 0, 0));
                                        }}
                                        slotProps={{ inputLabel: { shrink: true } }}
                                    />
                                )}
                            </form.Field>
                        </Stack>
                    </Paper>

                    <Paper variant="outlined" sx={sectionSx}>
                        {sectionTitle('Osoite')}
                        <Stack spacing={2}>
                            <Box sx={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 1.5 }}>
                                <form.Field name="street_name">
                                    {(field) => (
                                        <TextField
                                            label="Katuosoite"
                                            value={field.state.value ?? ''}
                                            onChange={(e) => field.handleChange(e.target.value)}
                                            slotProps={{ htmlInput: { autoComplete: 'address-line1' } }}
                                        />
                                    )}
                                </form.Field>
                                <form.Field name="building_number">
                                    {(field) => (
                                        <TextField
                                            label="Numero"
                                            value={field.state.value ?? ''}
                                            onChange={(e) => field.handleChange(e.target.value)}
                                        />
                                    )}
                                </form.Field>
                            </Box>
                            <Box sx={{ display: 'grid', gridTemplateColumns: 'minmax(124px, 1fr) 2fr', gap: 1.5 }}>
                                <form.Field name="postal_code">
                                    {(field) => (
                                        <TextField
                                            label="Postinumero"
                                            value={field.state.value ?? ''}
                                            onChange={(e) => field.handleChange(e.target.value)}
                                            slotProps={{ htmlInput: { inputMode: 'numeric', autoComplete: 'postal-code' } }}
                                        />
                                    )}
                                </form.Field>
                                <form.Field name="post_office">
                                    {(field) => (
                                        <TextField
                                            label="Postitoimipaikka"
                                            value={field.state.value ?? ''}
                                            onChange={(e) => field.handleChange(e.target.value)}
                                            slotProps={{ htmlInput: { autoComplete: 'address-level2' } }}
                                        />
                                    )}
                                </form.Field>
                            </Box>
                        </Stack>
                    </Paper>

                    {isEdit && (
                        <Paper variant="outlined" sx={sectionSx}>
                            {sectionTitle('Käyttöoikeudet', 'Kotitalouden jäsenet näkevät mittapaikan aina. Tässä voit antaa täydet oikeudet myös muille käyttäjille.')}
                            <Autocomplete
                                multiple
                                options={users ?? []}
                                value={selectedUsers}
                                onChange={(_e, value) => setSelectedUserIds(value.map((user) => user.id))}
                                getOptionLabel={userLabel}
                                isOptionEqualToValue={(option, value) => option.id === value.id}
                                disableCloseOnSelect
                                filterSelectedOptions
                                noOptionsText="Ei käyttäjiä"
                                renderValue={(value, getItemProps) =>
                                    value.map((user, index) => {
                                        const { key, ...itemProps } = getItemProps({ index });
                                        return (
                                            <Chip
                                                key={key}
                                                {...itemProps}
                                                label={userLabel(user)}
                                                size="small"
                                                sx={{ borderRadius: 1 }}
                                            />
                                        );
                                    })
                                }
                                renderInput={(params) => (
                                    <TextField {...params} label="Käyttäjät" placeholder="Hae käyttäjää" />
                                )}
                            />
                            {accessesChanged && (
                                <Typography variant="caption" color="warning.main" display="block" sx={{ mt: 1 }}>
                                    Muutokset tallennetaan, kun painat Tallenna.
                                </Typography>
                            )}
                        </Paper>
                    )}

                    <Paper
                        elevation={6}
                        sx={{
                            position: 'sticky',
                            bottom: { xs: 64, sm: 72 },
                            zIndex: 10,
                            display: 'flex',
                            gap: 1,
                            p: 1,
                            borderRadius: 1,
                            border: '1px solid',
                            borderColor: 'divider',
                        }}
                    >
                        <Button type="button" color="inherit" onClick={() => router.push('/settings/meteringPoints')} sx={{ flex: 1 }}>
                            Peruuta
                        </Button>
                        <form.Subscribe selector={(state) => [state.canSubmit, state.isSubmitting]}>
                            {([canSubmit, isSubmitting]) => (
                                <Button
                                    type="submit"
                                    variant="contained"
                                    disabled={!canSubmit || isSubmitting}
                                    sx={{ flex: 2 }}
                                >
                                    {isSubmitting ? 'Tallennetaan...' : 'Tallenna'}
                                </Button>
                            )}
                        </form.Subscribe>
                    </Paper>
                </Stack>
            </form>
        </Box>
    );
}

export type MeteringPointFormValues = Omit<
    MeteringPointType,
    'createdAt' | 'updatedAt'
>
// & {
//     // For form, make all fields except metering_point_ean optional (for flexibility)
//     metering_point_ean: string;
//     type?: keyof typeof accountingPointType;
//     street_name?: string;
//     building_number?: string;
//     postal_code?: string;
//     post_office?: string;
//     start_date?: string;
// };