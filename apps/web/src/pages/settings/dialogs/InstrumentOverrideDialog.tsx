import React from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  TextField,
  MenuItem,
  Button,
  Box,
  Typography,
  Chip,
  Stack,
  Divider,
} from '@mui/material';

export interface InstrumentOverrideDialogProps {
  open: boolean;
  onClose: () => void;
  isEditing: boolean;
  symbol: string;
  onSymbolChange: (val: string) => void;
  htf: string;
  onHtfChange: (val: string) => void;
  mtf?: string;
  onMtfChange?: (val: string) => void;
  ltf: string;
  onLtfChange: (val: string) => void;
  timeframes?: string[];
  onTimeframesChange?: (val: string[]) => void;
  preferredStrategyId: string;
  onPreferredStrategyIdChange: (val: string) => void;
  userStrategies: any[];
  onSave: () => void;
}

const AVAILABLE_RESOLUTIONS: Array<{ id: string; label: string; desc: string }> = [
  { id: '1', label: '1m', desc: '1 Minute (Precision Entry)' },
  { id: '3', label: '3m', desc: '3 Minutes' },
  { id: '5', label: '5m', desc: '5 Minutes (Execution)' },
  { id: '15', label: '15m', desc: '15 Minutes (LTF Confirmation)' },
  { id: '30', label: '30m', desc: '30 Minutes' },
  { id: '60', label: '1h', desc: '1 Hour (Intermediate Market Structure)' },
  { id: '240', label: '4h', desc: '4 Hours (HTF Macro Trend)' },
  { id: 'D', label: '1D', desc: 'Daily (Daily Bias)' },
];

const PRESETS: Array<{ label: string; timeframes: string[] }> = [
  { label: 'Gold / XAUUSD (1m + 1h + 4h)', timeframes: ['1', '60', '240'] },
  { label: 'Crypto / ETH (5m + 1h + 4h)', timeframes: ['5', '60', '240'] },
  { label: 'Index Scalp (1m + 1h)', timeframes: ['1', '60'] },
  { label: 'Commodities (5m + 4h)', timeframes: ['5', '240'] },
  { label: 'Swing Bias (15m + 4h + 1D)', timeframes: ['15', '240', 'D'] },
];

