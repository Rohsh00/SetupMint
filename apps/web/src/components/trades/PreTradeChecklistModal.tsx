import React, { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Box,
  Typography,
  Button,
  Chip,
  Checkbox,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  TextField,
  Alert,
  LinearProgress,
  CircularProgress,
  Divider,
  Collapse,
  IconButton,
  Tooltip,
  useTheme as useMuiTheme,
  alpha,
} from '@mui/material';
import FactCheckRounded from '@mui/icons-material/FactCheckRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import WarningAmberRounded from '@mui/icons-material/WarningAmberRounded';
import ErrorOutlineRounded from '@mui/icons-material/ErrorOutlineRounded';
import ShieldRounded from '@mui/icons-material/ShieldRounded';
import MenuBookRounded from '@mui/icons-material/MenuBookRounded';
import GppMaybeRounded from '@mui/icons-material/GppMaybeRounded';
import RefreshRounded from '@mui/icons-material/RefreshRounded';
import CloseRounded from '@mui/icons-material/CloseRounded';
import SettingsRounded from '@mui/icons-material/SettingsRounded';
import { useNavigate } from 'react-router-dom';
import {
  IPreTradeChecklistEvaluateInput,
  IPreTradeChecklistSnapshot,
  IPreTradeChecklistSnapshotItem,
  PRE_TRADE_OVERRIDE_REASONS,
} from '@tradevault/shared';
import { api } from '../../lib/api.js';
import { useAccountScope } from '../../context/AccountScopeContext.js';
import { VoiceRecorderButton } from '../voice/VoiceRecorderButton.js';
import type { IVoiceNote } from '@tradevault/shared';

export interface PreTradeChecklistModalProps {
  open: boolean;
  onClose: () => void;
  /** Optional trade context to pre-populate auto-guards and strategy rules */
  initialContext?: IPreTradeChecklistEvaluateInput;
  /** Optional existing snapshot when re-opening to review/update */
  initialSnapshot?: IPreTradeChecklistSnapshot | null;
  /** Primary confirm action label (defaults to "Confirm & Proceed to Trade") */
  confirmLabel?: string;
  /** Called with the finalized checklist snapshot when trader confirms */
  onComplete: (
    snapshot: IPreTradeChecklistSnapshot,
    selectedContext: {
      accountId?: string;
      strategyId?: string;
      variantKey?: string;
      symbol?: string;
      direction?: string;
      preTradeVoiceNoteId?: string;
    }
  ) => void;
  /** Allow switching account/strategy inside the modal when launched standalone */
  allowContextSelection?: boolean;
}

