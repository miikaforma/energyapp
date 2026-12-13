'use client';

import { useState } from 'react';
import { Box, Button, IconButton, MenuItem, Paper, TextField, Typography } from '@mui/material';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { useAddMember, useRemoveMember, useSetMemberRole } from '@energyapp/app/_hooks/mutations/household/useHouseholdMutations';
import { ROLES, roleDescriptions, roleLabels, userLabel } from './household-display';

type Role = (typeof ROLES)[number];
type Member = { userId: string; role: Role; user: { name: string | null; email: string | null } };

// Mirrors src/server/householdRules.ts so the UI only offers allowed changes;
// the server enforces the same rules.
const assignableRoles = (actor: Role | null, from: Role | null): Role[] => {
    if (actor === 'OWNER') return [...ROLES];
    if (actor === 'ADMIN' && (from === null || from === 'MEMBER' || from === 'VIEWER')) return ['MEMBER', 'VIEWER'];
    return [];
};

export default function MembersSection({
    householdId,
    role,
    members,
    currentUserId,
}: {
    householdId: number;
    role: Role | null;
    members: Member[];
    currentUserId: string;
}) {
    const addMember = useAddMember();
    const setMemberRole = useSetMemberRole();
    const removeMember = useRemoveMember();
    const [email, setEmail] = useState('');
    const [newRole, setNewRole] = useState<Role>('MEMBER');
    const addRoles = assignableRoles(role, null);

    const add = async () => {
        const ok = await addMember.mutateAsync({ id: householdId, email, role: newRole }).catch(() => null);
        if (ok) setEmail('');
    };

    return (
        <Paper variant="outlined" sx={{ p: { xs: 1.5, sm: 2 }, borderRadius: 1 }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>Jäsenet</Typography>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
                Jäsenet näkevät kotitalouden tietolähteet roolinsa mukaan, paitsi rajatut.
            </Typography>

            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                {members.map((member) => {
                    const self = member.userId === currentUserId;
                    const roles = assignableRoles(role, member.role);
                    const canRemove = self || role === 'OWNER' || (role === 'ADMIN' && (member.role === 'MEMBER' || member.role === 'VIEWER'));
                    return (
                        <Box key={member.userId} sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                            <Typography sx={{ flex: '1 1 180px', minWidth: 0, overflowWrap: 'anywhere' }}>
                                {userLabel(member.user)}{self && ' (sinä)'}
                            </Typography>
                            {roles.length > 0 ? (
                                <TextField
                                    select
                                    size="small"
                                    value={member.role}
                                    onChange={(e) => setMemberRole.mutate({ id: householdId, userId: member.userId, role: e.target.value as Role })}
                                    sx={{ width: 150 }}
                                    aria-label={`Rooli: ${userLabel(member.user)}`}
                                >
                                    {/* The current role stays selectable even if it can't be given. */}
                                    {ROLES.filter((r) => roles.includes(r) || r === member.role).map((r) => (
                                        <MenuItem key={r} value={r} disabled={!roles.includes(r)}>{roleLabels[r]}</MenuItem>
                                    ))}
                                </TextField>
                            ) : (
                                <Typography variant="body2" color="text.secondary" sx={{ width: 150 }}>{roleLabels[member.role]}</Typography>
                            )}
                            <IconButton
                                aria-label={self ? 'Poistu kotitaloudesta' : `Poista ${userLabel(member.user)}`}
                                disabled={!canRemove}
                                onClick={() => {
                                    const question = self ? 'Poistutaanko kotitaloudesta?' : `Poistetaanko ${userLabel(member.user)} kotitaloudesta?`;
                                    if (window.confirm(question)) removeMember.mutate({ id: householdId, userId: member.userId });
                                }}
                            >
                                <DeleteOutlineIcon />
                            </IconButton>
                        </Box>
                    );
                })}
            </Box>

            {addRoles.length > 0 && (
                <Box
                    component="form"
                    onSubmit={(e) => { e.preventDefault(); void add(); }}
                    sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', mt: 2 }}
                >
                    <TextField
                        label="Lisää jäsen sähköpostilla"
                        type="email"
                        size="small"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        sx={{ flex: '1 1 220px' }}
                    />
                    <TextField
                        select
                        size="small"
                        label="Rooli"
                        value={newRole}
                        onChange={(e) => setNewRole(e.target.value as Role)}
                        helperText={roleDescriptions[newRole]}
                        sx={{ width: 150 }}
                    >
                        {addRoles.map((r) => <MenuItem key={r} value={r}>{roleLabels[r]}</MenuItem>)}
                    </TextField>
                    <Button type="submit" variant="outlined" disabled={!email.trim() || addMember.isLoading} sx={{ alignSelf: 'flex-start' }}>
                        Lisää
                    </Button>
                </Box>
            )}
        </Paper>
    );
}
