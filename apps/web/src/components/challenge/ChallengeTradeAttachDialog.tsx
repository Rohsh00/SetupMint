import React, { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import Box from '@mui/material/Box';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import FormControl from '@mui/material/FormControl';
import InputLabel from '@mui/material/InputLabel';
import Select from '@mui/material/Select';
import MenuItem from '@mui/material/MenuItem';
import Typography from '@mui/material/Typography';
import Chip from '@mui/material/Chip';
import CircularProgress from '@mui/material/CircularProgress';
import { alpha, useTheme } from '@mui/material/styles';

import PushPinRoundedIcon from '@mui/icons-material/PushPinRounded';
import BlockRoundedIcon from '@mui/icons-material/BlockRounded';
import RestoreRoundedIcon from '@mui/icons-material/RestoreRounded';

import { api } from '../../lib/api.js';
import { toast } from '../../context/ToastContext.js';

function formatMoney(amount: number, currency: string): string {
  const code = (currency || 'USD').toUpperCase();
  try {
    return new Intl.NumberFormat(code === 'INR' ? 'en-IN' : 'en-US', {
      style: 'currency',
      currency: code,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    return `${code} ${amount.toFixed(2)}`;
  }
}

interface Props {
  open: boolean;
  challengeId: string;
  accounts: any[];
  onClose: () => void;
  onUpdated: () => void;
}

export function ChallengeTradeAttachDialog({
  open,
  challengeId,
  accounts,
  onClose,
  onUpdated,
}: Props) {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';

  const [filterAccountId, setFilterAccountId] = useState<string>('ALL');
  const [search, setSearch] = useState('');

  const tradesQuery = useQuery({
    queryKey: ['discipline-challenges', 'available-trades', challengeId, filterAccountId, search],
    queryFn: () =>
      api.disciplineChallenges.availableTrades(challengeId, {
        accountId: filterAccountId === 'ALL' ? undefined : filterAccountId,
        search: search.trim() || undefined,
        limit: 80,
      }),
    enabled: open && Boolean(challengeId),
  });

  const linkMutation = useMutation({
    mutationFn: (payload: {
      addTradeIds?: string[];
      removeTradeIds?: string[];
      excludeTradeIds?: string[];
      unexcludeTradeIds?: string[];
    }) => api.disciplineChallenges.updateLinkedTrades(challengeId, payload),
    onSuccess: () => {
      tradesQuery.refetch();
      onUpdated();
      toast.success('Challenge trade list updated.');
    },
    onError: (err: any) => toast.error(err?.message || 'Could not update linked trades'),
  });

  const rows = tradesQuery.data ?? [];

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontWeight: 800 }}>
        Attach or Exclude Existing Trades Across Accounts
      </DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: '12px !important' }}>
        <Typography variant="caption" color="text.secondary">
          Pin already-taken trades from Elefin, FYERS, The5ers, or any account into this challenge — or exclude specific trades from scoring.
        </Typography>

        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
          <FormControl size="small" sx={{ minWidth: 210 }}>
            <InputLabel>Filter Account</InputLabel>
            <Select
              label="Filter Account"
              value={filterAccountId}
              onChange={(e) => setFilterAccountId(e.target.value)}
            >
              <MenuItem value="ALL">All Accounts</MenuItem>
              {accounts.map((acc: any) => {
                const id = acc.id || acc._id;
                return (
                  <MenuItem key={id} value={id}>
                    {acc.name} ({(acc.baseCurrency || 'USD').toUpperCase()})
                  </MenuItem>
                );
              })}
            </Select>
          </FormControl>

          <TextField
            size="small"
            label="Search Symbol"
            placeholder="e.g. XAUUSD, NIFTY..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            sx={{ flex: 1, minWidth: 180 }}
          />
        </Box>

        {tradesQuery.isLoading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 5 }}>
            <CircularProgress size={28} />
          </Box>
        ) : rows.length === 0 ? (
          <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center', py: 4 }}>
            No matching trades found.
          </Typography>
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, maxHeight: 420, overflowY: 'auto', pr: 0.5 }}>
            {rows.map((tr) => {
              const dt = new Date(tr.entryTime);
              const dateLabel = isNaN(dt.getTime())
                ? ''
                : dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
              return (
                <Box
                  key={tr.id}
                  sx={{
                    p: 1.25,
                    borderRadius: 2,
                    border: '1px solid',
                    borderColor: tr.isPinned
                      ? alpha('#10B981', 0.5)
                      : tr.isExcluded
                      ? alpha('#EF4444', 0.4)
                      : 'divider',
                    bgcolor: tr.isPinned
                      ? alpha('#10B981', isDark ? 0.08 : 0.04)
                      : tr.isExcluded
                      ? alpha('#EF4444', isDark ? 0.06 : 0.03)
                      : 'transparent',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 1.5,
                    flexWrap: 'wrap',
                  }}
                >
                  <Box>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
                      <Typography variant="body2" sx={{ fontWeight: 800 }}>
                        {tr.symbol}
                      </Typography>
                      <Chip
                        size="small"
                        label={tr.direction}
                        color={tr.direction === 'LONG' ? 'success' : 'error'}
                        variant="outlined"
                        sx={{ height: 19, fontSize: '0.65rem', fontWeight: 700 }}
                      />
                      <Chip
                        size="small"
                        label={tr.accountName}
                        variant="outlined"
                        sx={{ height: 19, fontSize: '0.66rem', fontWeight: 600 }}
                      />
                      <Typography
                        variant="caption"
                        sx={{
                          fontWeight: 800,
                          fontFamily: 'monospace',
                          color: tr.netPnL > 0 ? '#10B981' : tr.netPnL < 0 ? '#EF4444' : 'text.secondary',
                        }}
                      >
                        {formatMoney(tr.netPnL, tr.currency)}
                      </Typography>
                    </Box>
                    <Typography variant="caption" color="text.secondary">
                      {dateLabel} · {tr.status}
                    </Typography>
                  </Box>

                  <Box sx={{ display: 'flex', gap: 0.75 }}>
                    {tr.isPinned ? (
                      <Button
                        size="small"
                        variant="contained"
                        color="success"
                        startIcon={<PushPinRoundedIcon fontSize="small" />}
                        disabled={linkMutation.isPending}
                        onClick={() => linkMutation.mutate({ removeTradeIds: [tr.id] })}
                        sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.72rem' }}
                      >
                        Pinned
                      </Button>
                    ) : (
                      <Button
                        size="small"
                        variant="outlined"
                        color="success"
                        startIcon={<PushPinRoundedIcon fontSize="small" />}
                        disabled={linkMutation.isPending}
                        onClick={() => linkMutation.mutate({ addTradeIds: [tr.id] })}
                        sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.72rem' }}
                      >
                        Attach
                      </Button>
                    )}

                    {tr.isExcluded ? (
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<RestoreRoundedIcon fontSize="small" />}
                        disabled={linkMutation.isPending}
                        onClick={() => linkMutation.mutate({ unexcludeTradeIds: [tr.id] })}
                        sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.72rem' }}
                      >
                        Restore
                      </Button>
                    ) : (
                      <Button
                        size="small"
                        variant="outlined"
                        color="error"
                        startIcon={<BlockRoundedIcon fontSize="small" />}
                        disabled={linkMutation.isPending}
                        onClick={() => linkMutation.mutate({ excludeTradeIds: [tr.id] })}
                        sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.72rem' }}
                      >
                        Exclude
                      </Button>
                    )}
                  </Box>
                </Box>
              );
            })}
          </Box>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none', fontWeight: 700 }}>
          Done
        </Button>
      </DialogActions>
    </Dialog>
  );
}
