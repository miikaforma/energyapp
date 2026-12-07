'use client';

import { useMemo } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import {
    Box,
    Button,
    TextField,
    Typography,
    Stack,
    CircularProgress,
    MenuItem,
    FormControlLabel,
    IconButton,
    Paper,
    Switch,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import NumberInput from '@energyapp/app/_components/Forms/NumberInput';
import { contractTypeDescriptions, contractTypeLabels } from '@energyapp/app/_components/Contracts/contract-display';
import { useForm } from '@tanstack/react-form';
import dayjs from 'dayjs';
import useGetContract from '@energyapp/app/_hooks/queries/contract/useGetContract';
import useUpsertContract from '@energyapp/app/_hooks/mutations/contract/useUpsertContract';

type ContractFormValues = {
    id?: number;
    metering_point_ean: string;
    contract_type: number;
    start_date: Date;
    end_date?: Date;

    night_start_hour?: number;
    night_end_hour?: number;
    basic_fee: number;
    day_fee?: number;
    night_fee?: number;
    margin?: number;
    negative_no_tax?: boolean;

    night_start_hour_transfer?: number;
    night_end_hour_transfer?: number;
    basic_fee_transfer: number;
    day_fee_transfer: number;
    night_fee_transfer: number;
    tax_fee_transfer: number;
    negative_no_tax_transfer?: boolean;

    tax_percentage: number;
};

export default function ContractForm() {
    const router = useRouter();
    const params = useParams();
    const searchParams = useSearchParams();
    const meteringPointId = Array.isArray(params.meteringPointId)
        ? params.meteringPointId[0]
        : params.meteringPointId;
    const contractId = Array.isArray(params.contractId)
        ? Number(params.contractId[0])
        : Number(params.contractId);
    const isEdit = Boolean(contractId);

    const templateId = !isEdit ? Number(searchParams.get('templateId')) || undefined : undefined;

    const { data: contract, isLoading: isContractLoading } = useGetContract(
        { contractId }
    );

    const { data: templateContract, isLoading: isTemplateLoading } = useGetContract(
        { contractId: templateId! },
    );

    const upsert = useUpsertContract({
        onSuccess: () => {
            router.back();
        },
    });

    const initialValues = useMemo<ContractFormValues>(() => {
        if (isEdit && contract) {
            const toDate = (value: Date | string | null | undefined): Date | undefined => {
                if (!value) return undefined;
                return value instanceof Date ? value : new Date(value);
            };

            return {
                id: contract.id,
                metering_point_ean: contract.metering_point_ean ?? '',
                contract_type: contract.contract_type ?? 1,
                start_date: toDate(contract.start_date) ?? new Date(),
                end_date: toDate(contract.end_date),

                night_start_hour: contract.night_start_hour ?? 22,
                night_end_hour: contract.night_end_hour ?? 7,
                basic_fee: contract.basic_fee ?? 0,
                day_fee: contract.day_fee ?? undefined,
                night_fee: contract.night_fee ?? undefined,
                margin: contract.margin ?? undefined,
                negative_no_tax: contract.negative_no_tax ?? false,

                night_start_hour_transfer: contract.night_start_hour_transfer ?? 22,
                night_end_hour_transfer: contract.night_end_hour_transfer ?? 7,
                basic_fee_transfer: contract.basic_fee_transfer ?? 0,
                day_fee_transfer: contract.day_fee_transfer ?? 0,
                night_fee_transfer: contract.night_fee_transfer ?? 0,
                tax_fee_transfer: contract.tax_fee_transfer ?? 0,
                negative_no_tax_transfer: contract.negative_no_tax_transfer ?? false,

                tax_percentage: contract.tax_percentage ?? 25.5,
            };
        }

        const tpl = !isEdit ? templateContract : undefined;

        return {
            id: undefined,
            metering_point_ean: meteringPointId ?? '',
            contract_type: tpl?.contract_type ?? 1,
            start_date: new Date(),
            end_date: undefined,

            night_start_hour: tpl?.night_start_hour ?? 22,
            night_end_hour: tpl?.night_end_hour ?? 7,
            basic_fee: tpl?.basic_fee ?? 0,
            day_fee: tpl?.day_fee ?? undefined,
            night_fee: tpl?.night_fee ?? undefined,
            margin: tpl?.margin ?? undefined,
            negative_no_tax: tpl?.negative_no_tax ?? false,

            night_start_hour_transfer: tpl?.night_start_hour_transfer ?? 22,
            night_end_hour_transfer: tpl?.night_end_hour_transfer ?? 7,
            basic_fee_transfer: tpl?.basic_fee_transfer ?? 0,
            day_fee_transfer: tpl?.day_fee_transfer ?? 0,
            night_fee_transfer: tpl?.night_fee_transfer ?? 0,
            tax_fee_transfer: tpl?.tax_fee_transfer ?? 0,
            negative_no_tax_transfer: tpl?.negative_no_tax_transfer ?? false,

            tax_percentage: tpl?.tax_percentage ?? 25.5,
        };
    }, [isEdit, contract, templateContract]);

    const form = useForm({
        defaultValues: initialValues,
        onSubmit: async ({ value }) => {
            const payload = {
                id: value.id,
                metering_point_ean: value.metering_point_ean,
                contract_type: value.contract_type,
                start_date: dayjs(value.start_date).startOf('day').format('YYYY-MM-DDTHH:mm:ssZ'),
                end_date: value.end_date
                    ? dayjs(value.end_date).endOf('day').format('YYYY-MM-DDTHH:mm:ssZ')
                    : undefined,

                night_start_hour: value.night_start_hour ?? undefined,
                night_end_hour: value.night_end_hour ?? undefined,
                basic_fee: value.basic_fee ?? 0,
                day_fee: value.day_fee ?? undefined,
                night_fee: value.night_fee ?? undefined,
                margin: value.margin ?? undefined,
                negative_no_tax: value.negative_no_tax ?? false,

                night_start_hour_transfer: value.night_start_hour_transfer ?? undefined,
                night_end_hour_transfer: value.night_end_hour_transfer ?? undefined,
                basic_fee_transfer: value.basic_fee_transfer ?? 0,
                day_fee_transfer: value.day_fee_transfer ?? 0,
                night_fee_transfer: value.night_fee_transfer ?? 0,
                tax_fee_transfer: value.tax_fee_transfer ?? 0,
                negative_no_tax_transfer: value.negative_no_tax_transfer ?? false,

                tax_percentage: value.tax_percentage ?? 25.5,
            };

            await upsert.mutateAsync(payload);
        },
    });

    if (isEdit && isContractLoading) {
        return (
            <Box
                sx={{
                    margin: '40px auto',
                    borderRadius: 4,
                    boxShadow: 2,
                    p: 3,
                    display: 'grid',
                    placeItems: 'center',
                }}
            >
                <CircularProgress />
            </Box>
        );
    }

    if (!isEdit && templateId && isTemplateLoading) {
        return (
            <Box
                sx={{
                    margin: '40px auto',
                    borderRadius: 4,
                    boxShadow: 2,
                    p: 3,
                    display: 'grid',
                    placeItems: 'center',
                }}
            >
                <CircularProgress />
            </Box>
        );
    }

    const isMissing = (value: number | undefined) =>
        value === undefined || value === null || Number.isNaN(value) ? 'Pakollinen' : undefined;
    const isHour = (value: number | undefined) =>
        value === undefined || value === null
            ? undefined
            : Number.isInteger(value) && value >= 0 && value <= 23
                ? undefined
                : 'Tunti 0–23';
    const errorText = (meta: { isTouched: boolean; errors: unknown[] }) =>
        meta.errors.length > 0 && meta.isTouched ? meta.errors.join(', ') : undefined;

    const sectionSx = { p: { xs: 1.5, sm: 2 }, borderRadius: 1 } as const;
    const pairSx = { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5 } as const;
    const sectionTitle = (title: string, caption?: string) => (
        <Box sx={{ mb: 1.5 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>{title}</Typography>
            {caption && (
                <Typography variant="caption" color="text.secondary">{caption}</Typography>
            )}
        </Box>
    );

    return (
        <Box sx={{ width: '100%', maxWidth: 640, mx: 'auto' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
                <IconButton aria-label="Takaisin" onClick={() => router.back()} sx={{ ml: -1 }}>
                    <ArrowBackIcon />
                </IconButton>
                <Box sx={{ minWidth: 0 }}>
                    <Typography variant="h6" component="h1" sx={{ lineHeight: 1.2 }}>
                        {isEdit ? 'Muokkaa sopimusta' : templateId ? 'Uusi sopimus pohjasta' : 'Uusi sopimus'}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" display="block" noWrap>
                        Käyttöpaikka {meteringPointId}
                    </Typography>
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
                        {sectionTitle('Sopimus')}
                        <Stack spacing={2}>
                            <form.Field name="contract_type">
                                {(field) => (
                                    <TextField
                                        select
                                        fullWidth
                                        label="Tyyppi"
                                        value={field.state.value}
                                        onChange={(e) => {
                                            const newType = Number(e.target.value);
                                            field.handleChange(newType);
                                            if (newType === 3) {
                                                form.setFieldValue('day_fee', undefined as never);
                                                form.setFieldValue('night_fee', undefined as never);
                                            } else if (newType === 2 || newType === 4) {
                                                form.setFieldValue('margin', undefined as never);
                                            }
                                        }}
                                        helperText={contractTypeDescriptions[field.state.value]}
                                        required
                                    >
                                        {Object.entries(contractTypeLabels).map(([key, label]) => (
                                            <MenuItem key={key} value={Number(key)}>
                                                {label}
                                            </MenuItem>
                                        ))}
                                    </TextField>
                                )}
                            </form.Field>

                            <Box sx={pairSx}>
                                <form.Field name="start_date">
                                    {(field) => (
                                        <TextField
                                            label="Alkaa"
                                            type="date"
                                            value={
                                                field.state.value instanceof Date
                                                    ? dayjs(field.state.value).format('YYYY-MM-DD')
                                                    : ''
                                            }
                                            onChange={(e) => {
                                                const v = e.target.value;
                                                if (!v) return;
                                                const [year, month, day] = v.split('-').map(Number);
                                                if (!year || !month || !day) return;
                                                field.handleChange(new Date(year, month - 1, day));
                                            }}
                                            slotProps={{ inputLabel: { shrink: true } }}
                                            required
                                        />
                                    )}
                                </form.Field>
                                <form.Field name="end_date">
                                    {(field) => (
                                        <TextField
                                            label="Päättyy"
                                            value={
                                                field.state.value instanceof Date
                                                    ? dayjs(field.state.value).format('D.M.YYYY')
                                                    : 'Toistaiseksi'
                                            }
                                            disabled
                                            slotProps={{ inputLabel: { shrink: true } }}
                                        />
                                    )}
                                </form.Field>
                            </Box>
                            <Typography variant="caption" color="text.secondary" sx={{ mt: '4px !important' }}>
                                Päättymispäivä asetetaan automaattisesti, kun seuraava sopimus lisätään.
                            </Typography>
                        </Stack>
                    </Paper>

                    <form.Subscribe selector={(state) => state.values.contract_type}>
                        {(contractType) => (
                            <Paper variant="outlined" sx={sectionSx}>
                                {sectionTitle('Energia', 'Sähkönmyyjän hinnat')}
                                <Stack spacing={2}>
                                    <form.Field name="basic_fee" validators={{ onChange: ({ value }) => isMissing(value), onSubmit: ({ value }) => isMissing(value) }}>
                                        {(field) => (
                                            <NumberInput
                                                label="Perusmaksu"
                                                unit="€/kk"
                                                value={field.state.value}
                                                onChange={(value) => field.handleChange(value as never)}
                                                onBlur={field.handleBlur}
                                                error={Boolean(errorText(field.state.meta))}
                                                helperText={errorText(field.state.meta)}
                                                required
                                            />
                                        )}
                                    </form.Field>

                                    {(contractType === 2 || contractType === 4) && (
                                        <Box sx={pairSx}>
                                            <form.Field name="day_fee">
                                                {(field) => (
                                                    <NumberInput
                                                        label="Päivä"
                                                        unit="snt/kWh"
                                                        value={field.state.value}
                                                        onChange={(value) => field.handleChange(value as never)}
                                                    />
                                                )}
                                            </form.Field>
                                            <form.Field name="night_fee">
                                                {(field) => (
                                                    <NumberInput
                                                        label="Yö"
                                                        unit="snt/kWh"
                                                        value={field.state.value}
                                                        onChange={(value) => field.handleChange(value as never)}
                                                    />
                                                )}
                                            </form.Field>
                                        </Box>
                                    )}

                                    {contractType === 3 && (
                                        <form.Field
                                            name="margin"
                                            validators={{
                                                onChange: ({ value }) => isMissing(value) && 'Marginaali on pakollinen tuntihinnoittelulla',
                                                onSubmit: ({ value }) => isMissing(value) && 'Marginaali on pakollinen tuntihinnoittelulla',
                                            }}
                                        >
                                            {(field) => (
                                                <NumberInput
                                                    label="Marginaali"
                                                    unit="snt/kWh"
                                                    value={field.state.value}
                                                    onChange={(value) => field.handleChange(value as never)}
                                                    onBlur={field.handleBlur}
                                                    error={Boolean(errorText(field.state.meta))}
                                                    helperText={errorText(field.state.meta)}
                                                    required
                                                />
                                            )}
                                        </form.Field>
                                    )}

                                    <Box sx={pairSx}>
                                        <form.Field name="night_start_hour" validators={{ onChange: ({ value }) => isHour(value) }}>
                                            {(field) => (
                                                <NumberInput
                                                    integer
                                                    label="Yö alkaa"
                                                    unit="h"
                                                    value={field.state.value}
                                                    onChange={(value) => field.handleChange(value as never)}
                                                    error={Boolean(errorText(field.state.meta))}
                                                    helperText={errorText(field.state.meta)}
                                                />
                                            )}
                                        </form.Field>
                                        <form.Field name="night_end_hour" validators={{ onChange: ({ value }) => isHour(value) }}>
                                            {(field) => (
                                                <NumberInput
                                                    integer
                                                    label="Yö päättyy"
                                                    unit="h"
                                                    value={field.state.value}
                                                    onChange={(value) => field.handleChange(value as never)}
                                                    error={Boolean(errorText(field.state.meta))}
                                                    helperText={errorText(field.state.meta)}
                                                />
                                            )}
                                        </form.Field>
                                    </Box>

                                    <form.Field name="tax_percentage" validators={{ onChange: ({ value }) => isMissing(value), onSubmit: ({ value }) => isMissing(value) }}>
                                        {(field) => (
                                            <NumberInput
                                                label="ALV"
                                                unit="%"
                                                value={field.state.value}
                                                onChange={(value) => field.handleChange(value as never)}
                                                onBlur={field.handleBlur}
                                                error={Boolean(errorText(field.state.meta))}
                                                helperText={errorText(field.state.meta)}
                                                required
                                            />
                                        )}
                                    </form.Field>

                                    <form.Field name="negative_no_tax">
                                        {(field) => (
                                            <FormControlLabel
                                                control={
                                                    <Switch
                                                        checked={Boolean(field.state.value)}
                                                        onChange={(e) => field.handleChange(e.target.checked)}
                                                    />
                                                }
                                                label="Negatiivinen spot-hinta ilman ALV:tä"
                                            />
                                        )}
                                    </form.Field>
                                </Stack>
                            </Paper>
                        )}
                    </form.Subscribe>

                    <Paper variant="outlined" sx={sectionSx}>
                        {sectionTitle('Siirto', 'Verkkoyhtiön hinnat')}
                        <Stack spacing={2}>
                            <form.Field name="basic_fee_transfer" validators={{ onChange: ({ value }) => isMissing(value), onSubmit: ({ value }) => isMissing(value) }}>
                                {(field) => (
                                    <NumberInput
                                        label="Perusmaksu"
                                        unit="€/kk"
                                        value={field.state.value}
                                        onChange={(value) => field.handleChange(value as never)}
                                        onBlur={field.handleBlur}
                                        error={Boolean(errorText(field.state.meta))}
                                        helperText={errorText(field.state.meta)}
                                        required
                                    />
                                )}
                            </form.Field>

                            <Box sx={pairSx}>
                                <form.Field name="day_fee_transfer" validators={{ onChange: ({ value }) => isMissing(value), onSubmit: ({ value }) => isMissing(value) }}>
                                    {(field) => (
                                        <NumberInput
                                            label="Päivä"
                                            unit="snt/kWh"
                                            value={field.state.value}
                                            onChange={(value) => field.handleChange(value as never)}
                                            onBlur={field.handleBlur}
                                            error={Boolean(errorText(field.state.meta))}
                                            helperText={errorText(field.state.meta)}
                                            required
                                        />
                                    )}
                                </form.Field>
                                <form.Field name="night_fee_transfer" validators={{ onChange: ({ value }) => isMissing(value), onSubmit: ({ value }) => isMissing(value) }}>
                                    {(field) => (
                                        <NumberInput
                                            label="Yö"
                                            unit="snt/kWh"
                                            value={field.state.value}
                                            onChange={(value) => field.handleChange(value as never)}
                                            onBlur={field.handleBlur}
                                            error={Boolean(errorText(field.state.meta))}
                                            helperText={errorText(field.state.meta)}
                                            required
                                        />
                                    )}
                                </form.Field>
                            </Box>

                            <Box sx={pairSx}>
                                <form.Field name="night_start_hour_transfer" validators={{ onChange: ({ value }) => isHour(value) }}>
                                    {(field) => (
                                        <NumberInput
                                            integer
                                            label="Yö alkaa"
                                            unit="h"
                                            value={field.state.value}
                                            onChange={(value) => field.handleChange(value as never)}
                                            error={Boolean(errorText(field.state.meta))}
                                            helperText={errorText(field.state.meta)}
                                        />
                                    )}
                                </form.Field>
                                <form.Field name="night_end_hour_transfer" validators={{ onChange: ({ value }) => isHour(value) }}>
                                    {(field) => (
                                        <NumberInput
                                            integer
                                            label="Yö päättyy"
                                            unit="h"
                                            value={field.state.value}
                                            onChange={(value) => field.handleChange(value as never)}
                                            error={Boolean(errorText(field.state.meta))}
                                            helperText={errorText(field.state.meta)}
                                        />
                                    )}
                                </form.Field>
                            </Box>

                            <form.Field name="tax_fee_transfer" validators={{ onChange: ({ value }) => isMissing(value), onSubmit: ({ value }) => isMissing(value) }}>
                                {(field) => (
                                    <NumberInput
                                        label="Sähkövero (siirron veromaksu)"
                                        unit="snt/kWh"
                                        value={field.state.value}
                                        onChange={(value) => field.handleChange(value as never)}
                                        onBlur={field.handleBlur}
                                        error={Boolean(errorText(field.state.meta))}
                                        helperText={errorText(field.state.meta) ?? 'Sis. ALV, kuten laskulla'}
                                        required
                                    />
                                )}
                            </form.Field>

                            <form.Field name="negative_no_tax_transfer">
                                {(field) => (
                                    <FormControlLabel
                                        control={
                                            <Switch
                                                checked={Boolean(field.state.value)}
                                                onChange={(e) => field.handleChange(e.target.checked)}
                                            />
                                        }
                                        label="Siirto: negatiivinen ilman ALV:tä"
                                    />
                                )}
                            </form.Field>
                        </Stack>
                    </Paper>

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
                        <Button type="button" color="inherit" onClick={() => router.back()} sx={{ flex: 1 }}>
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