export function PreTradeChecklistModal({
  open,
  onClose,
  initialContext,
  initialSnapshot,
  confirmLabel = 'Cleared — Proceed to Trade',
  onComplete,
  allowContextSelection = false,
}: PreTradeChecklistModalProps) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';
  const navigate = useNavigate();
  const { accounts, selectedAccountId: scopeAccountId, queryParams } = useAccountScope();

  const [accountId, setAccountId] = useState<string>(initialContext?.accountId || scopeAccountId || '');
  const [strategyId, setStrategyId] = useState<string>(initialContext?.strategyId || '');
  const [variantKey, setVariantKey] = useState<string>(initialContext?.variantKey || '');
  const [symbol, setSymbol] = useState<string>(initialContext?.symbol || '');
  const [direction, setDirection] = useState<'LONG' | 'SHORT'>(
    String(initialContext?.direction || 'LONG').toUpperCase() === 'SHORT' ||
      String(initialContext?.direction || '').toUpperCase() === 'SELL'
      ? 'SHORT'
      : 'LONG'
  );

  // Local checkbox map keyed by item id/label
  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({});
  const [showOverridePanel, setShowOverridePanel] = useState(false);
  const [overrideReasonCode, setOverrideReasonCode] = useState<string>(PRE_TRADE_OVERRIDE_REASONS[0].value);
  const [customOverrideNote, setCustomOverrideNote] = useState<string>('');
  const [recordedPreVoice, setRecordedPreVoice] = useState<IVoiceNote | null>(null);

  // Sync context when modal opens with new trade context
  useEffect(() => {
    if (!open) return;
    setAccountId(initialContext?.accountId || scopeAccountId || accounts[0]?.id || accounts[0]?._id || '');
    setStrategyId(initialContext?.strategyId || '');
    setVariantKey(initialContext?.variantKey || '');
    setSymbol(initialContext?.symbol || '');
    setDirection(
      String(initialContext?.direction || 'LONG').toUpperCase() === 'SHORT' ||
        String(initialContext?.direction || '').toUpperCase() === 'SELL'
        ? 'SHORT'
        : 'LONG'
    );
    setShowOverridePanel(false);
    setCustomOverrideNote('');
    setRecordedPreVoice(null);

    // Pre-hydrate checked state if editing an existing snapshot
    if (initialSnapshot?.items?.length) {
      const nextMap: Record<string, boolean> = {};
      for (const item of initialSnapshot.items) {
        if (item.source !== 'AUTO_GUARD') {
          nextMap[item.id || item.label] = Boolean(item.checked);
        }
      }
      setCheckedMap(nextMap);
    } else {
      setCheckedMap({});
    }
  }, [
    open,
    initialContext?.accountId,
    initialContext?.strategyId,
    initialContext?.variantKey,
    initialContext?.symbol,
    initialContext?.direction,
    scopeAccountId,
  ]);

  const { data: strategies = [] } = useQuery({
    queryKey: ['strategies', queryParams],
    queryFn: () => api.strategies.list(queryParams),
    enabled: open && allowContextSelection,
    staleTime: 5 * 60 * 1000,
  });

  const selectedStrategy = useMemo(
    () => strategies.find((s: any) => (s.id || s._id) === strategyId),
    [strategies, strategyId]
  );

  const evalPayload: IPreTradeChecklistEvaluateInput = useMemo(
    () => ({
      accountId: accountId || undefined,
      strategyId: strategyId || undefined,
      variantKey: variantKey || undefined,
      symbol: symbol || undefined,
      direction,
      entryPrice: initialContext?.entryPrice,
      stopLossPrice: initialContext?.stopLossPrice,
      targetPrice: initialContext?.targetPrice,
      riskPercent: initialContext?.riskPercent,
      plannedRiskAmount: initialContext?.plannedRiskAmount,
    }),
    [
      accountId,
      strategyId,
      variantKey,
      symbol,
      direction,
      initialContext?.entryPrice,
      initialContext?.stopLossPrice,
      initialContext?.targetPrice,
      initialContext?.riskPercent,
      initialContext?.plannedRiskAmount,
    ]
  );

  const {
    data: evalResult,
    isLoading,
    isFetching,
    refetch,
  } = useQuery({
    queryKey: ['pretrade-checklist-evaluate', evalPayload],
    queryFn: () => api.risk.evaluatePreTradeChecklist(evalPayload),
    enabled: open,
    staleTime: 10 * 1000,
  });

  // Merge all 3 layers into unified items for live scoring
  const combinedItems: IPreTradeChecklistSnapshotItem[] = useMemo(() => {
    if (!evalResult) return [];
    const auto = evalResult.autoGuards || [];
    const global = (evalResult.globalItems || []).map((item) => ({
      ...item,
      checked: Boolean(checkedMap[item.id || item.label]),
    }));
    const strat = (evalResult.strategyItems || []).map((item) => ({
      ...item,
      checked: Boolean(checkedMap[item.id || item.label]),
    }));
    return [...auto, ...global, ...strat];
  }, [evalResult, checkedMap]);

  const metrics = useMemo(() => {
    const totalCount = combinedItems.length;
    const checkedCount = combinedItems.filter((i) => i.checked).length;
    const requiredItems = combinedItems.filter((i) => i.required);
    const requiredCount = requiredItems.length;
    const requiredPassedCount = requiredItems.filter((i) => i.checked).length;
    const passedAllRequired = requiredCount === 0 || requiredPassedCount === requiredCount;
    const scorePercent = totalCount > 0 ? Math.round((checkedCount / totalCount) * 100) : 100;
    return {
      totalCount,
      checkedCount,
      requiredCount,
      requiredPassedCount,
      passedAllRequired,
      scorePercent,
    };
  }, [combinedItems]);

  const enforcementMode = evalResult?.settings?.enforcementMode || 'ADVISORY';
  const requireOverrideReason = evalResult?.settings?.requireOverrideReason ?? true;
  const isStrictBlocked = enforcementMode === 'STRICT' && !metrics.passedAllRequired;

  const toggleItem = (key: string) => {
    setCheckedMap((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleCheckAllManual = () => {
    const next: Record<string, boolean> = { ...checkedMap };
    for (const item of [...(evalResult?.globalItems || []), ...(evalResult?.strategyItems || [])]) {
      next[item.id || item.label] = true;
    }
    setCheckedMap(next);
  };

  const finalize = (overridden: boolean) => {
    const selectedLabel =
      PRE_TRADE_OVERRIDE_REASONS.find((r) => r.value === overrideReasonCode)?.label || overrideReasonCode;
    const finalReason = overridden
      ? customOverrideNote.trim()
        ? `${selectedLabel} — ${customOverrideNote.trim()}`
        : selectedLabel
      : undefined;

    const snapshot: IPreTradeChecklistSnapshot = {
      completedAt: new Date().toISOString(),
      enforcementMode,
      scorePercent: metrics.scorePercent,
      totalCount: metrics.totalCount,
      checkedCount: metrics.checkedCount,
      requiredCount: metrics.requiredCount,
      requiredPassedCount: metrics.requiredPassedCount,
      passedAllRequired: metrics.passedAllRequired,
      overridden,
      overrideReason: finalReason,
      strategyId: strategyId || undefined,
      strategyName: evalResult?.strategyName,
      variantKey: variantKey || undefined,
      items: combinedItems,
    };

    onComplete(snapshot, {
      accountId: accountId || undefined,
      strategyId: strategyId || undefined,
      variantKey: variantKey || undefined,
      symbol: symbol || undefined,
      direction,
      preTradeVoiceNoteId: recordedPreVoice?.id,
    });
  };

  const progressColor =
    metrics.passedAllRequired && metrics.scorePercent === 100
      ? 'success'
      : metrics.passedAllRequired
      ? 'primary'
      : 'warning';

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="md"
      fullWidth
      slotProps={{
        paper: {
          sx: {
            borderRadius: 3,
            border: `1px solid ${muiTheme.palette.divider}`,
            backgroundImage: 'none',
          },
        },
      }}
    >
      <DialogTitle sx={{ pb: 1.5, borderBottom: `1px solid ${muiTheme.palette.divider}` }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
            <Box
              sx={{
                width: 38,
                height: 38,
                borderRadius: 2,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                bgcolor: metrics.passedAllRequired
                  ? alpha('#10B981', 0.14)
                  : alpha('#F59E0B', 0.14),
                color: metrics.passedAllRequired ? '#10B981' : '#F59E0B',
              }}
            >
              <FactCheckRounded />
            </Box>
            <Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                <Typography variant="h6" sx={{ fontWeight: 800, fontSize: '1.05rem' }}>
                  Pre-Trade Execution Checklist
                </Typography>
                <Chip
                  size="small"
                  label={
                    enforcementMode === 'STRICT'
                      ? 'STRICT GATE'
                      : enforcementMode === 'ADVISORY'
                      ? 'ADVISORY MODE'
                      : 'MANUAL CHECK'
                  }
                  color={enforcementMode === 'STRICT' ? 'error' : enforcementMode === 'ADVISORY' ? 'warning' : 'default'}
                  variant="outlined"
                  sx={{ fontWeight: 800, fontSize: '0.68rem', height: 22 }}
                />
                {symbol && (
                  <Chip
                    size="small"
                    label={`${direction} ${symbol.toUpperCase()}`}
                    color={direction === 'LONG' ? 'success' : 'error'}
                    sx={{ fontWeight: 800, fontSize: '0.7rem', height: 22 }}
                  />
                )}
              </Box>
              <Typography variant="caption" color="text.secondary">
                Verify live risk guardrails, personal rules, and strategy conditions before pulling the trigger.
              </Typography>
            </Box>
          </Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
            <Tooltip title="Edit checklist rules in Settings">
              <IconButton
                size="small"
                onClick={() => {
                  onClose();
                  navigate('/settings?tab=risk');
                }}
              >
                <SettingsRounded fontSize="small" />
              </IconButton>
            </Tooltip>
            <Tooltip title="Re-evaluate live system guards">
              <IconButton size="small" onClick={() => refetch()} disabled={isFetching}>
                <RefreshRounded fontSize="small" />
              </IconButton>
            </Tooltip>
            <IconButton size="small" onClick={onClose}>
              <CloseRounded fontSize="small" />
            </IconButton>
          </Box>
        </Box>

        {/* Live Readiness Score Bar */}
        <Box sx={{ mt: 2 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 0.5 }}>
            <Typography variant="caption" sx={{ fontWeight: 700, color: 'text.secondary' }}>
              READINESS SCORE: {metrics.checkedCount}/{metrics.totalCount} CHECKS ({metrics.scorePercent}%)
            </Typography>
            <Typography
              variant="caption"
              sx={{
                fontWeight: 800,
                color: metrics.passedAllRequired ? '#10B981' : '#F59E0B',
              }}
            >
              {metrics.passedAllRequired
                ? `All ${metrics.requiredCount} Required Rules Cleared`
                : `${metrics.requiredPassedCount}/${metrics.requiredCount} Required Rules Passed`}
            </Typography>
          </Box>
          <LinearProgress
            variant="determinate"
            value={metrics.scorePercent}
            color={progressColor}
            sx={{ height: 7, borderRadius: 4 }}
          />
        </Box>
      </DialogTitle>

      <DialogContent sx={{ py: 2.5, display: 'flex', flexDirection: 'column', gap: 2.5 }}>
        {/* Standalone Context Selector */}
        {allowContextSelection && (
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' },
              gap: 1.5,
              p: 1.5,
              borderRadius: 2,
              bgcolor: isDark ? 'rgba(255,255,255,0.025)' : 'grey.50',
              border: `1px solid ${muiTheme.palette.divider}`,
            }}
          >
            <FormControl size="small" fullWidth>
              <InputLabel>Trading Account</InputLabel>
              <Select
                label="Trading Account"
                value={accountId}
                onChange={(e) => setAccountId(String(e.target.value))}
              >
                {accounts.map((acc: any) => {
                  const id = acc.id || acc._id;
                  return (
                    <MenuItem key={id} value={id}>
                      {acc.name} ({acc.baseCurrency})
                    </MenuItem>
                  );
                })}
              </Select>
            </FormControl>

            <FormControl size="small" fullWidth>
              <InputLabel>Strategy Playbook</InputLabel>
              <Select
                label="Strategy Playbook"
                value={strategyId}
                onChange={(e) => {
                  setStrategyId(String(e.target.value));
                  setVariantKey('');
                }}
              >
                <MenuItem value="">
                  <em>None (Global Rules Only)</em>
                </MenuItem>
                {strategies.map((s: any) => {
                  const id = s.id || s._id;
                  return (
                    <MenuItem key={id} value={id}>
                      {s.name}
                    </MenuItem>
                  );
                })}
              </Select>
            </FormControl>

            {selectedStrategy?.variants?.length > 0 ? (
              <FormControl size="small" fullWidth>
                <InputLabel>Setup Variant</InputLabel>
                <Select
                  label="Setup Variant"
                  value={variantKey}
                  onChange={(e) => setVariantKey(String(e.target.value))}
                >
                  <MenuItem value="">
                    <em>Base Strategy</em>
                  </MenuItem>
                  {selectedStrategy.variants.map((v: any) => (
                    <MenuItem key={v.key} value={v.key}>
                      {v.name}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            ) : (
              <TextField
                size="small"
                label="Symbol (Optional)"
                placeholder="e.g. XAUUSD, NIFTY"
                value={symbol}
                onChange={(e) => setSymbol(e.target.value.toUpperCase())}
              />
            )}
          </Box>
        )}

        {isLoading ? (
          <Box sx={{ py: 5, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1.5 }}>
            <CircularProgress size={28} />
            <Typography variant="body2" color="text.secondary">
              Evaluating live account risk buffers, cooldowns, and macro calendar...
            </Typography>
          </Box>
        ) : (
          <>
            {/* LAYER A: Auto-Verified System Guards */}
            {(evalResult?.autoGuards?.length ?? 0) > 0 && (
              <Box>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
                  <Typography
                    variant="subtitle2"
                    sx={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: 0.75, textTransform: 'uppercase', fontSize: '0.75rem', letterSpacing: '0.05em' }}
                  >
                    <ShieldRounded sx={{ fontSize: 17, color: 'primary.main' }} />
                    Layer 1 · Auto-Verified System Guards
                  </Typography>
                  <Chip
                    size="small"
                    label={`${evalResult?.summary.autoPassCount || 0}/${evalResult?.summary.totalAutoCount || 0} Pass`}
                    color={evalResult?.summary.autoFailCount ? 'error' : evalResult?.summary.autoWarnCount ? 'warning' : 'success'}
                    sx={{ fontWeight: 700, fontSize: '0.7rem', height: 22 }}
                  />
                </Box>

                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                  {evalResult!.autoGuards.map((g) => {
                    const isPass = g.autoStatus === 'PASS';
                    const isWarn = g.autoStatus === 'WARN';
                    const borderColor = isPass
                      ? alpha('#10B981', 0.35)
                      : isWarn
                      ? alpha('#F59E0B', 0.45)
                      : alpha('#EF4444', 0.55);
                    const bgColor = isPass
                      ? alpha('#10B981', isDark ? 0.07 : 0.05)
                      : isWarn
                      ? alpha('#F59E0B', isDark ? 0.09 : 0.06)
                      : alpha('#EF4444', isDark ? 0.1 : 0.06);

                    return (
                      <Box
                        key={g.id || g.label}
                        sx={{
                          px: 1.5,
                          py: 1,
                          borderRadius: 2,
                          border: `1px solid ${borderColor}`,
                          bgcolor: bgColor,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 1.5,
                        }}
                      >
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                          {isPass ? (
                            <CheckCircleRounded sx={{ color: '#10B981', fontSize: 20 }} />
                          ) : isWarn ? (
                            <WarningAmberRounded sx={{ color: '#F59E0B', fontSize: 20 }} />
                          ) : (
                            <ErrorOutlineRounded sx={{ color: '#EF4444', fontSize: 20 }} />
                          )}
                          <Box>
                            <Typography variant="body2" sx={{ fontWeight: 700, fontSize: '0.84rem' }}>
                              {g.label}
                            </Typography>
                            {g.detail && (
                              <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                                {g.detail}
                              </Typography>
                            )}
                          </Box>
                        </Box>
                        <Chip
                          size="small"
                          label={g.autoStatus || (isPass ? 'PASS' : 'FAIL')}
                          color={isPass ? 'success' : isWarn ? 'warning' : 'error'}
                          sx={{ fontWeight: 800, fontSize: '0.68rem', height: 22 }}
                        />
                      </Box>
                    );
                  })}
                </Box>
              </Box>
            )}

            {/* LAYER B: Personal Global Rules */}
            <Box>
              <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
                <Typography
                  variant="subtitle2"
                  sx={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: 0.75, textTransform: 'uppercase', fontSize: '0.75rem', letterSpacing: '0.05em' }}
                >
                  <FactCheckRounded sx={{ fontSize: 17, color: '#10B981' }} />
                  Layer 2 · Personal Pre-Trade Rules
                </Typography>
                <Button
                  size="small"
                  variant="text"
                  onClick={handleCheckAllManual}
                  sx={{ fontSize: '0.72rem', fontWeight: 700, textTransform: 'none', py: 0 }}
                >
                  Check All Rules
                </Button>
              </Box>

              {(evalResult?.globalItems?.length ?? 0) === 0 ? (
                <Alert severity="info" sx={{ fontSize: '0.8rem' }}>
                  No custom global rules configured yet. Add your personal pre-trade rules in{' '}
                  <strong>Settings → Risk & Guardrails</strong>.
                </Alert>
              ) : (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                  {evalResult!.globalItems.map((item) => {
                    const key = item.id || item.label;
                    const checked = Boolean(checkedMap[key]);
                    return (
                      <Box
                        key={key}
                        onClick={() => toggleItem(key)}
                        sx={{
                          px: 1.25,
                          py: 0.75,
                          borderRadius: 2,
                          border: `1px solid ${
                            checked ? alpha('#10B981', 0.5) : muiTheme.palette.divider
                          }`,
                          bgcolor: checked
                            ? alpha('#10B981', isDark ? 0.08 : 0.05)
                            : 'transparent',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 1,
                          cursor: 'pointer',
                          transition: 'all 0.12s ease',
                          '&:hover': {
                            borderColor: checked ? '#10B981' : muiTheme.palette.primary.main,
                          },
                        }}
                      >
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                          <Checkbox
                            size="small"
                            checked={checked}
                            color="success"
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => toggleItem(key)}
                            sx={{ p: 0.5 }}
                          />
                          <Typography
                            variant="body2"
                            sx={{
                              fontWeight: checked ? 600 : 500,
                              fontSize: '0.84rem',
                              textDecoration: checked ? 'none' : 'none',
                            }}
                          >
                            {item.label}
                          </Typography>
                        </Box>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexShrink: 0 }}>
                          {item.category && (
                            <Chip
                              size="small"
                              label={item.category}
                              variant="outlined"
                              sx={{ fontSize: '0.62rem', height: 20, fontWeight: 700 }}
                            />
                          )}
                          <Chip
                            size="small"
                            label={item.required ? 'Required' : 'Optional'}
                            color={item.required ? (checked ? 'success' : 'warning') : 'default'}
                            variant={item.required ? 'filled' : 'outlined'}
                            sx={{ fontSize: '0.64rem', height: 20, fontWeight: 700 }}
                          />
                        </Box>
                      </Box>
                    );
                  })}
                </Box>
              )}
            </Box>

            {/* LAYER C: Dynamic Strategy / Variant Playbook Rules */}
            {(evalResult?.strategyItems?.length ?? 0) > 0 && (
              <Box>
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
                  <Typography
                    variant="subtitle2"
                    sx={{ fontWeight: 800, display: 'flex', alignItems: 'center', gap: 0.75, textTransform: 'uppercase', fontSize: '0.75rem', letterSpacing: '0.05em' }}
                  >
                    <MenuBookRounded sx={{ fontSize: 17, color: '#8B5CF6' }} />
                    Layer 3 · Strategy Playbook Rules ({evalResult?.strategyName}
                    {evalResult?.variantName ? ` · ${evalResult.variantName}` : ''})
                  </Typography>
                </Box>

                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.75 }}>
                  {evalResult!.strategyItems.map((item) => {
                    const key = item.id || item.label;
                    const checked = Boolean(checkedMap[key]);
                    return (
                      <Box
                        key={key}
                        onClick={() => toggleItem(key)}
                        sx={{
                          px: 1.25,
                          py: 0.75,
                          borderRadius: 2,
                          border: `1px solid ${
                            checked ? alpha('#8B5CF6', 0.55) : muiTheme.palette.divider
                          }`,
                          bgcolor: checked
                            ? alpha('#8B5CF6', isDark ? 0.1 : 0.05)
                            : 'transparent',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 1,
                          cursor: 'pointer',
                        }}
                      >
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                          <Checkbox
                            size="small"
                            checked={checked}
                            color="secondary"
                            onClick={(e) => e.stopPropagation()}
                            onChange={() => toggleItem(key)}
                            sx={{ p: 0.5 }}
                          />
                          <Box>
                            <Typography variant="body2" sx={{ fontWeight: checked ? 600 : 500, fontSize: '0.84rem' }}>
                              {item.label}
                            </Typography>
                            {item.detail && (
                              <Typography variant="caption" color="text.secondary">
                                {item.detail}
                              </Typography>
                            )}
                          </Box>
                        </Box>
                        <Chip
                          size="small"
                          label="Required"
                          color={checked ? 'success' : 'secondary'}
                          sx={{ fontSize: '0.64rem', height: 20, fontWeight: 700 }}
                        />
                      </Box>
                    );
                  })}
                </Box>
              </Box>
            )}

            {/* Audited Override Panel (for STRICT mode when required items/guards fail) */}
            <Collapse in={showOverridePanel && isStrictBlocked}>
              <Divider sx={{ my: 0.5 }} />
              <Box
                sx={{
                  p: 2,
                  borderRadius: 2,
                  border: `1px solid ${alpha('#EF4444', 0.5)}`,
                  bgcolor: alpha('#EF4444', isDark ? 0.09 : 0.05),
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 1.5,
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <GppMaybeRounded sx={{ color: 'error.main' }} />
                  <Typography variant="subtitle2" sx={{ fontWeight: 800, color: 'error.main' }}>
                    Audited Strict Gate Override
                  </Typography>
                </Box>
                <Typography variant="caption" color="text.secondary">
                  This trade will be permanently flagged as <strong>Gate Overridden</strong> in your Trade Audit Log and Checklist Discipline Analytics so you can measure whether overrides help or hurt your P&L.
                </Typography>

                <FormControl size="small" fullWidth>
                  <InputLabel>Override Reason</InputLabel>
                  <Select
                    label="Override Reason"
                    value={overrideReasonCode}
                    onChange={(e) => setOverrideReasonCode(String(e.target.value))}
                  >
                    {PRE_TRADE_OVERRIDE_REASONS.map((r) => (
                      <MenuItem key={r.value} value={r.value}>
                        {r.label}
                      </MenuItem>
                    ))}
                  </Select>
                </FormControl>

                <TextField
                  size="small"
                  fullWidth
                  label="Additional Justification (Optional)"
                  placeholder="Why are you taking this setup despite failed checks?"
                  value={customOverrideNote}
                  onChange={(e) => setCustomOverrideNote(e.target.value)}
                />

                <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1 }}>
                  <Button
                    size="small"
                    variant="text"
                    onClick={() => setShowOverridePanel(false)}
                    sx={{ textTransform: 'none' }}
                  >
                    Cancel Override
                  </Button>
                  <Button
                    size="small"
                    variant="contained"
                    color="error"
                    disabled={requireOverrideReason && !overrideReasonCode}
                    onClick={() => finalize(true)}
                    sx={{ fontWeight: 700, textTransform: 'none' }}
                  >
                    Log Audited Override & Proceed
                  </Button>
                </Box>
              </Box>
            </Collapse>

            {/* Optional Before-Trade Voice Thesis Recorder */}
            <Box
              sx={{
                p: 1.5,
                borderRadius: 2,
                border: `1px solid ${
                  recordedPreVoice ? alpha('#059669', 0.4) : alpha('#2563eb', 0.28)
                }`,
                backgroundColor: recordedPreVoice
                  ? alpha('#059669', isDark ? 0.1 : 0.05)
                  : alpha('#2563eb', isDark ? 0.08 : 0.035),
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 1.25,
              }}
            >
              <Box>
                <Typography variant="subtitle2" sx={{ fontWeight: 800, fontSize: '0.82rem' }}>
                  🎯 Before-Trade Voice Thesis (Optional)
                </Typography>
                <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                  {recordedPreVoice
                    ? `✓ Saved (${recordedPreVoice.durationSeconds || 0}s${recordedPreVoice.emotionalState ? ` · ${recordedPreVoice.emotionalState}` : ''}) — will auto-attach to this trade.`
                    : 'Record your setup thesis & pre-entry mindset now; it will auto-attach when you open this trade.'}
                </Typography>
              </Box>
              <VoiceRecorderButton
                accountId={accountId || undefined}
                defaultPhase="PRE_TRADE"
                defaultTitle={symbol ? `Pre-Trade Thesis — ${symbol.trim().toUpperCase()}` : 'Pre-Trade Thesis'}
                tags={
                  symbol.trim()
                    ? ['PRE_TRADE', `PRE_SYMBOL:${symbol.trim().toUpperCase()}`]
                    : ['PRE_TRADE']
                }
                tradeLabel={symbol.trim() ? `${symbol.trim().toUpperCase()} ${direction}` : undefined}
                variant="compact"
                buttonVariant={recordedPreVoice ? 'outlined' : 'contained'}
                tone={recordedPreVoice ? 'emerald' : 'blue'}
                buttonLabel={recordedPreVoice ? 'Record Another' : 'Record Before-Trade'}
                onCreated={(vn) => setRecordedPreVoice(vn)}
              />
            </Box>

            {/* Spoken Pre-Trade Mindset Warning (Feature #8) */}
            {recordedPreVoice?.mindsetWarning && (
              <Alert severity="warning" sx={{ mt: 1.25, mb: 1.25, borderRadius: 2, fontSize: '0.8rem' }}>
                <strong>Spoken Mindset Check:</strong> {recordedPreVoice.mindsetWarning}
              </Alert>
            )}

            {/* Advisory Warning Banner */}
            {!metrics.passedAllRequired && enforcementMode === 'ADVISORY' && (
              <Alert severity="warning" sx={{ fontSize: '0.8rem' }}>
                <strong>Advisory Warning:</strong> {metrics.requiredCount - metrics.requiredPassedCount} required rule(s) or auto-guard(s) have not passed. You may still proceed, and your exact checklist score ({metrics.scorePercent}%) will be recorded on this trade.
              </Alert>
            )}
          </>
        )}
      </DialogContent>

      <DialogActions
        sx={{
          px: 3,
          py: 2,
          borderTop: `1px solid ${muiTheme.palette.divider}`,
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: 1,
        }}
      >
        <Button variant="text" color="inherit" onClick={onClose} sx={{ fontWeight: 600, textTransform: 'none' }}>
          Stand Down / Skip Trade
        </Button>

        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
          {isStrictBlocked && !showOverridePanel && (
            <Button
              variant="outlined"
              color="error"
              startIcon={<GppMaybeRounded />}
              onClick={() => setShowOverridePanel(true)}
              sx={{ fontWeight: 700, textTransform: 'none', borderRadius: 2 }}
            >
              Override Gate (Audited)
            </Button>
          )}

          <Button
            variant="contained"
            color={metrics.passedAllRequired ? 'success' : 'warning'}
            disabled={isLoading || isStrictBlocked}
            onClick={() => finalize(false)}
            startIcon={metrics.passedAllRequired ? <CheckCircleRounded /> : <WarningAmberRounded />}
            sx={{ fontWeight: 800, textTransform: 'none', borderRadius: 2, px: 2.5 }}
          >
            {metrics.passedAllRequired
              ? confirmLabel
              : enforcementMode === 'STRICT'
              ? 'Complete Required Rules to Unlock'
              : `Proceed Anyway (${metrics.scorePercent}%)`}
          </Button>
        </Box>
      </DialogActions>
    </Dialog>
  );
}
