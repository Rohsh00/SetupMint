import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import Box from '@mui/material/Box';
import Grid from '@mui/material/Grid';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import Checkbox from '@mui/material/Checkbox';
import FormControlLabel from '@mui/material/FormControlLabel';
import Switch from '@mui/material/Switch';
import Chip from '@mui/material/Chip';
import Divider from '@mui/material/Divider';
import { alpha, useTheme } from '@mui/material/styles';

import {
  DISCIPLINE_CHALLENGE_TEMPLATES,
  DisciplineAccountMode,
  DisciplineChallengeTemplateKey,
  IDisciplineChallenge,
} from '@tradevault/shared';
import { api } from '../../lib/api.js';

const TRADING_SESSIONS = [
  { value: 'NSE_REGULAR', label: 'NSE Regular' },
  { value: 'MCX_EVENING', label: 'MCX Evening' },
  { value: 'ASIA', label: 'Asia' },
  { value: 'LONDON', label: 'London' },
  { value: 'NEW_YORK', label: 'New York' },
  { value: 'OFF_HOURS', label: 'Off Hours' },
];

export interface ChallengeBuilderSubmitPayload {
  title: string;
  templateKey: DisciplineChallengeTemplateKey;
  targetTrades: number | null;
  accountMode: DisciplineAccountMode;
  accountIds: string[];
  excludeDemoAccounts: boolean;
  filters: {
    symbols: string[];
    strategyIds: string[];
    sessions: string[];
  };
  startedAt: string | null;
  startImmediately: boolean;
}

interface Props {
  open: boolean;
  mode: 'CREATE' | 'EDIT_SCOPE';
  existing?: IDisciplineChallenge | null;
  accounts: any[];
  defaultAccountId?: string;
  saving?: boolean;
  onClose: () => void;
  onSubmit: (payload: ChallengeBuilderSubmitPayload) => void;
}

