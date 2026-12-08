import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Box,
  Card,
  CardContent,
  Typography,
  Button,
  IconButton,
  Chip,
  useTheme as useMuiTheme,
  alpha,
} from '@mui/material';
import CloseRounded from '@mui/icons-material/CloseRounded';
import ArrowForwardRounded from '@mui/icons-material/ArrowForwardRounded';
import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import TourRounded from '@mui/icons-material/TourRounded';

export const PRODUCT_TOUR_COMPLETED_KEY = 'setupmint_product_tour_completed_v1';

export interface InteractiveProductTourProps {
  open: boolean;
  onClose: () => void;
}

interface TourStepDef {
  id: string;
  target: string; // matches [data-tour="<target>"]
  badge: string;
  title: string;
  description: string;
  proTip?: string;
}

const TOUR_STEPS: TourStepDef[] = [
  {
    id: 'account-scope',
    target: 'account-scope',
    badge: '1 of 6 • Account Scope',
    title: 'One Switcher Controls Everything',
    description:
      'Switch between individual brokers, prop firm challenges, or All Accounts. SetupMint automatically adapts currencies, fee models, trading sessions, and live execution controls to match.',
    proTip: 'Never mixes INR and USD totals—multi-currency scopes display clean per-currency breakdowns.',
  },
  {
    id: 'log-trade',
    target: 'log-trade',
    badge: '2 of 6 • Trade Capture',
    title: 'Log a Trade in 10 Seconds (or Import History)',
    description:
      'Click here anytime to log an open or closed trade with automatic P&L, statutory/commission fees, and R-multiples. Already have trade history? Open Reports to import broker CSVs or PDF statements.',
    proTip: 'Connected MT5 or FYERS accounts sync trades automatically with zero manual typing.',
  },
  {
    id: 'checklist',
    target: 'checklist-btn',
    badge: '3 of 6 • Discipline Gate',
    title: '3-Layer Pre-Trade Go/No-Go Checklist',
    description:
      'Before entering a trade, verify Auto-Guards (daily loss buffer, revenge cooldown, red-folder news, R:R), your Personal Global Rules, and Strategy Playbook conditions in one click.',
    proTip: 'Also works directly inside Telegram via /checklist before placing live orders.',
  },
  {
    id: 'copilot',
    target: 'copilot-btn',
    badge: '4 of 6 • AI Quant Partner',
    title: 'Ask SetupMint Copilot (⌘J)',
    description:
      'Press ⌘J from any screen to ask plain-English questions directly against your trade ledger—like your best session, cost of FOMO/revenge mistakes, or top-performing setup variants.',
    proTip: 'Works with your free Google Gemini API key or 100% offline local Ollama.',
  },
  {
    id: 'workflow-loop',
    target: 'nav-loop',
    badge: '5 of 6 • Daily → Weekly Loop',
    title: 'How Your Trading Workflow Connects',
    description:
      'Follow the 4-step institutional loop: Capture executions in Trades → record quick debriefs in Voice Vault & Journal Calendar → lock next week’s Focus Rule in Weekly Review → refine edge in Analytics & Strategy Playbook.',
    proTip: 'Every metric card across Dashboard & Analytics is clickable to drill straight into the underlying trades.',
  },
  {
    id: 'feature-guide',
    target: 'feature-guide',
    badge: '6 of 6 • Help Anytime',
    title: 'Search Features, Shortcuts & Re-Run Setup',
    description:
      'Click this compass icon anytime to browse all capabilities, re-launch the 60-Second Setup Wizard, or replay this tour. Press ⌘K for instant command-palette navigation.',
    proTip: 'Hover or click any (?) icon next to a metric for exact mathematical formulas and trader tips.',
  },
];

interface TargetRect {
  top: number;
  left: number;
  width: number;
  height: number;
}

function findVisibleTargetRect(targetKey: string): TargetRect | null {
  if (typeof document === 'undefined') return null;
  const nodes = Array.from(document.querySelectorAll(`[data-tour="${targetKey}"]`));
  for (const el of nodes) {
    const rect = el.getBoundingClientRect();
    if (rect.width > 4 && rect.height > 4) {
      return {
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      };
    }
  }
  return null;
}

