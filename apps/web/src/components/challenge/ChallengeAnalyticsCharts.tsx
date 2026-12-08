import React from 'react';
import Box from '@mui/material/Box';
import Grid from '@mui/material/Grid';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import Chip from '@mui/material/Chip';
import { useTheme } from '@mui/material/styles';
import {
  ResponsiveContainer,
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip as RechartsTooltip,
  Legend,
  ReferenceLine,
} from 'recharts';
import { IDisciplineChallenge } from '@tradevault/shared';

interface CyclePoint {
  id: string;
  cycleNumber: number;
  label: string;
  overallDisciplineScore: number;
  cleanExecutionRate: number;
  totalR: number;
}

interface Props {
  challenge: IDisciplineChallenge;
  cycleHistory?: CyclePoint[];
}

export function ChallengeAnalyticsCharts({ challenge, cycleHistory = [] }: Props) {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';
  const gridStroke = isDark ? 'rgba(148,163,184,0.14)' : 'rgba(15,23,42,0.08)';
  const axisTick = { fontSize: 11, fill: isDark ? '#94A3B8' : '#475569' };

  const { analytics } = challenge;
  const rData = analytics.equityAndRCurve.map((pt) => ({
    name: `#${pt.slotNumber}`,
    actualR: pt.cumulativeR,
    disciplinedR: pt.disciplinedCumulativeR,
    symbol: pt.symbol,
    accountName: pt.accountName,
  }));

  return (
    <Grid container spacing={2.5}>
      <Grid size={{ xs: 12, lg: 8 }}>
        <Paper elevation={0} sx={{ p: 2.5, borderRadius: 3, border: '1px solid', borderColor: 'divider' }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1, mb: 2 }}>
            <Box>
              <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                Cumulative R vs. 100%-Disciplined Counterfactual
              </Typography>
              <Typography variant="caption" color="text.secondary">
                Compare actual R progression against what your curve looks like when rule-breaking trades are removed.
              </Typography>
            </Box>
            <Box sx={{ display: 'flex', gap: 0.75, flexWrap: 'wrap' }}>
              <Chip
                size="small"
                label={`Actual: ${analytics.totalR >= 0 ? '+' : ''}${analytics.totalR}R`}
                variant="outlined"
                sx={{ fontFamily: 'monospace', fontWeight: 800 }}
              />
              <Chip
                size="small"
                color="success"
                label={`Disciplined Only: ${analytics.disciplinedTotalR >= 0 ? '+' : ''}${analytics.disciplinedTotalR}R`}
                sx={{ fontFamily: 'monospace', fontWeight: 800 }}
              />
            </Box>
          </Box>

          {rData.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ py: 6, textAlign: 'center' }}>
              Close or attach trades to plot your Cumulative R and Disciplined Counterfactual curves.
            </Typography>
          ) : (
            <Box sx={{ width: '100%', height: 270 }}>
              <ResponsiveContainer>
                <LineChart data={rData} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                  <XAxis dataKey="name" tick={axisTick} />
                  <YAxis tick={axisTick} unit="R" />
                  <ReferenceLine y={0} stroke={gridStroke} />
                  <RechartsTooltip
                    contentStyle={{
                      backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
                      border: `1px solid ${isDark ? '#334155' : '#CBD5E1'}`,
                      borderRadius: 10,
                      fontSize: 12,
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line
                    type="monotone"
                    dataKey="actualR"
                    name="Actual Cumulative R"
                    stroke="#38BDF8"
                    strokeWidth={2.5}
                    dot={{ r: 3 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="disciplinedR"
                    name="100% Disciplined Only (R)"
                    stroke="#10B981"
                    strokeWidth={2.5}
                    strokeDasharray="5 3"
                    dot={{ r: 3 }}
                  />
                </LineChart>
              </ResponsiveContainer>
            </Box>
          )}
        </Paper>
      </Grid>

      <Grid size={{ xs: 12, lg: 4 }}>
        <Paper elevation={0} sx={{ p: 2.5, borderRadius: 3, border: '1px solid', borderColor: 'divider', height: '100%' }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
            Block Fatigue Trend
          </Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>
            Does discipline hold steady or slip later in the trade sequence?
          </Typography>

          {analytics.fatigueSegments.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ py: 6, textAlign: 'center' }}>
              Complete at least 2 trades to compare early vs. late block discipline.
            </Typography>
          ) : (
            <Box sx={{ width: '100%', height: 270 }}>
              <ResponsiveContainer>
                <BarChart data={analytics.fatigueSegments} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                  <XAxis dataKey="label" tick={axisTick} />
                  <YAxis tick={axisTick} domain={[0, 100]} unit="%" />
                  <RechartsTooltip
                    contentStyle={{
                      backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
                      border: `1px solid ${isDark ? '#334155' : '#CBD5E1'}`,
                      borderRadius: 10,
                      fontSize: 12,
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="avgDisciplineScore" name="Discipline %" fill="#10B981" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="cleanRate" name="Clean Rate %" fill="#38BDF8" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </Box>
          )}
        </Paper>
      </Grid>

      {cycleHistory.length > 1 && (
        <Grid size={{ xs: 12 }}>
          <Paper elevation={0} sx={{ p: 2.5, borderRadius: 3, border: '1px solid', borderColor: 'divider' }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
              Cycle-over-Cycle Progression
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>
              Track how Discipline Score % and Clean Execution Rate improve across successive challenge blocks.
            </Typography>
            <Box sx={{ width: '100%', height: 210 }}>
              <ResponsiveContainer>
                <LineChart data={cycleHistory} margin={{ top: 8, right: 16, left: -12, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
                  <XAxis dataKey="label" tick={axisTick} />
                  <YAxis tick={axisTick} domain={[0, 100]} unit="%" />
                  <RechartsTooltip
                    contentStyle={{
                      backgroundColor: isDark ? '#0F172A' : '#FFFFFF',
                      border: `1px solid ${isDark ? '#334155' : '#CBD5E1'}`,
                      borderRadius: 10,
                      fontSize: 12,
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Line type="monotone" dataKey="overallDisciplineScore" name="Discipline Score %" stroke="#10B981" strokeWidth={2.5} />
                  <Line type="monotone" dataKey="cleanExecutionRate" name="Clean Rate %" stroke="#F59E0B" strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </Box>
          </Paper>
        </Grid>
      )}
    </Grid>
  );
}
