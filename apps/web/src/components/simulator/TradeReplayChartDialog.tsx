import React, { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Typography,
  alpha,
  useTheme as useMuiTheme,
} from '@mui/material';
import CloseRounded from '@mui/icons-material/CloseRounded';
import CandlestickChartRounded from '@mui/icons-material/CandlestickChartRounded';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { IAutoExecutionSimulationTradeRow } from '@tradevault/shared';
import { api } from '../../lib/api.js';

interface Props {
  open: boolean;
  onClose: () => void;
  trade: IAutoExecutionSimulationTradeRow | null;
}

export function TradeReplayChartDialog({ open, onClose, trade }: Props) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [candles, setCandles] = useState<Array<{ t: number; o: number; h: number; l: number; c: number }>>([]);
  const [resolution, setResolution] = useState('1');

  useEffect(() => {
    if (!open || !trade) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setCandles([]);

    api.autoExecution
      .getTradeReplayCandles(trade.tradeId, true)
      .then((res) => {
        if (cancelled) return;
        setCandles(res.candles || []);
        setResolution(res.resolution || '1');
      })
      .catch((err: any) => {
        if (!cancelled) setError(err?.message || 'Unable to load OHLC candles for this trade.');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [open, trade]);

  const chartData = useMemo(() => {
    return candles.map((c) => {
      const d = new Date(c.t);
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      return {
        time: `${hh}:${mm}`,
        open: c.o,
        high: c.h,
        low: c.l,
        close: c.c,
        range: [c.l, c.h],
      };
    });
  }, [candles]);

  const yDomain = useMemo(() => {
    if (!trade || candles.length === 0) return ['auto', 'auto'] as const;
    const prices: number[] = [];
    for (const c of candles) {
      prices.push(c.h, c.l);
    }
    if (trade.entryPrice) prices.push(trade.entryPrice);
    if (trade.exitPrice) prices.push(trade.exitPrice);
    if (trade.initialStopLoss) prices.push(trade.initialStopLoss);
    for (const tr of trade.tranches || []) {
      if (tr.price) prices.push(tr.price);
    }
    const min = Math.min(...prices);
    const max = Math.max(...prices);
    const pad = Math.max((max - min) * 0.08, 0.01);
    return [Number((min - pad).toFixed(4)), Number((max + pad).toFixed(4))] as const;
  }, [candles, trade]);

  return (
    <Dialog open={open} onClose={onClose} maxWidth="lg" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pb: 1 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
          <CandlestickChartRounded color="secondary" />
          <Typography variant="h6" sx={{ fontWeight: 900 }}>
            OHLC Trade Replay: {trade?.symbol} ({trade?.direction})
          </Typography>
          {trade?.date && <Chip size="small" label={trade.date} sx={{ fontWeight: 800 }} />}
          <Chip size="small" color="info" variant="outlined" label={`${resolution}m OHLC`} sx={{ fontWeight: 800 }} />
          {trade && (
            <Chip
              size="small"
              color={trade.deltaR >= 0 ? 'success' : 'error'}
              label={`Actual ${trade.actualR >= 0 ? '+' : ''}${trade.actualR}R → Sim ${trade.simulatedR >= 0 ? '+' : ''}${trade.simulatedR}R`}
              sx={{ fontWeight: 900 }}
            />
          )}
        </Box>
        <IconButton size="small" onClick={onClose}>
          <CloseRounded />
        </IconButton>
      </DialogTitle>

      <DialogContent dividers sx={{ display: 'flex', flexDirection: 'column', gap: 1.75 }}>
        {trade && (
          <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
            {trade.entryPrice && (
              <Chip size="small" color="primary" variant="outlined" label={`Entry: ${trade.entryPrice}`} sx={{ fontWeight: 800 }} />
            )}
            {trade.initialStopLoss && (
              <Chip size="small" color="error" variant="outlined" label={`Initial SL: ${trade.initialStopLoss}`} sx={{ fontWeight: 800 }} />
            )}
            {trade.exitPrice && (
              <Chip size="small" variant="outlined" label={`Manual Exit: ${trade.exitPrice}`} sx={{ fontWeight: 800 }} />
            )}
            {(trade.tranches || []).map((tr, i) => (
              <Chip
                key={i}
                size="small"
                color={tr.exitR >= 0 ? 'success' : 'warning'}
                label={`${tr.label}${tr.price ? ` @ ${tr.price}` : ''} (${tr.exitR >= 0 ? '+' : ''}${tr.exitR}R)`}
                sx={{ fontWeight: 800 }}
              />
            ))}
          </Box>
        )}

        {loading ? (
          <Box sx={{ height: 320, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1.25 }}>
            <CircularProgress size={22} color="secondary" />
            <Typography variant="body2" color="text.secondary">
              Loading stored 1m/5m OHLC candles from MarketCandleDay vault...
            </Typography>
          </Box>
        ) : error ? (
          <Alert severity="warning">{error}</Alert>
        ) : chartData.length === 0 ? (
          <Alert severity="info">
            No stored OHLC candles found for this trade yet. Use <strong>Backfill Missing OHLC</strong> in the Rule Simulator to download them.
          </Alert>
        ) : (
          <Box
            sx={{
              width: '100%',
              height: 360,
              p: 1.5,
              borderRadius: 2,
              border: '1px solid',
              borderColor: 'divider',
              bgcolor: isDark ? alpha('#0f172a', 0.45) : alpha('#f8fafc', 0.8),
            }}
          >
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={chartData} margin={{ top: 10, right: 24, left: 4, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={alpha(muiTheme.palette.text.secondary, 0.16)} />
                <XAxis dataKey="time" tick={{ fontSize: 11 }} minTickGap={20} />
                <YAxis domain={yDomain as any} tick={{ fontSize: 11 }} width={68} />
                <RechartsTooltip
                  contentStyle={{
                    backgroundColor: muiTheme.palette.background.paper,
                    borderColor: muiTheme.palette.divider,
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="high"
                  stroke="none"
                  fill={alpha('#6366f1', 0.14)}
                  name="Bar High"
                />
                <Line type="monotone" dataKey="high" stroke={alpha('#10b981', 0.55)} strokeWidth={1} dot={false} name="High" />
                <Line type="monotone" dataKey="low" stroke={alpha('#ef4444', 0.55)} strokeWidth={1} dot={false} name="Low" />
                <Line type="monotone" dataKey="close" stroke="#6366f1" strokeWidth={2.2} dot={false} name="Close" />

                {trade?.entryPrice && (
                  <ReferenceLine
                    y={trade.entryPrice}
                    stroke="#3b82f6"
                    strokeWidth={1.75}
                    label={{ value: `Entry ${trade.entryPrice}`, position: 'insideTopRight', fill: '#3b82f6', fontSize: 11 }}
                  />
                )}
                {trade?.initialStopLoss && (
                  <ReferenceLine
                    y={trade.initialStopLoss}
                    stroke="#ef4444"
                    strokeDasharray="4 4"
                    strokeWidth={1.5}
                    label={{ value: `SL ${trade.initialStopLoss}`, position: 'insideBottomRight', fill: '#ef4444', fontSize: 11 }}
                  />
                )}
                {trade?.exitPrice && (
                  <ReferenceLine
                    y={trade.exitPrice}
                    stroke="#94a3b8"
                    strokeDasharray="3 3"
                    strokeWidth={1.5}
                    label={{ value: `Manual ${trade.exitPrice}`, position: 'insideTopLeft', fill: '#94a3b8', fontSize: 11 }}
                  />
                )}
                {(trade?.tranches || [])
                  .filter((tr) => typeof tr.price === 'number' && tr.price > 0)
                  .map((tr, idx) => (
                    <ReferenceLine
                      key={idx}
                      y={tr.price!}
                      stroke={tr.exitR >= 0 ? '#10b981' : '#f59e0b'}
                      strokeWidth={1.75}
                      label={{
                        value: `${tr.label} (${tr.price})`,
                        position: 'insideLeft',
                        fill: tr.exitR >= 0 ? '#10b981' : '#f59e0b',
                        fontSize: 10,
                      }}
                    />
                  ))}
              </ComposedChart>
            </ResponsiveContainer>
          </Box>
        )}

        {trade && (
          <Typography variant="caption" color="text.secondary" sx={{ fontFamily: 'monospace' }}>
            Formula Proof: {trade.formulaSummary}
          </Typography>
        )}
      </DialogContent>

      <DialogActions sx={{ px: 2.5, py: 1.25 }}>
        <Button onClick={onClose} variant="outlined" sx={{ textTransform: 'none', fontWeight: 800 }}>
          Close Chart
        </Button>
      </DialogActions>
    </Dialog>
  );
}
