import { Dialog, DialogTitle, DialogContent, DialogActions, Button, Typography } from '@mui/material';

interface ContractDeleteProps {
  open: boolean;
  /** e.g. "Tuntihinnoittelu, 1.1.2026 – toistaiseksi" */
  contractLabel: string;
  /** The contract before the deleted one; it is extended to cover the gap. */
  previousContractLabel?: string;
  isDeleting?: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export default function ContractDelete({
  open,
  contractLabel,
  previousContractLabel,
  isDeleting = false,
  onClose,
  onConfirm,
}: ContractDeleteProps) {
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>Poistetaanko sopimus?</DialogTitle>
      <DialogContent>
        <Typography sx={{ fontWeight: 700, mb: 1 }}>{contractLabel}</Typography>
        {previousContractLabel && (
          <Typography variant="body2" color="text.secondary">
            Edellinen sopimus, {previousContractLabel}, jatketaan kattamaan
            poistetun sopimuksen ajan.
          </Typography>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} color="inherit">
          Peruuta
        </Button>
        <Button onClick={onConfirm} color="error" variant="contained" disabled={isDeleting}>
          {isDeleting ? 'Poistetaan...' : 'Poista'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