export function InteractiveProductTour({ open, onClose }: InteractiveProductTourProps) {
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState<TargetRect | null>(null);
  const [viewport, setViewport] = useState({
    w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    h: typeof window !== 'undefined' ? window.innerHeight : 800,
  });

  const currentStep = TOUR_STEPS[stepIdx] || TOUR_STEPS[0];

  const measure = useCallback(() => {
    if (!open) return;
    setViewport({ w: window.innerWidth, h: window.innerHeight });
    const found = findVisibleTargetRect(currentStep.target);
    setRect(found);
  }, [open, currentStep.target]);

  useEffect(() => {
    if (!open) return;
    setStepIdx(0);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    measure();
    const t = window.setTimeout(measure, 80);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open, stepIdx, measure]);

  const finishTour = useCallback(() => {
    try {
      localStorage.setItem(PRODUCT_TOUR_COMPLETED_KEY, 'true');
    } catch {
      // ignore
    }
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        finishTour();
      } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
        e.preventDefault();
        if (stepIdx < TOUR_STEPS.length - 1) setStepIdx((s) => s + 1);
        else finishTour();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (stepIdx > 0) setStepIdx((s) => s - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, stepIdx, finishTour]);

  if (!open || typeof document === 'undefined') return null;

  const pad = 6;
  const cardWidth = Math.min(380, viewport.w - 32);
  const estimatedCardHeight = 260;

  // Smart positioning relative to spotlight rect
  let cardTop = Math.max(16, (viewport.h - estimatedCardHeight) / 2);
  let cardLeft = Math.max(16, (viewport.w - cardWidth) / 2);

  if (rect) {
    const spaceBelow = viewport.h - (rect.top + rect.height);
    const spaceRight = viewport.w - (rect.left + rect.width);

    if (rect.height > viewport.h * 0.4 && spaceRight >= cardWidth + 28) {
      // Tall element (like sidebar nav list): place cleanly to its right
      cardLeft = rect.left + rect.width + 20;
      cardTop = Math.min(Math.max(24, rect.top + 32), viewport.h - estimatedCardHeight - 24);
    } else if (spaceBelow >= estimatedCardHeight + 24) {
      // Place directly underneath
      cardTop = rect.top + rect.height + 16;
      cardLeft = Math.min(Math.max(16, rect.left), viewport.w - cardWidth - 16);
    } else if (rect.top >= estimatedCardHeight + 24) {
      // Place directly above
      cardTop = rect.top - estimatedCardHeight - 16;
      cardLeft = Math.min(Math.max(16, rect.left), viewport.w - cardWidth - 16);
    } else if (spaceRight >= cardWidth + 28) {
      cardLeft = rect.left + rect.width + 16;
      cardTop = Math.min(Math.max(16, rect.top), viewport.h - estimatedCardHeight - 16);
    }
  }

  return createPortal(
    <Box
      role="dialog"
      aria-modal="true"
      aria-label="SetupMint Interactive Tour"
      sx={{
        position: 'fixed',
        inset: 0,
        zIndex: 2000,
      }}
    >
      {/* Click-blocker backdrop */}
      <Box
        onClick={finishTour}
        sx={{
          position: 'fixed',
          inset: 0,
          bgcolor: rect ? 'transparent' : 'rgba(2, 6, 23, 0.72)',
          cursor: 'pointer',
        }}
      />

      {/* Glowing spotlight cutout around live target */}
      {rect && (
        <Box
          sx={{
            position: 'fixed',
            top: Math.max(4, rect.top - pad),
            left: Math.max(4, rect.left - pad),
            width: Math.min(rect.width + pad * 2, viewport.w - 8),
            height: Math.min(rect.height + pad * 2, viewport.h - 8),
            borderRadius: 2.5,
            border: `2px solid ${muiTheme.palette.primary.main}`,
            boxShadow: `0 0 0 9999px rgba(2, 6, 23, 0.74), 0 0 24px ${alpha(muiTheme.palette.primary.main, 0.55)}`,
            pointerEvents: 'none',
            transition: 'all 0.25s cubic-bezier(0.22, 1, 0.36, 1)',
            zIndex: 2001,
          }}
        />
      )}

      {/* Floating Tour Card */}
      <Card
        elevation={16}
        sx={{
          position: 'fixed',
          top: cardTop,
          left: cardLeft,
          width: cardWidth,
          borderRadius: 3,
          border: `1px solid ${alpha(muiTheme.palette.primary.main, 0.45)}`,
          bgcolor: isDark ? '#0f172a' : '#ffffff',
          zIndex: 2002,
          transition: 'top 0.25s ease, left 0.25s ease',
        }}
      >
        <CardContent sx={{ p: 2.25, '&:last-child': { pb: 2.25 } }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
            <Chip
              icon={<TourRounded sx={{ fontSize: '14px !important' }} />}
              label={currentStep.badge}
              size="small"
              color="primary"
              variant="outlined"
              sx={{ height: 22, fontWeight: 700, fontSize: '0.68rem' }}
            />
            <IconButton size="small" onClick={finishTour} aria-label="Close tour">
              <CloseRounded fontSize="small" />
            </IconButton>
          </Box>

          <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 0.75, lineHeight: 1.25 }}>
            {currentStep.title}
          </Typography>

          <Typography variant="body2" color="text.secondary" sx={{ fontSize: '0.82rem', lineHeight: 1.55, mb: 1.5 }}>
            {currentStep.description}
          </Typography>

          {currentStep.proTip && (
            <Box
              sx={{
                p: 1.15,
                mb: 1.75,
                borderRadius: 1.5,
                bgcolor: alpha(muiTheme.palette.primary.main, isDark ? 0.1 : 0.06),
                border: `1px solid ${alpha(muiTheme.palette.primary.main, 0.25)}`,
              }}
            >
              <Typography variant="caption" sx={{ display: 'block', lineHeight: 1.45, color: 'text.primary' }}>
                <strong>Pro tip:</strong> {currentStep.proTip}
              </Typography>
            </Box>
          )}

          {/* Step Dots + Controls */}
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 1 }}>
            <Box sx={{ display: 'flex', gap: 0.6 }}>
              {TOUR_STEPS.map((s, idx) => (
                <Box
                  key={s.id}
                  onClick={() => setStepIdx(idx)}
                  sx={{
                    width: idx === stepIdx ? 18 : 7,
                    height: 7,
                    borderRadius: 4,
                    cursor: 'pointer',
                    bgcolor: idx === stepIdx ? 'primary.main' : alpha(muiTheme.palette.text.secondary, 0.3),
                    transition: 'all 0.2s ease',
                  }}
                />
              ))}
            </Box>

            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
              {stepIdx > 0 && (
                <Button
                  size="small"
                  color="inherit"
                  startIcon={<ArrowBackRounded sx={{ fontSize: 15 }} />}
                  onClick={() => setStepIdx((s) => s - 1)}
                  sx={{ textTransform: 'none', fontWeight: 600, minWidth: 0, px: 1 }}
                >
                  Back
                </Button>
              )}
              {stepIdx < TOUR_STEPS.length - 1 ? (
                <Button
                  size="small"
                  variant="contained"
                  endIcon={<ArrowForwardRounded sx={{ fontSize: 15 }} />}
                  onClick={() => setStepIdx((s) => s + 1)}
                  sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 1.5 }}
                >
                  Next
                </Button>
              ) : (
                <Button
                  size="small"
                  variant="contained"
                  color="success"
                  endIcon={<CheckCircleRounded sx={{ fontSize: 15 }} />}
                  onClick={finishTour}
                  sx={{ textTransform: 'none', fontWeight: 700, borderRadius: 1.5 }}
                >
                  Got It!
                </Button>
              )}
            </Box>
          </Box>
        </CardContent>
      </Card>
    </Box>,
    document.body
  );
}
