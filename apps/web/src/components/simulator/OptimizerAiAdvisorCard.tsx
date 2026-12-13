import React, { useState } from 'react';
import {
  Alert,
  Box,
  Button,
  Card,
  CardContent,
  Chip,
  CircularProgress,
  Divider,
  Grid,
  Tooltip,
  Typography,
  useTheme as useMuiTheme,
  alpha,
} from '@mui/material';
import PsychologyRounded from '@mui/icons-material/PsychologyRounded';
import AutoAwesomeRounded from '@mui/icons-material/AutoAwesomeRounded';
import WarningAmberRounded from '@mui/icons-material/WarningAmberRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import VisibilityRounded from '@mui/icons-material/VisibilityRounded';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import type {
  IAutoExecutionAiAdvisorReport,
  IAutoExecutionOptimizerResult,
  IAutoExecutionSimulationInput,
} from '@tradevault/shared';
import { api } from '../../lib/api.js';
import { toast } from '../../context/ToastContext.js';

interface Props {
  optimizerResult: IAutoExecutionOptimizerResult;
  onDrillDown: (rules: IAutoExecutionSimulationInput, name: string) => void;
  onApply: (rules: IAutoExecutionSimulationInput, name: string) => void;
  applyingName?: string | null;
}

export function OptimizerAiAdvisorCard({
  optimizerResult,
  onDrillDown,
  onApply,
  applyingName,
}: Props) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';

  const [report, setReport] = useState<IAutoExecutionAiAdvisorReport | null>(null);
  const [loading, setLoading] = useState(false);

  const handleGenerate = async () => {
    if (loading) return;
    setLoading(true);
    try {
      const res = await api.autoExecution.aiAdvisor({ optimizerResult });
      setReport(res);
      toast.success(
        res.isAiGenerated
          ? `AI Quant Strategist report generated via ${res.modelUsed || 'AI'}`
          : 'Quant Execution Strategist report generated (Deterministic Engine)'
      );
    } catch (err: any) {
      toast.error(err?.message || 'Unable to generate AI Quant Advisor report.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card
      variant="outlined"
      sx={{
        borderRadius: 2.5,
        borderColor: alpha('#06b6d4', 0.45),
        bgcolor: alpha('#06b6d4', isDark ? 0.06 : 0.03),
      }}
    >
      <CardContent sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, flexWrap: 'wrap' }}>
            <PsychologyRounded sx={{ color: 'info.main', fontSize: 22 }} />
            <Typography variant="subtitle1" sx={{ fontWeight: 900 }}>
              AI Quant Execution Strategist
            </Typography>
            <Tooltip
              title="Analyzes all 190+ exact OHLC backtest results, detects early-BE choke leaks and giveback costs in exact currency, evaluates High-RR performance (1:5–1:15), and delivers an actionable live playbook strictly grounded in your Decimal.js numbers."
              arrow
            >
              <InfoOutlined sx={{ fontSize: 15, color: 'text.secondary', cursor: 'pointer' }} />
            </Tooltip>
            {report && (
              <Chip
                size="small"
                color={report.isAiGenerated ? 'info' : 'default'}
                label={report.modelUsed || (report.isAiGenerated ? 'AI Engine' : 'Deterministic Quant Engine')}
                sx={{ height: 20, fontSize: '0.66rem', fontWeight: 800 }}
              />
            )}
            {report && (
              <Chip
                size="small"
                color={
                  report.confidenceGrade === 'HIGH'
                    ? 'success'
                    : report.confidenceGrade === 'MODERATE'
                      ? 'warning'
                      : 'default'
                }
                variant="outlined"
                label={`Confidence: ${report.confidenceGrade.replace('_', ' ')}`}
                sx={{ height: 20, fontSize: '0.66rem', fontWeight: 800 }}
              />
            )}
          </Box>
          <Button
            size="small"
            variant="contained"
            color="info"
            disabled={loading}
            startIcon={loading ? <CircularProgress size={14} color="inherit" /> : <AutoAwesomeRounded />}
            onClick={handleGenerate}
            sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 2 }}
          >
            {loading ? 'Synthesizing Quant Audit...' : report ? 'Refresh AI Strategy Audit' : 'Generate AI Quant Audit'}
          </Button>
        </Box>

        {!report ? (
          <Typography variant="caption" color="text.secondary">
            Click <strong>Generate AI Quant Audit</strong> to have the AI Execution Strategist explain <em>why</em> the top settings won on your exact trades, quantify how much early BE or partial profit cuts cost you, and generate a 3-step live playbook for tomorrow.
          </Typography>
        ) : (
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            <Box
              sx={{
                p: 1.5,
                borderRadius: 2,
                bgcolor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(15,23,42,0.03)',
                border: '1px solid',
                borderColor: 'divider',
              }}
            >
              <Typography variant="subtitle2" sx={{ fontWeight: 900, color: 'info.main', mb: 0.5 }}>
                {report.headlineVerdict}
              </Typography>
              <Typography variant="body2" sx={{ fontSize: '0.82rem', mb: 0.75 }}>
                {report.executiveAnalysis}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>
                <strong>Why This Edge Fits Your Trades:</strong> {report.whyWinnerWorks}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
                <strong>High-RR (1:3–1:15) Verdict:</strong> {report.highRrVerdict}
              </Typography>
            </Box>

            {/* Quantified Execution Leaks */}
            {report.detectedLeaks.length > 0 && (
              <Grid container spacing={1.25}>
                {report.detectedLeaks.map((lk, idx) => (
                  <Grid key={idx} size={{ xs: 12, md: 4 }}>
                    <Box
                      sx={{
                        p: 1.35,
                        borderRadius: 2,
                        border: '1px solid',
                        borderColor:
                          lk.severity === 'HIGH'
                            ? alpha('#ef4444', 0.45)
                            : lk.severity === 'MEDIUM'
                              ? alpha('#f59e0b', 0.45)
                              : 'divider',
                        height: '100%',
                      }}
                    >
                      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 0.5, mb: 0.5 }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                          <WarningAmberRounded
                            sx={{
                              fontSize: 15,
                              color: lk.severity === 'HIGH' ? 'error.main' : lk.severity === 'MEDIUM' ? 'warning.main' : 'info.main',
                            }}
                          />
                          <Typography variant="caption" sx={{ fontWeight: 900 }}>
                            {lk.title}
                          </Typography>
                        </Box>
                      </Box>
                      <Chip
                        size="small"
                        label={lk.impactSummary}
                        color={lk.severity === 'HIGH' ? 'error' : lk.severity === 'MEDIUM' ? 'warning' : 'info'}
                        variant="outlined"
                        sx={{ height: 19, fontSize: '0.64rem', fontWeight: 800, mb: 0.75 }}
                      />
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: '0.7rem' }}>
                        {lk.explanation}
                      </Typography>
                    </Box>
                  </Grid>
                ))}
              </Grid>
            )}

            <Divider />

            {/* Actionable Tomorrow Playbook */}
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 1.5 }}>
              <Box sx={{ flex: 1, minWidth: 260 }}>
                <Typography variant="caption" sx={{ fontWeight: 900, textTransform: 'uppercase', display: 'block', mb: 0.5 }}>
                  Tomorrow&apos;s Live Execution Playbook
                </Typography>
                {report.tomorrowRules.map((rule, idx) => (
                  <Typography key={idx} variant="caption" sx={{ display: 'block', mb: 0.35, fontSize: '0.75rem' }}>
                    <strong>{idx + 1}.</strong> {rule}
                  </Typography>
                ))}
              </Box>
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignSelf: 'center' }}>
                <Button
                  size="small"
                  variant="outlined"
                  color="secondary"
                  startIcon={<VisibilityRounded />}
                  onClick={() => onDrillDown(report.recommendedRules, report.recommendedProfileName)}
                  sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 2 }}
                >
                  Drill Down Recommended
                </Button>
                <Button
                  size="small"
                  variant="contained"
                  color="success"
                  disabled={Boolean(applyingName)}
                  startIcon={<CheckCircleRounded />}
                  onClick={() => onApply(report.recommendedRules, report.recommendedProfileName)}
                  sx={{ textTransform: 'none', fontWeight: 800, borderRadius: 2 }}
                >
                  Apply Recommended Live
                </Button>
              </Box>
            </Box>

            {report.cautionNotes.length > 0 && (
              <Alert severity="warning" sx={{ borderRadius: 2, py: 0.25 }}>
                {report.cautionNotes.map((c, idx) => (
                  <Typography key={idx} variant="caption" sx={{ display: 'block' }}>
                    • {c}
                  </Typography>
                ))}
              </Alert>
            )}
          </Box>
        )}
      </CardContent>
    </Card>
  );
}
