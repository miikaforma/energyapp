'use client';

import useGetMeteringPoints from '@energyapp/app/_hooks/queries/contract/useGetMeteringPoints';
import { Alert, Box, Button, ButtonBase, Chip, CircularProgress, Divider, Paper, Typography } from '@mui/material';
import { useRouter } from "next/navigation";
import AddIcon from '@mui/icons-material/Add';
import EditIcon from '@mui/icons-material/Edit';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import dayjs from 'dayjs';
import { getContractTypeLabel } from '@energyapp/app/_components/Contracts/contract-display';
import { accountingPointTypeLabels, formatAddress, formatEan } from '@energyapp/app/_components/Contracts/metering-point-display';

export default function MeteringPointsPage() {
    const router = useRouter();
    const { data, isLoading, isError } = useGetMeteringPoints();
    const meteringPoints = data ?? [];

    return (
        <Box sx={{ width: '100%', maxWidth: 900, mx: 'auto' }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
                <Box sx={{ minWidth: 0, mr: 'auto' }}>
                    <Typography variant="h6" component="h1" sx={{ lineHeight: 1.2 }}>
                        Mittapaikat
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                        Käyttöpaikat ja niiden sähkösopimukset
                    </Typography>
                </Box>
                <Button
                    variant="contained"
                    startIcon={<AddIcon />}
                    onClick={() => router.push('/settings/meteringPoints/create')}
                    sx={{ flexShrink: 0 }}
                >
                    Lisää
                </Button>
            </Box>

            {isLoading ? (
                <Box sx={{ display: 'grid', placeItems: 'center', py: 6 }}>
                    <CircularProgress aria-label="Ladataan mittapaikkoja" />
                </Box>
            ) : isError ? (
                <Alert severity="error">Virhe ladattaessa mittapaikkoja.</Alert>
            ) : meteringPoints.length === 0 ? (
                <Paper variant="outlined" sx={{ borderRadius: 1, p: 3, textAlign: 'center' }}>
                    <Typography sx={{ mb: 2 }}>Mittapaikkoja ei ole vielä lisätty.</Typography>
                    <Button variant="outlined" startIcon={<AddIcon />} onClick={() => router.push('/settings/meteringPoints/create')}>
                        Lisää mittapaikka
                    </Button>
                </Paper>
            ) : (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
                    {meteringPoints.map((mp) => {
                        const address = formatAddress(mp);
                        const contractsPath = `/settings/meteringPoints/${mp.metering_point_ean}/contracts`;
                        return (
                            <Paper key={mp.metering_point_ean} variant="outlined" sx={{ borderRadius: 1, overflow: 'hidden' }}>
                                <ButtonBase
                                    onClick={() => router.push(contractsPath)}
                                    aria-label={`Sopimukset: ${address || mp.metering_point_ean}`}
                                    sx={{
                                        width: '100%',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: 1,
                                        textAlign: 'left',
                                        px: 2,
                                        py: 1.5,
                                    }}
                                >
                                    <Box sx={{ minWidth: 0, mr: 'auto' }}>
                                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                                            <Typography variant="subtitle1" sx={{ fontWeight: 700, lineHeight: 1.3 }}>
                                                {address || 'Ei osoitetta'}
                                            </Typography>
                                            <Chip
                                                size="small"
                                                label={accountingPointTypeLabels[mp.type] ?? mp.type}
                                                color={mp.type === 'AG02' ? 'warning' : 'default'}
                                                variant="outlined"
                                                sx={{ borderRadius: 1 }}
                                            />
                                        </Box>
                                        <Typography
                                            variant="caption"
                                            color="text.secondary"
                                            display="block"
                                            sx={{ fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}
                                        >
                                            EAN {formatEan(mp.metering_point_ean)}
                                        </Typography>
                                        <Typography variant="body2" sx={{ mt: 0.75 }}>
                                            {mp.activeContract ? (
                                                <>
                                                    <Box component="span" sx={{ color: 'primary.main', fontWeight: 600 }}>
                                                        {getContractTypeLabel(mp.activeContract.contract_type)}
                                                    </Box>
                                                    <Box component="span" sx={{ color: 'text.secondary' }}>
                                                        {` · ${dayjs(mp.activeContract.start_date).format('D.M.YYYY')} alkaen`}
                                                    </Box>
                                                </>
                                            ) : (
                                                <Box component="span" sx={{ color: 'warning.main' }}>
                                                    Ei voimassa olevaa sopimusta
                                                </Box>
                                            )}
                                        </Typography>
                                        <Typography variant="caption" color="text.secondary">
                                            {mp.contractCount === 1 ? '1 sopimus' : `${mp.contractCount} sopimusta`}
                                        </Typography>
                                        <Typography
                                            variant="caption"
                                            display="block"
                                            color={mp.datahubAccount ? 'text.secondary' : 'warning.main'}
                                        >
                                            {mp.datahubAccount
                                                ? `Datahub-tili: ${mp.datahubAccount.name}`
                                                : 'Ei Datahub-tiliä: ylläpitäjä liittää mittapaikan tiliin, ennen kuin kulutustietoja voi hakea'}
                                        </Typography>
                                    </Box>
                                    <ChevronRightIcon sx={{ color: 'text.secondary', flexShrink: 0 }} />
                                </ButtonBase>
                                <Divider />
                                <Box sx={{ display: 'flex', gap: 0.5, px: 1, py: 0.5 }}>
                                    <Button size="small" onClick={() => router.push(contractsPath)}>
                                        Sopimukset
                                    </Button>
                                    <Button
                                        size="small"
                                        color="inherit"
                                        startIcon={<EditIcon />}
                                        onClick={() => router.push(`/settings/meteringPoints/edit/${mp.metering_point_ean}`)}
                                    >
                                        Muokkaa
                                    </Button>
                                </Box>
                            </Paper>
                        );
                    })}
                </Box>
            )}
        </Box>
    );
}
