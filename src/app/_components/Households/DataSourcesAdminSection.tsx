'use client';

import { Box, Chip, Paper, Typography } from '@mui/material';
import dayjs from 'dayjs';
import { api } from '@energyapp/trpc/react';

// Ylläpito: each watched data source with its newest data and state (#60).

const sectionSx = { p: { xs: 1.5, sm: 2 }, borderRadius: 1 } as const;

const ago = (date: Date) => {
    const minutes = Math.max(0, dayjs().diff(date, 'minute'));
    if (minutes < 60) return `${minutes} min sitten`;
    if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h ${minutes % 60} min sitten`;
    return `${Math.floor(minutes / (24 * 60))} vrk sitten`;
};

type Rule = { kind: 'age'; minutes: number; daytimeOnly?: boolean; months?: [number, number]; whileProducingMinutes?: number } | { kind: 'prices' };

const ruleText = (rule: Rule) => {
    if (rule.kind === 'prices') return 'tämän päivän hinnat, klo 15 alkaen myös huomisen';
    const limit = rule.minutes < 60 ? `${rule.minutes} min` : `${rule.minutes / 60} h`;
    const when = [rule.daytimeOnly ? 'klo 10–14' : null, rule.months ? `${rule.months[0]}.–${rule.months[1]}. kuussa` : null].filter(Boolean).join(', ');
    const producing = rule.whileProducingMinutes ? `; ympäri vuoden, jos data loppuu kesken tuotannon (${rule.whileProducingMinutes} min)` : '';
    return `uutta dataa ${limit} välein${when ? `, vain ${when}` : ''}${producing}`;
};

export default function DataSourcesAdminSection() {
    const { data: sources } = api.admin.dataSources.useQuery(undefined, { refetchInterval: 60_000 });
    return (
        <Paper variant="outlined" sx={sectionSx}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>Datalähteet</Typography>
            <Typography variant="caption" color="text.secondary" display="block">
                Tarkistetaan 5 minuutin välein. Ilmoituksen katkosta saa kohdasta Asetukset → Ilmoitukset → Ylläpito.
            </Typography>
            {(sources ?? []).map((source) => {
                const inUse = source.lastDataAt !== null && dayjs().diff(source.lastDataAt, 'day') <= 30;
                const state = source.staleSince
                    ? { label: `Katko ${ago(source.staleSince).replace(' sitten', '')}`, color: 'error' as const }
                    : source.checkedAt === null
                        ? { label: 'Ei tarkistettu', color: 'default' as const }
                        : inUse || source.rule.kind === 'prices'
                            ? { label: 'OK', color: 'success' as const }
                            : { label: 'Ei käytössä', color: 'default' as const };
                return (
                    <Box key={source.key} sx={{ py: 1, borderBottom: '1px solid', borderColor: 'divider', display: 'flex', gap: 1, alignItems: 'center' }}>
                        <Box sx={{ flex: 1, minWidth: 0 }}>
                            <Typography sx={{ fontWeight: 700 }}>
                                {source.label} <Typography component="span" variant="caption" color="text.secondary">· {source.logger}</Typography>
                            </Typography>
                            <Typography variant="caption" color="text.secondary" display="block">
                                {source.lastDataAt
                                    ? `Uusin ${source.rule.kind === 'prices' ? 'hinta' : 'data'} ${dayjs(source.lastDataAt).format('D.M.YYYY HH:mm')}${source.rule.kind === 'prices' ? '' : ` (${ago(source.lastDataAt)})`}`
                                    : 'Ei dataa'}
                                {` · ${ruleText(source.rule as Rule)}`}
                            </Typography>
                        </Box>
                        <Chip size="small" label={state.label} color={state.color} variant={state.color === 'default' ? 'outlined' : 'filled'} />
                    </Box>
                );
            })}
        </Paper>
    );
}
