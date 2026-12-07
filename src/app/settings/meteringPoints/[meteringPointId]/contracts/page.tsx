'use client';

import { Alert, Box, Button, Chip, CircularProgress, Divider, IconButton, Paper, Tooltip, Typography } from '@mui/material';
import { useParams, useRouter } from "next/navigation";
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { type contracts as ContractType } from "@energyapp/generated/client";
import useGetMeteringPoint from '@energyapp/app/_hooks/queries/contract/useGetMeteringPoint';
import useGetContracts from '@energyapp/app/_hooks/queries/contract/useGetContracts';
import ContractDelete from '@energyapp/app/_components/Dialogs/ContractDelete';
import { useState, type ReactNode } from 'react';
import dayjs from 'dayjs';
import { formatAddress, formatEan } from '@energyapp/app/_components/Contracts/metering-point-display';
import useDeleteContract from '@energyapp/app/_hooks/mutations/contract/useDeleteContract';
import {
    formatContractRange,
    formatHours,
    formatNumber,
    getContractTypeLabel,
    isContractActive,
    usesFixedEnergyFees,
    usesMargin,
} from '@energyapp/app/_components/Contracts/contract-display';

const Row = ({ label, value, unit }: { label: string; value: ReactNode; unit?: string }) => (
    <>
        <Typography variant="body2" color="text.secondary">{label}</Typography>
        <Typography variant="body2" sx={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
            {value}
            {unit && value !== '–' && (
                <Typography component="span" variant="caption" color="text.secondary"> {unit}</Typography>
            )}
        </Typography>
    </>
);

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
    <Box>
        <Typography variant="overline" color="text.secondary" display="block" sx={{ lineHeight: 2 }}>
            {title}
        </Typography>
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr auto', columnGap: 2, rowGap: 0.5 }}>
            {children}
        </Box>
    </Box>
);

function ContractCard({
    contract,
    onEdit,
    onCopy,
    onDelete,
}: {
    contract: ContractType;
    onEdit: () => void;
    onCopy: () => void;
    onDelete: () => void;
}) {
    const active = isContractActive(contract.start_date, contract.end_date);
    const fixedFees = usesFixedEnergyFees(contract.contract_type);
    const sameTransferNight =
        contract.night_start_hour_transfer === contract.night_start_hour &&
        contract.night_end_hour_transfer === contract.night_end_hour;

    return (
        <Paper
            variant="outlined"
            sx={{
                borderRadius: 1,
                overflow: 'hidden',
                borderColor: active ? 'primary.main' : 'divider',
            }}
        >
            <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 1, px: 2, pt: 1.5, pb: 1 }}>
                <Box sx={{ minWidth: 0, mr: 'auto' }}>
                    <Typography variant="subtitle1" sx={{ fontWeight: 700, lineHeight: 1.3 }}>
                        {getContractTypeLabel(contract.contract_type)}
                    </Typography>
                    <Typography variant="body2" color="text.secondary">
                        {formatContractRange(contract.start_date, contract.end_date)}
                    </Typography>
                </Box>
                {active && (
                    <Chip label="Voimassa" color="primary" size="small" sx={{ borderRadius: 1, fontWeight: 600 }} />
                )}
            </Box>

            <Box
                sx={{
                    display: 'grid',
                    gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
                    gap: { xs: 1, sm: 3 },
                    px: 2,
                    pb: 1.5,
                }}
            >
                <Section title="Energia">
                    <Row label="Perusmaksu" value={formatNumber(contract.basic_fee)} unit="€/kk" />
                    {fixedFees && (
                        <>
                            <Row label="Päivä" value={formatNumber(contract.day_fee)} unit="snt/kWh" />
                            <Row label="Yö" value={formatNumber(contract.night_fee)} unit="snt/kWh" />
                            <Row label="Yöaika" value={formatHours(contract.night_start_hour, contract.night_end_hour)} />
                        </>
                    )}
                    {usesMargin(contract.contract_type) && (
                        <Row label="Marginaali" value={formatNumber(contract.margin)} unit="snt/kWh" />
                    )}
                    <Row label="ALV" value={formatNumber(contract.tax_percentage)} unit="%" />
                    {contract.negative_no_tax && (
                        <Row label="Negatiivinen hinta" value="ilman ALV:tä" />
                    )}
                </Section>
                <Section title="Siirto">
                    <Row label="Perusmaksu" value={formatNumber(contract.basic_fee_transfer)} unit="€/kk" />
                    <Row label="Päivä" value={formatNumber(contract.day_fee_transfer)} unit="snt/kWh" />
                    <Row label="Yö" value={formatNumber(contract.night_fee_transfer)} unit="snt/kWh" />
                    {(!fixedFees || !sameTransferNight) && (
                        <Row
                            label="Yöaika"
                            value={formatHours(contract.night_start_hour_transfer, contract.night_end_hour_transfer)}
                        />
                    )}
                    <Row label="Sähkövero" value={formatNumber(contract.tax_fee_transfer, 6)} unit="snt/kWh" />
                    {contract.negative_no_tax_transfer && (
                        <Row label="Negatiivinen hinta" value="ilman ALV:tä" />
                    )}
                </Section>
            </Box>

            <Divider />
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, px: 1, py: 0.5 }}>
                <Button size="small" startIcon={<EditIcon />} onClick={onEdit}>
                    Muokkaa
                </Button>
                <Button size="small" color="inherit" startIcon={<ContentCopyIcon />} onClick={onCopy}>
                    Kopioi uudeksi
                </Button>
                <Tooltip title="Poista">
                    <IconButton size="small" color="error" onClick={onDelete} aria-label="Poista sopimus" sx={{ ml: 'auto' }}>
                        <DeleteOutlineIcon />
                    </IconButton>
                </Tooltip>
            </Box>
        </Paper>
    );
}

