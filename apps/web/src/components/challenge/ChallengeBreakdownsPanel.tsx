import React, { useState } from 'react';
import Box from '@mui/material/Box';
import Grid from '@mui/material/Grid';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import Chip from '@mui/material/Chip';
import Button from '@mui/material/Button';
import Table from '@mui/material/Table';
import TableHead from '@mui/material/TableHead';
import TableBody from '@mui/material/TableBody';
import TableRow from '@mui/material/TableRow';
import TableCell from '@mui/material/TableCell';
import TableContainer from '@mui/material/TableContainer';
import LinearProgress from '@mui/material/LinearProgress';
import ToggleButton from '@mui/material/ToggleButton';
import ToggleButtonGroup from '@mui/material/ToggleButtonGroup';
import { alpha, useTheme } from '@mui/material/styles';

import {
  IDisciplineChallenge,
  IDisciplineCurrencyBucket,
  IDisciplineDimensionBreakdown,
} from '@tradevault/shared';

function fmtCurrency(amount: number, currency: string): string {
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

function renderCurrencyChips(buckets: IDisciplineCurrencyBucket[]) {
  if (!buckets || buckets.length === 0) return '—';
  return (
    <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap' }}>
      {buckets.map((b) => (
        <Chip
          key={b.currency}
          size="small"
          label={fmtCurrency(b.netPnL, b.currency)}
          sx={{
            height: 20,
            fontSize: '0.68rem',
            fontFamily: 'monospace',
            fontWeight: 700,
            bgcolor: alpha(b.netPnL >= 0 ? '#10B981' : '#EF4444', 0.14),
            color: b.netPnL >= 0 ? '#10B981' : '#EF4444',
          }}
        />
      ))}
    </Box>
  );
}

interface Props {
  challenge: IDisciplineChallenge;
  onSelectAccountFilter?: (accountId: string | null) => void;
  showAccountsOnly?: boolean;
}

export function ChallengeBreakdownsPanel({
  challenge,
  onSelectAccountFilter,
  showAccountsOnly = false,
}: Props) {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';
  const [dimTab, setDimTab] = useState<'SYMBOL' | 'STRATEGY' | 'SESSION'>('SYMBOL');

  const { analytics, metrics } = challenge;

  const accountSection = (
    <Paper elevation={0} sx={{ p: 2.5, borderRadius: 3, border: '1px solid', borderColor: 'divider' }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1, mb: 2 }}>
        <Box>
          <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
            Per-Account Performance &amp; Discipline Breakdown
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Every account stays in its native currency (zero cross-currency mixing). Click any account to slice the entire challenge.
          </Typography>
        </Box>
        {challenge.activeAccountFilterId && onSelectAccountFilter && (
          <Button
            size="small"
            variant="outlined"
            onClick={() => onSelectAccountFilter(null)}
            sx={{ textTransform: 'none', fontWeight: 700 }}
          >
            Show All Challenge Accounts
          </Button>
        )}
      </Box>

      {analytics.byAccount.length === 0 ? (
        <Typography variant="body2" color="text.secondary" sx={{ py: 3, textAlign: 'center' }}>
          No account trades recorded in this challenge yet.
        </Typography>
      ) : (
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontWeight: 800 }}>Account</TableCell>
                <TableCell align="right" sx={{ fontWeight: 800 }}>Trades</TableCell>
                <TableCell align="right" sx={{ fontWeight: 800 }}>Discipline</TableCell>
                <TableCell align="right" sx={{ fontWeight: 800 }}>Clean %</TableCell>
                <TableCell align="right" sx={{ fontWeight: 800 }}>Win %</TableCell>
                <TableCell align="right" sx={{ fontWeight: 800 }}>Total R</TableCell>
                <TableCell align="right" sx={{ fontWeight: 800 }}>PF</TableCell>
                <TableCell align="right" sx={{ fontWeight: 800 }}>Net P&amp;L</TableCell>
                {onSelectAccountFilter && <TableCell align="right" sx={{ fontWeight: 800 }}>Drill</TableCell>}
              </TableRow>
            </TableHead>
            <TableBody>
              {analytics.byAccount.map((acc) => {
                const isSelected = challenge.activeAccountFilterId === acc.accountId;
                return (
                  <TableRow
                    key={acc.accountId}
                    hover
                    sx={{
                      bgcolor: isSelected ? alpha('#10B981', isDark ? 0.1 : 0.06) : 'transparent',
                    }}
                  >
                    <TableCell>
                      <Typography variant="body2" sx={{ fontWeight: 800 }}>
                        {acc.accountName}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {acc.broker || 'Account'} · {acc.currency}
                      </Typography>
                    </TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'monospace', fontWeight: 700 }}>
                      {acc.tradeCount}
                      {acc.openCount > 0 ? ` (+${acc.openCount} open)` : ''}
                    </TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'monospace', fontWeight: 800 }}>
                      {acc.avgDisciplineScore}%
                    </TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'monospace' }}>
                      {acc.cleanRate}%
                    </TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'monospace' }}>
                      {acc.winRate}%
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        fontFamily: 'monospace',
                        fontWeight: 800,
                        color: acc.totalR >= 0 ? '#10B981' : '#EF4444',
                      }}
                    >
                      {acc.totalR >= 0 ? '+' : ''}
                      {acc.totalR}R
                    </TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'monospace' }}>
                      {acc.profitFactor >= 999 ? '∞' : acc.profitFactor.toFixed(2)}
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        fontFamily: 'monospace',
                        fontWeight: 800,
                        color: acc.netPnL >= 0 ? '#10B981' : '#EF4444',
                      }}
                    >
                      {fmtCurrency(acc.netPnL, acc.currency)}
                    </TableCell>
                    {onSelectAccountFilter && (
                      <TableCell align="right">
                        <Button
                          size="small"
                          variant={isSelected ? 'contained' : 'outlined'}
                          color="success"
                          onClick={() =>
                            onSelectAccountFilter(isSelected ? null : acc.accountId)
                          }
                          sx={{ textTransform: 'none', fontWeight: 700, fontSize: '0.7rem' }}
                        >
                          {isSelected ? 'Active' : 'Filter'}
                        </Button>
                      </TableCell>
                    )}
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </TableContainer>
      )}
    </Paper>
  );

  if (showAccountsOnly) {
    return accountSection;
  }

  const activeDimRows: IDisciplineDimensionBreakdown[] =
    dimTab === 'SYMBOL'
      ? analytics.bySymbol
      : dimTab === 'STRATEGY'
      ? analytics.byStrategy
      : analytics.bySession;

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2.5 }}>
      {accountSection}

      {/* RULE LEAK COST ATTRIBUTION */}
      <Paper elevation={0} sx={{ p: 2.5, borderRadius: 3, border: '1px solid', borderColor: 'divider' }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 0.5 }}>
          Rule-by-Rule Leak Cost Attribution
        </Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>
          See adherence %, win rate when followed vs. broken, and exact R &amp; per-currency P&amp;L cost of every custom rule.
        </Typography>

        {metrics.ruleAdherence.length === 0 ? (
          <Typography variant="body2" color="text.secondary">
            Add rules in the Rules &amp; Prep tab to measure rule-by-rule attribution.
          </Typography>
        ) : (
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell sx={{ fontWeight: 800 }}>Rule</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 800 }}>Adherence</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 800 }}>Pass / Fail</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 800 }}>WR Followed</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 800 }}>WR Broken</TableCell>
                  <TableCell align="right" sx={{ fontWeight: 800 }}>R When Broken</TableCell>
                  <TableCell sx={{ fontWeight: 800 }}>P&amp;L When Broken</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {metrics.ruleAdherence.map((rule) => (
                  <TableRow key={rule.key} hover>
                    <TableCell sx={{ minWidth: 220 }}>
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>
                        {rule.label}
                      </Typography>
                      <LinearProgress
                        variant="determinate"
                        value={rule.totalEvaluated > 0 ? rule.adherencePercent : 0}
                        color={
                          rule.failed === 0
                            ? 'success'
                            : rule.adherencePercent >= 75
                            ? 'warning'
                            : 'error'
                        }
                        sx={{ height: 5, borderRadius: 3, mt: 0.5, maxWidth: 200 }}
                      />
                    </TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'monospace', fontWeight: 800 }}>
                      {rule.totalEvaluated > 0 ? `${rule.adherencePercent}%` : '—'}
                    </TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'monospace' }}>
                      {rule.passed}P / {rule.failed}F{rule.pending > 0 ? ` / ${rule.pending}⏳` : ''}
                    </TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'monospace', color: '#10B981', fontWeight: 700 }}>
                      {rule.passed > 0 ? `${rule.winRateWhenFollowed}%` : '—'}
                    </TableCell>
                    <TableCell align="right" sx={{ fontFamily: 'monospace', color: '#EF4444', fontWeight: 700 }}>
                      {rule.failed > 0 ? `${rule.winRateWhenBroken}%` : '—'}
                    </TableCell>
                    <TableCell
                      align="right"
                      sx={{
                        fontFamily: 'monospace',
                        fontWeight: 800,
                        color: rule.totalRWhenBroken < 0 ? '#EF4444' : 'text.secondary',
                      }}
                    >
                      {rule.failed > 0
                        ? `${rule.totalRWhenBroken >= 0 ? '+' : ''}${rule.totalRWhenBroken}R`
                        : '—'}
                    </TableCell>
                    <TableCell>{renderCurrencyChips(rule.byCurrencyPnLWhenBroken)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
      </Paper>

      {/* EMOTION ANALYTICS + SYMBOL/STRATEGY/SESSION */}
      <Grid container spacing={2.5}>
        <Grid size={{ xs: 12, lg: 6 }}>
          <Paper elevation={0} sx={{ p: 2.5, borderRadius: 3, border: '1px solid', borderColor: 'divider', height: '100%' }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 0.5 }}>
              Psychology &amp; Emotion Breakdown
            </Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1.5 }}>
              Identify which emotional states yield clean execution vs. rule leaks.
            </Typography>
            {analytics.byEmotion.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ py: 3 }}>
                No closed trades yet.
              </Typography>
            ) : (
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 800 }}>Emotion</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 800 }}>N</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 800 }}>WR</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 800 }}>Avg R</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 800 }}>Leak %</TableCell>
                      <TableCell sx={{ fontWeight: 800 }}>P&amp;L</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {analytics.byEmotion.map((row) => (
                      <TableRow key={row.emotion} hover>
                        <TableCell sx={{ fontWeight: 700 }}>{row.emotion.replace(/_/g, ' ')}</TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'monospace' }}>{row.count}</TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'monospace' }}>{row.winRate}%</TableCell>
                        <TableCell
                          align="right"
                          sx={{
                            fontFamily: 'monospace',
                            fontWeight: 700,
                            color: row.avgR >= 0 ? '#10B981' : '#EF4444',
                          }}
                        >
                          {row.avgR >= 0 ? '+' : ''}
                          {row.avgR}R
                        </TableCell>
                        <TableCell
                          align="right"
                          sx={{
                            fontFamily: 'monospace',
                            color: row.ruleBreakRate > 30 ? '#EF4444' : 'text.secondary',
                          }}
                        >
                          {row.ruleBreakRate}%
                        </TableCell>
                        <TableCell>{renderCurrencyChips(row.byCurrencyPnL)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Paper>
        </Grid>

        <Grid size={{ xs: 12, lg: 6 }}>
          <Paper elevation={0} sx={{ p: 2.5, borderRadius: 3, border: '1px solid', borderColor: 'divider', height: '100%' }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1, mb: 1.5 }}>
              <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
                Symbol / Strategy / Session
              </Typography>
              <ToggleButtonGroup
                exclusive
                size="small"
                value={dimTab}
                onChange={(_, val) => val && setDimTab(val)}
              >
                <ToggleButton value="SYMBOL" sx={{ textTransform: 'none', fontWeight: 700, px: 1.25 }}>
                  Symbol
                </ToggleButton>
                <ToggleButton value="STRATEGY" sx={{ textTransform: 'none', fontWeight: 700, px: 1.25 }}>
                  Strategy
                </ToggleButton>
                <ToggleButton value="SESSION" sx={{ textTransform: 'none', fontWeight: 700, px: 1.25 }}>
                  Session
                </ToggleButton>
              </ToggleButtonGroup>
            </Box>

            {activeDimRows.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ py: 3 }}>
                No closed trades yet.
              </Typography>
            ) : (
              <TableContainer>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ fontWeight: 800 }}>{dimTab}</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 800 }}>N</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 800 }}>Disc %</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 800 }}>WR</TableCell>
                      <TableCell align="right" sx={{ fontWeight: 800 }}>Total R</TableCell>
                      <TableCell sx={{ fontWeight: 800 }}>P&amp;L</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {activeDimRows.map((row) => (
                      <TableRow key={row.key} hover>
                        <TableCell sx={{ fontWeight: 700 }}>{row.label}</TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'monospace' }}>{row.count}</TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'monospace', fontWeight: 700 }}>
                          {row.avgDisciplineScore}%
                        </TableCell>
                        <TableCell align="right" sx={{ fontFamily: 'monospace' }}>{row.winRate}%</TableCell>
                        <TableCell
                          align="right"
                          sx={{
                            fontFamily: 'monospace',
                            fontWeight: 700,
                            color: row.totalR >= 0 ? '#10B981' : '#EF4444',
                          }}
                        >
                          {row.totalR >= 0 ? '+' : ''}
                          {row.totalR}R
                        </TableCell>
                        <TableCell>{renderCurrencyChips(row.byCurrencyPnL)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Paper>
        </Grid>
      </Grid>

      {/* EXECUTION QUALITY + PROCESS MATRIX + PER-CURRENCY CLEAN VS BROKEN */}
      <Grid container spacing={2.5}>
        <Grid size={{ xs: 12, md: 4 }}>
          <Paper elevation={0} sx={{ p: 2.5, borderRadius: 3, border: '1px solid', borderColor: 'divider', height: '100%' }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 1.5 }}>
              Execution Quality (MFE / MAE)
            </Typography>
            {analytics.excursionSummary.trackedCount === 0 ? (
              <Typography variant="body2" color="text.secondary">
                No excursion snapshots computed for trades in this challenge yet.
              </Typography>
            ) : (
              <Grid container spacing={1.25}>
                <Grid size={{ xs: 6 }}>
                  <Box sx={{ p: 1.25, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                    <Typography variant="caption" color="text.secondary">Avg Peak MFE</Typography>
                    <Typography variant="h6" sx={{ fontWeight: 800, fontFamily: 'monospace', color: '#10B981' }}>
                      +{analytics.excursionSummary.avgMfeR}R
                    </Typography>
                  </Box>
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <Box sx={{ p: 1.25, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                    <Typography variant="caption" color="text.secondary">Avg Peak MAE</Typography>
                    <Typography variant="h6" sx={{ fontWeight: 800, fontFamily: 'monospace', color: '#EF4444' }}>
                      -{analytics.excursionSummary.avgMaeR}R
                    </Typography>
                  </Box>
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <Box sx={{ p: 1.25, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                    <Typography variant="caption" color="text.secondary">Exit Efficiency</Typography>
                    <Typography variant="h6" sx={{ fontWeight: 800, fontFamily: 'monospace' }}>
                      {analytics.excursionSummary.avgExitEfficiencyPercent}%
                    </Typography>
                  </Box>
                </Grid>
                <Grid size={{ xs: 6 }}>
                  <Box sx={{ p: 1.25, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                    <Typography variant="caption" color="text.secondary">Round-Trip Losses</Typography>
                    <Typography
                      variant="h6"
                      sx={{
                        fontWeight: 800,
                        fontFamily: 'monospace',
                        color: analytics.excursionSummary.roundTripGivebackCount > 0 ? '#EF4444' : '#10B981',
                      }}
                    >
                      {analytics.excursionSummary.roundTripGivebackCount}
                    </Typography>
                  </Box>
                </Grid>
              </Grid>
            )}
          </Paper>
        </Grid>

        <Grid size={{ xs: 12, md: 4 }}>
          <Paper elevation={0} sx={{ p: 2.5, borderRadius: 3, border: '1px solid', borderColor: 'divider', height: '100%' }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 1.5 }}>
              Process vs. Outcome Matrix
            </Typography>
            <Grid container spacing={1}>
              <Grid size={{ xs: 6 }}>
                <Box sx={{ p: 1.25, borderRadius: 2, bgcolor: alpha('#10B981', 0.12) }}>
                  <Typography variant="caption" sx={{ fontWeight: 800, color: '#10B981' }}>TEXTBOOK WIN</Typography>
                  <Typography variant="h5" sx={{ fontWeight: 800, fontFamily: 'monospace' }}>
                    {metrics.processVsOutcomeMatrix.disciplinedWin}
                  </Typography>
                </Box>
              </Grid>
              <Grid size={{ xs: 6 }}>
                <Box sx={{ p: 1.25, borderRadius: 2, bgcolor: alpha('#38BDF8', 0.12) }}>
                  <Typography variant="caption" sx={{ fontWeight: 800, color: '#38BDF8' }}>GOOD LOSS</Typography>
                  <Typography variant="h5" sx={{ fontWeight: 800, fontFamily: 'monospace' }}>
                    {metrics.processVsOutcomeMatrix.disciplinedLoss}
                  </Typography>
                </Box>
              </Grid>
              <Grid size={{ xs: 6 }}>
                <Box sx={{ p: 1.25, borderRadius: 2, bgcolor: alpha('#F59E0B', 0.12) }}>
                  <Typography variant="caption" sx={{ fontWeight: 800, color: '#F59E0B' }}>DANGEROUS WIN</Typography>
                  <Typography variant="h5" sx={{ fontWeight: 800, fontFamily: 'monospace' }}>
                    {metrics.processVsOutcomeMatrix.indisciplinedWin}
                  </Typography>
                </Box>
              </Grid>
              <Grid size={{ xs: 6 }}>
                <Box sx={{ p: 1.25, borderRadius: 2, bgcolor: alpha('#EF4444', 0.12) }}>
                  <Typography variant="caption" sx={{ fontWeight: 800, color: '#EF4444' }}>DISCIPLINE LEAK</Typography>
                  <Typography variant="h5" sx={{ fontWeight: 800, fontFamily: 'monospace' }}>
                    {metrics.processVsOutcomeMatrix.indisciplinedLoss}
                  </Typography>
                </Box>
              </Grid>
            </Grid>
          </Paper>
        </Grid>

        <Grid size={{ xs: 12, md: 4 }}>
          <Paper elevation={0} sx={{ p: 2.5, borderRadius: 3, border: '1px solid', borderColor: 'divider', height: '100%' }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 1.5 }}>
              Clean vs. Broken Edge (By Currency)
            </Typography>
            {metrics.byCurrencyComparison.length === 0 ? (
              <Typography variant="body2" color="text.secondary">
                No closed trades yet.
              </Typography>
            ) : (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.25 }}>
                {metrics.byCurrencyComparison.map((row) => (
                  <Box
                    key={row.currency}
                    sx={{
                      p: 1.25,
                      borderRadius: 2,
                      border: '1px solid',
                      borderColor: 'divider',
                    }}
                  >
                    <Typography variant="caption" sx={{ fontWeight: 800, fontFamily: 'monospace', color: 'text.secondary' }}>
                      {row.currency}
                    </Typography>
                    <Grid container spacing={1} sx={{ mt: 0.25 }}>
                      <Grid size={{ xs: 6 }}>
                        <Typography variant="caption" sx={{ color: '#10B981', fontWeight: 700, display: 'block' }}>
                          Clean ({row.cleanTrades.count} · {row.cleanTrades.winRate}%)
                        </Typography>
                        <Typography variant="subtitle2" sx={{ fontWeight: 800, fontFamily: 'monospace' }}>
                          {fmtCurrency(row.cleanTrades.netPnL, row.currency)}
                        </Typography>
                      </Grid>
                      <Grid size={{ xs: 6 }}>
                        <Typography variant="caption" sx={{ color: '#EF4444', fontWeight: 700, display: 'block' }}>
                          Broken ({row.brokenTrades.count} · {row.brokenTrades.winRate}%)
                        </Typography>
                        <Typography variant="subtitle2" sx={{ fontWeight: 800, fontFamily: 'monospace' }}>
                          {fmtCurrency(row.brokenTrades.netPnL, row.currency)}
                        </Typography>
                      </Grid>
                    </Grid>
                  </Box>
                ))}
              </Box>
            )}
          </Paper>
        </Grid>
      </Grid>
    </Box>
  );
}