export function InstrumentOverrideDialog({
  open,
  onClose,
  isEditing,
  symbol,
  onSymbolChange,
  htf,
  onHtfChange,
  mtf = '',
  onMtfChange,
  ltf,
  onLtfChange,
  timeframes = [],
  onTimeframesChange,
  preferredStrategyId,
  onPreferredStrategyIdChange,
  userStrategies,
  onSave,
}: InstrumentOverrideDialogProps) {
  // Active timeframes set
  const activeTimeframes = React.useMemo(() => {
    if (timeframes && timeframes.length > 0) return timeframes;
    const fallback = [ltf, mtf, htf].filter(Boolean);
    return Array.from(new Set(fallback));
  }, [timeframes, ltf, mtf, htf]);

  const toggleTimeframe = (resId: string) => {
    let next: string[];
    if (activeTimeframes.includes(resId)) {
      if (activeTimeframes.length <= 1) {
        return; // keep at least 1 timeframe
      }
      next = activeTimeframes.filter((r) => r !== resId);
    } else {
      next = [...activeTimeframes, resId];
    }

    // Sort ascending
    const order: Record<string, number> = { '1': 1, '3': 2, '5': 3, '15': 4, '30': 5, '60': 6, '240': 7, D: 8 };
    next.sort((a, b) => (order[a] || 99) - (order[b] || 99));

    if (onTimeframesChange) {
      onTimeframesChange(next);
    }

    // Sync HTF / MTF / LTF
    onLtfChange(next[0] || '5');
    onHtfChange(next[next.length - 1] || '240');
    if (onMtfChange) {
      onMtfChange(next.length > 2 ? next[1] : '');
    }
  };

  const applyPreset = (presetTfs: string[]) => {
    if (onTimeframesChange) {
      onTimeframesChange(presetTfs);
    }
    onLtfChange(presetTfs[0]);
    onHtfChange(presetTfs[presetTfs.length - 1]);
    if (onMtfChange) {
      onMtfChange(presetTfs.length > 2 ? presetTfs[1] : '');
    }
  };

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>
        {isEditing ? 'Edit Instrument Auto-Chart Settings' : 'Add Instrument Auto-Chart Settings'}
      </DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2.5, pt: '16px !important' }}>
        <TextField
          label="Underlying Symbol *"
          size="small"
          required
          fullWidth
          placeholder="e.g. XAUUSD, ETHUSD, NIFTY, BANKNIFTY"
          value={symbol}
          onChange={(e) => onSymbolChange(e.target.value.toUpperCase().trim())}
          slotProps={{ htmlInput: { style: { fontFamily: '"JetBrains Mono", monospace' } } }}
          helperText="Enter exact ticker (e.g. XAUUSD for Gold, ETHUSD for Ethereum)"
        />

        {/* Quick Presets */}
        <Box>
          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 600, display: 'block', mb: 1 }}>
            QUICK PRESETS
          </Typography>
          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }} useFlexGap>
            {PRESETS.map((p) => (
              <Chip
                key={p.label}
                label={p.label}
                size="small"
                onClick={() => applyPreset(p.timeframes)}
                sx={{ cursor: 'pointer', mb: 0.5 }}
                variant="outlined"
              />
            ))}
          </Stack>
        </Box>

        {/* Multi-Timeframe Toggle Pills */}
        <Box>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>
              Auto-Generated Chart Timeframes
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Click to toggle (1 to 4 timeframes)
            </Typography>
          </Box>

          <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap' }} useFlexGap>
            {AVAILABLE_RESOLUTIONS.map((res) => {
              const selected = activeTimeframes.includes(res.id);
              return (
                <Chip
                  key={res.id}
                  label={res.label}
                  color={selected ? 'primary' : 'default'}
                  variant={selected ? 'filled' : 'outlined'}
                  onClick={() => toggleTimeframe(res.id)}
                  sx={{
                    fontFamily: '"JetBrains Mono", monospace',
                    fontWeight: selected ? 700 : 500,
                    cursor: 'pointer',
                    px: 1,
                  }}
                />
              );
            })}
          </Stack>

          <Box
            sx={{
              mt: 1.5,
              p: 1.5,
              borderRadius: 1.5,
              bgcolor: 'action.hover',
              border: 1,
              borderColor: 'divider',
            }}
          >
            <Typography variant="caption" color="text.primary" sx={{ display: 'block', fontWeight: 600 }}>
              Active Configuration:
            </Typography>
            <Typography variant="caption" color="text.secondary">
              When trades close on <strong>{symbol || 'this symbol'}</strong>, SetupMint will automatically generate{' '}
              <strong>
                {activeTimeframes
                  .map((tf) => AVAILABLE_RESOLUTIONS.find((r) => r.id === tf)?.label || `${tf}m`)
                  .join(' + ')}
              </strong>{' '}
              execution and structure charts with entry/exit lines and post-trade MFE excursion peaks.
            </Typography>
          </Box>
        </Box>

        <Divider />

        {/* Detailed HTF / MTF / LTF Dropdowns */}
        <Box sx={{ display: 'flex', gap: 2 }}>
          <TextField
            select
            label="Execution (LTF)"
            size="small"
            fullWidth
            value={ltf}
            onChange={(e) => onLtfChange(e.target.value)}
            helperText="Precision candle view"
          >
            <MenuItem value="1">1m</MenuItem>
            <MenuItem value="3">3m</MenuItem>
            <MenuItem value="5">5m</MenuItem>
            <MenuItem value="15">15m</MenuItem>
          </TextField>

          <TextField
            select
            label="Intermediate (MTF)"
            size="small"
            fullWidth
            value={mtf}
            onChange={(e) => onMtfChange && onMtfChange(e.target.value)}
            helperText="Optional structure view"
          >
            <MenuItem value="">None</MenuItem>
            <MenuItem value="15">15m</MenuItem>
            <MenuItem value="30">30m</MenuItem>
            <MenuItem value="60">1h (60m)</MenuItem>
            <MenuItem value="240">4h (240m)</MenuItem>
          </TextField>

          <TextField
            select
            label="Macro Trend (HTF)"
            size="small"
            fullWidth
            value={htf}
            onChange={(e) => onHtfChange(e.target.value)}
            helperText="Broad market context"
          >
            <MenuItem value="60">1h (60m)</MenuItem>
            <MenuItem value="240">4h (240m)</MenuItem>
            <MenuItem value="D">Daily (1D)</MenuItem>
          </TextField>
        </Box>

        {/* Strategy Preference */}
        <TextField
          select
          label="Preferred Strategy (Optional)"
          size="small"
          fullWidth
          value={preferredStrategyId}
          onChange={(e) => onPreferredStrategyIdChange(e.target.value)}
        >
          <MenuItem value="">Dynamic Pattern Match (No Preference)</MenuItem>
          {userStrategies.map((strat: any) => (
            <MenuItem key={strat._id || strat.id} value={strat._id || strat.id}>
              {strat.name}
            </MenuItem>
          ))}
        </TextField>
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2.5 }}>
        <Button onClick={onClose} color="inherit">
          Cancel
        </Button>
        <Button
          onClick={onSave}
          variant="contained"
          color="primary"
          disabled={!symbol.trim() || activeTimeframes.length === 0}
          sx={{ fontWeight: 600 }}
        >
          Save Override
        </Button>
      </DialogActions>
    </Dialog>
  );
}