export default function ContractsPage() {
    const router = useRouter();
    const params = useParams();
    const meteringPointId = Array.isArray(params.meteringPointId) ? params.meteringPointId[0] : params.meteringPointId;
    const [contractToDelete, setContractToDelete] = useState<ContractType | null>(null);

    const { data: meteringPointData, isLoading: isLoadingMeteringPoint, isError: isErrorMeteringPoint } = useGetMeteringPoint({ meteringPointId });
    const { data: contractsData, isLoading: isLoadingContracts, isError: isErrorContracts } = useGetContracts({ meteringPointId });
    const deleteContractMutation = useDeleteContract({
        onSuccess: () => setContractToDelete(null),
    });

    const basePath = `/settings/meteringPoints/${meteringPointId}/contracts`;
    const address = meteringPointData ? formatAddress(meteringPointData) : '';
    const contractList = contractsData ?? [];
    const deleteIndex = contractToDelete
        ? contractList.findIndex((contract) => contract.id === contractToDelete.id)
        : -1;
    // Contracts are sorted newest first, so the previous contract is the next item.
    const previousOfDeleted = deleteIndex >= 0 ? contractList[deleteIndex + 1] : undefined;

    return (
        <Box sx={{ width: '100%', maxWidth: 900, mx: 'auto' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
                <IconButton aria-label="Takaisin käyttöpaikkoihin" onClick={() => router.push('/settings/meteringPoints')} sx={{ ml: -1 }}>
                    <ArrowBackIcon />
                </IconButton>
                <Box sx={{ minWidth: 0, mr: 'auto' }}>
                    <Typography variant="h6" component="h1" sx={{ lineHeight: 1.2 }}>
                        Sopimukset
                    </Typography>
                    <Typography variant="caption" color="text.secondary" display="block" noWrap>
                        {address || `EAN ${formatEan(meteringPointId ?? '')}`}
                    </Typography>
                </Box>
                <Button
                    variant="contained"
                    startIcon={<AddIcon />}
                    onClick={() => router.push(`${basePath}/create`)}
                    sx={{ flexShrink: 0 }}
                >
                    Lisää
                </Button>
            </Box>

            {isLoadingMeteringPoint || isLoadingContracts ? (
                <Box sx={{ display: 'grid', placeItems: 'center', py: 6 }}>
                    <CircularProgress aria-label="Ladataan sopimuksia" />
                </Box>
            ) : isErrorMeteringPoint || isErrorContracts ? (
                <Alert severity="error">Virhe ladattaessa sopimuksia.</Alert>
            ) : contractList.length === 0 ? (
                <Paper variant="outlined" sx={{ borderRadius: 1, p: 3, textAlign: 'center' }}>
                    <Typography sx={{ mb: 2 }}>Käyttöpaikalla ei ole vielä sopimuksia.</Typography>
                    <Button variant="outlined" startIcon={<AddIcon />} onClick={() => router.push(`${basePath}/create`)}>
                        Lisää ensimmäinen sopimus
                    </Button>
                </Paper>
            ) : (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                    {contractList.map((contract) => (
                        <ContractCard
                            key={contract.id}
                            contract={contract}
                            onEdit={() => router.push(`${basePath}/${contract.id}/edit`)}
                            onCopy={() => router.push(`${basePath}/create?templateId=${contract.id}`)}
                            onDelete={() => setContractToDelete(contract)}
                        />
                    ))}
                </Box>
            )}

            <ContractDelete
                open={contractToDelete !== null}
                contractLabel={contractToDelete
                    ? `${getContractTypeLabel(contractToDelete.contract_type)}, ${formatContractRange(contractToDelete.start_date, contractToDelete.end_date)}`
                    : ''}
                previousContractLabel={previousOfDeleted
                    ? `${getContractTypeLabel(previousOfDeleted.contract_type)} (alkanut ${dayjs(previousOfDeleted.start_date).format('D.M.YYYY')})`
                    : undefined}
                isDeleting={deleteContractMutation.isPending}
                onClose={() => setContractToDelete(null)}
                onConfirm={() => {
                    if (contractToDelete) deleteContractMutation.mutate({ id: contractToDelete.id });
                }}
            />
        </Box>
    );
}