function toDatetimeLocalValue(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function ChallengeBuilderDialog({
  open,
  mode,
  existing,
  accounts,
  defaultAccountId,
  saving,
  onClose,
  onSubmit,
}: Props) {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';

  const strategiesQuery = useQuery({
    queryKey: ['strategies', 'challenge-picker'],
    queryFn: () => api.strategies.list(),
    enabled: open,
  });
  const strategies: any[] = Array.isArray(strategiesQuery.data)
    ? strategiesQuery.data
    : (strategiesQuery.data as any)?.strategies || [];

  const [title, setTitle] = useState('20-Trade Challenge');
  const [templateKey, setTemplateKey] = useState<DisciplineChallengeTemplateKey>('CLASSIC_20_TRADE');
  const [openEnded, setOpenEnded] = useState(false);
  const [targetTrades, setTargetTrades] = useState(20);
  const [accountMode, setAccountMode] = useState<DisciplineAccountMode>('ALL');
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [excludeDemoAccounts, setExcludeDemoAccounts] = useState(true);
  const [symbolsText, setSymbolsText] = useState('');
  const [selectedStrategyIds, setSelectedStrategyIds] = useState<string[]>([]);
  const [selectedSessions, setSelectedSessions] = useState<string[]>([]);
  const [startedAtLocal, setStartedAtLocal] = useState('');
  const [startImmediately, setStartImmediately] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (mode === 'EDIT_SCOPE' && existing) {
      setTitle(existing.title);
      setOpenEnded(existing.targetTrades === null);
      setTargetTrades(existing.targetTrades ?? 20);
      setAccountMode(existing.accountMode || 'ALL');
      setSelectedAccountIds(existing.accountIds || []);
      setExcludeDemoAccounts(existing.excludeDemoAccounts !== false);
      setSymbolsText((existing.filters?.symbols || []).join(', '));
      setSelectedStrategyIds(existing.filters?.strategyIds || []);
      setSelectedSessions(existing.filters?.sessions || []);
      setStartedAtLocal(toDatetimeLocalValue(existing.startedAt));
      setStartImmediately(false);
    } else {
      setTitle('20-Trade Challenge');
      setTemplateKey('CLASSIC_20_TRADE');
      setOpenEnded(false);
      setTargetTrades(20);
      if (defaultAccountId && defaultAccountId !== 'ALL') {
        setAccountMode('SINGLE');
        setSelectedAccountIds([defaultAccountId]);
      } else {
        setAccountMode('ALL');
        setSelectedAccountIds([]);
      }
      setExcludeDemoAccounts(true);
      setSymbolsText('');
      setSelectedStrategyIds([]);
      setSelectedSessions([]);
      setStartedAtLocal('');
      setStartImmediately(false);
    }
  }, [open, mode, existing, defaultAccountId]);

  const activeAccounts = accounts.filter((a: any) => a.status !== 'ARCHIVED');

  const toggleAccountId = (id: string) => {
    if (accountMode === 'SINGLE') {
      setSelectedAccountIds([id]);
    } else {
      setSelectedAccountIds((prev) =>
        prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
      );
    }
  };

  const toggleStrategyId = (id: string) => {
    setSelectedStrategyIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleSession = (val: string) => {
    setSelectedSessions((prev) =>
      prev.includes(val) ? prev.filter((x) => x !== val) : [...prev, val]
    );
  };

  const handleSave = () => {
    const symbols = symbolsText
      .split(/[,\s]+/)
      .map((s) => s.trim().toUpperCase())
      .filter(Boolean);

    const parsedStart = startedAtLocal ? new Date(startedAtLocal).toISOString() : null;

    onSubmit({
      title: title.trim() || (openEnded ? 'Ongoing Discipline Tracker' : `${targetTrades}-Trade Challenge`),
      templateKey,
      targetTrades: openEnded ? null : Math.max(1, Math.min(500, Math.floor(targetTrades || 20))),
      accountMode,
      accountIds: accountMode === 'ALL' ? [] : selectedAccountIds,
      excludeDemoAccounts,
      filters: {
        symbols,
        strategyIds: selectedStrategyIds,
        sessions: selectedSessions,
      },
      startedAt: parsedStart,
      startImmediately,
    });
  };

  const needsAccountPick = accountMode !== 'ALL' && selectedAccountIds.length === 0;

  return (
    <Dialog open={open} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontWeight: 800 }}>
        {mode === 'EDIT_SCOPE'
          ? 'Customize Challenge Scope & Accounts'
          : 'Create Custom Discipline Challenge'}
      </DialogTitle>

      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2.5, pt: '12px !important' }}>
        {/* Name & Target Trades */}
        <Grid container spacing={2} sx={{ alignItems: 'center' }}>
          <Grid size={{ xs: 12, sm: 6 }}>
            <TextField
              fullWidth
              size="small"
              label="Challenge Name"
              placeholder="e.g. Elefin + FYERS 20-Trade Discipline"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </Grid>
          <Grid size={{ xs: 6, sm: 3 }}>
            <TextField
              fullWidth
              size="small"
              type="number"
              label="Target Trades"
              disabled={openEnded}
              value={targetTrades}
              onChange={(e) => setTargetTrades(Math.max(1, Number(e.target.value) || 20))}
              slotProps={{ htmlInput: { min: '1', max: '500' } }}
            />
          </Grid>
          <Grid size={{ xs: 6, sm: 3 }}>
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  checked={openEnded}
                  onChange={(e) => setOpenEnded(e.target.checked)}
                />
              }
              label={<Typography variant="caption" sx={{ fontWeight: 700 }}>Open-Ended (No Cap)</Typography>}
            />
          </Grid>
        </Grid>

        {/* Starter Template (Create mode only) */}
        {mode === 'CREATE' && (
          <Box>
            <Typography variant="caption" sx={{ fontWeight: 800, color: 'text.secondary', textTransform: 'uppercase', display: 'block', mb: 1 }}>
              Starting Rule Template (100% Editable After Creation)
            </Typography>
            <Grid container spacing={1.25}>
              {Object.values(DISCIPLINE_CHALLENGE_TEMPLATES).map((tpl) => {
                const selected = templateKey === tpl.key;
                return (
                  <Grid key={tpl.key} size={{ xs: 12, sm: 4 }}>
                    <Box
                      onClick={() => setTemplateKey(tpl.key)}
                      sx={{
                        p: 1.5,
                        borderRadius: 2,
                        cursor: 'pointer',
                        height: '100%',
                        border: '1.5px solid',
                        borderColor: selected ? '#10B981' : 'divider',
                        bgcolor: selected ? alpha('#10B981', isDark ? 0.1 : 0.06) : 'transparent',
                      }}
                    >
                      <Typography variant="body2" sx={{ fontWeight: 800 }}>
                        {tpl.label}
                      </Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                        {tpl.description}
                      </Typography>
                      <Chip
                        size="small"
                        label={`${tpl.rules.length} rules · ${tpl.prepChecklist.length} prep items`}
                        sx={{ mt: 1, height: 20, fontSize: '0.68rem', fontWeight: 700 }}
                      />
                    </Box>
                  </Grid>
                );
              })}
            </Grid>
          </Box>
        )}

        <Divider />

        {/* ACCOUNT SELECTION: ALL / SINGLE / MULTI-ACCOUNT PICKER */}
        <Box>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1, mb: 1.25 }}>
            <Typography variant="caption" sx={{ fontWeight: 800, color: 'text.secondary', textTransform: 'uppercase' }}>
              Account Scope (Single Account or Multi-Account Combination)
            </Typography>
            <ToggleButtonGroup
              exclusive
              size="small"
              value={accountMode}
              onChange={(_, val: DisciplineAccountMode | null) => {
                if (!val) return;
                setAccountMode(val);
                if (val === 'SINGLE' && selectedAccountIds.length > 1) {
                  setSelectedAccountIds([selectedAccountIds[0]]);
                }
              }}
            >
              <ToggleButton value="ALL" sx={{ textTransform: 'none', fontWeight: 700, px: 1.5 }}>
                All Accounts
              </ToggleButton>
              <ToggleButton value="SINGLE" sx={{ textTransform: 'none', fontWeight: 700, px: 1.5 }}>
                Single Account
              </ToggleButton>
              <ToggleButton value="MULTI" sx={{ textTransform: 'none', fontWeight: 700, px: 1.5 }}>
                Multi-Account Pick
              </ToggleButton>
            </ToggleButtonGroup>
          </Box>

          {accountMode === 'ALL' ? (
            <Box
              sx={{
                p: 1.5,
                borderRadius: 2,
                border: '1px solid',
                borderColor: 'divider',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                flexWrap: 'wrap',
                gap: 1,
              }}
            >
              <Typography variant="body2" color="text.secondary">
                Tracks trades taken across all your active accounts ({activeAccounts.length} accounts).
              </Typography>
              <FormControlLabel
                control={
                  <Switch
                    size="small"
                    checked={excludeDemoAccounts}
                    onChange={(e) => setExcludeDemoAccounts(e.target.checked)}
                  />
                }
                label={<Typography variant="caption" sx={{ fontWeight: 700 }}>Exclude Demo Accounts</Typography>}
              />
            </Box>
          ) : (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
              <Typography variant="caption" color="text.secondary">
                {accountMode === 'SINGLE'
                  ? 'Select one account (e.g., Elefin or FYERS):'
                  : 'Check any combination of accounts (e.g., Elefin + FYERS, or Elefin + The5ers):'}
              </Typography>
              <Grid container spacing={1}>
                {activeAccounts.map((acc: any) => {
                  const id = acc.id || acc._id;
                  const checked = selectedAccountIds.includes(id);
                  return (
                    <Grid key={id} size={{ xs: 12, sm: 6 }}>
                      <Box
                        onClick={() => toggleAccountId(id)}
                        sx={{
                          p: 1.25,
                          borderRadius: 2,
                          cursor: 'pointer',
                          border: '1.5px solid',
                          borderColor: checked ? '#10B981' : 'divider',
                          bgcolor: checked ? alpha('#10B981', isDark ? 0.1 : 0.05) : 'transparent',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 1,
                        }}
                      >
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                          <Checkbox size="small" color="success" checked={checked} sx={{ p: 0.25 }} />
                          <Box>
                            <Typography variant="body2" sx={{ fontWeight: 700 }}>
                              {acc.name}
                            </Typography>
                            <Typography variant="caption" color="text.secondary">
                              {acc.broker || acc.accountType} · {(acc.baseCurrency || 'USD').toUpperCase()}
                            </Typography>
                          </Box>
                        </Box>
                        <Chip
                          size="small"
                          label={(acc.baseCurrency || 'USD').toUpperCase()}
                          variant="outlined"
                          sx={{ fontFamily: 'monospace', fontWeight: 700, height: 20, fontSize: '0.68rem' }}
                        />
                      </Box>
                    </Grid>
                  );
                })}
              </Grid>
            </Box>
          )}
        </Box>

        <Divider />

        {/* START DATE & OPTIONAL TRADE FILTERS */}
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          <Typography variant="caption" sx={{ fontWeight: 800, color: 'text.secondary', textTransform: 'uppercase' }}>
            Start Window &amp; Optional Trade Filters
          </Typography>
          <Grid container spacing={2} sx={{ alignItems: 'center' }}>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                fullWidth
                size="small"
                type="datetime-local"
                label="Start Date/Time (Optional — Backdate to include recent trades)"
                value={startedAtLocal}
                onChange={(e) => setStartedAtLocal(e.target.value)}
                slotProps={{ inputLabel: { shrink: true } }}
              />
            </Grid>
            <Grid size={{ xs: 12, sm: 6 }}>
              <TextField
                fullWidth
                size="small"
                label="Filter Symbols (Optional, comma-separated)"
                placeholder="e.g. XAUUSD, NIFTY, CRUDEOIL"
                value={symbolsText}
                onChange={(e) => setSymbolsText(e.target.value)}
              />
            </Grid>
          </Grid>

          {strategies.length > 0 && (
            <Box>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
                Filter by Strategies (leave empty for all strategies):
              </Typography>
              <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
                {strategies.map((st: any) => {
                  const id = st.id || st._id;
                  const active = selectedStrategyIds.includes(id);
                  return (
                    <Chip
                      key={id}
                      size="small"
                      clickable
                      label={st.name}
                      color={active ? 'success' : 'default'}
                      variant={active ? 'filled' : 'outlined'}
                      onClick={() => toggleStrategyId(id)}
                      sx={{ fontWeight: 600 }}
                    />
                  );
                })}
              </Box>
            </Box>
          )}

          <Box>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
              Filter by Trading Sessions (leave empty for all sessions):
            </Typography>
            <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
              {TRADING_SESSIONS.map((sess) => {
                const active = selectedSessions.includes(sess.value);
                return (
                  <Chip
                    key={sess.value}
                    size="small"
                    clickable
                    label={sess.label}
                    color={active ? 'primary' : 'default'}
                    variant={active ? 'filled' : 'outlined'}
                    onClick={() => toggleSession(sess.value)}
                    sx={{ fontWeight: 600 }}
                  />
                );
              })}
            </Box>
          </Box>

          {mode === 'CREATE' && (
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  color="success"
                  checked={startImmediately}
                  onChange={(e) => setStartImmediately(e.target.checked)}
                />
              }
              label={
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  Activate immediately (skip Preparing state &amp; pull trades from Start Date onward)
                </Typography>
              }
            />
          )}
        </Box>
      </DialogContent>

      <DialogActions sx={{ px: 3, pb: 2 }}>
        <Button onClick={onClose} sx={{ textTransform: 'none' }}>
          Cancel
        </Button>
        <Button
          variant="contained"
          color="success"
          disabled={saving || needsAccountPick}
          onClick={handleSave}
          sx={{ fontWeight: 800, textTransform: 'none' }}
        >
          {saving
            ? 'Saving...'
            : mode === 'EDIT_SCOPE'
            ? 'Save Scope & Accounts'
            : 'Create Challenge'}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
