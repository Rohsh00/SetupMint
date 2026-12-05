import React from 'react';
import { Link as RouterLink, useLocation } from 'react-router-dom';
import {
  Box,
  Card,
  CardContent,
  Container,
  Typography,
  Divider,
  Button,
  Alert,
  Stack,
  Tabs,
  Tab,
} from '@mui/material';
import ArrowBackRounded from '@mui/icons-material/ArrowBackRounded';
import GavelRounded from '@mui/icons-material/GavelRounded';
import PrivacyTipRounded from '@mui/icons-material/PrivacyTipRounded';
import WarningAmberRounded from '@mui/icons-material/WarningAmberRounded';
import { SetupMintLogo } from '../components/brand/SetupMintLogo.js';

export function LegalPage() {
  const location = useLocation();
  const isPrivacy = location.pathname === '/privacy';

  return (
    <Box sx={{ minHeight: '100vh', bgcolor: 'background.default', py: { xs: 3, sm: 5 }, px: 2 }}>
      <Container maxWidth="md">
        <Stack spacing={3}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 2 }}>
            <SetupMintLogo size="md" />
            <Box sx={{ display: 'flex', gap: 1 }}>
              <Button
                component={RouterLink}
                to="/login"
                size="small"
                variant="outlined"
                startIcon={<ArrowBackRounded />}
              >
                Sign In
              </Button>
              <Button component={RouterLink} to="/register" size="small" variant="contained">
                Create Account
              </Button>
            </Box>
          </Box>

          <Card variant="outlined">
            <Box sx={{ borderBottom: 1, borderColor: 'divider', px: 2 }}>
              <Tabs value={isPrivacy ? '/privacy' : '/terms'}>
                <Tab
                  value="/terms"
                  label="Terms of Service & Risk Disclaimer"
                  icon={<GavelRounded fontSize="small" />}
                  iconPosition="start"
                  component={RouterLink}
                  to="/terms"
                />
                <Tab
                  value="/privacy"
                  label="Privacy Policy"
                  icon={<PrivacyTipRounded fontSize="small" />}
                  iconPosition="start"
                  component={RouterLink}
                  to="/privacy"
                />
              </Tabs>
            </Box>

            <CardContent sx={{ p: { xs: 2.5, sm: 4 } }}>
              <Alert severity="warning" icon={<WarningAmberRounded />} sx={{ mb: 3 }}>
                <Typography variant="body2" sx={{ fontWeight: 700, mb: 0.5 }}>
                  Trading &amp; Live Broker Execution Risk Disclaimer
                </Typography>
                <Typography variant="body2">
                  SetupMint is a trading journal, quantitative analytics, and workflow software platform. Nothing in SetupMint — including AI briefings, trade coaching, edge mining, risk calculators, or alerts — constitutes financial, investment, tax, or legal advice. Trading financial instruments carries substantial risk of loss. Any optional broker order execution, stop-loss modification, scaling ladder automation, or Telegram/MT5/FYERS action is initiated strictly at your own discretion and risk; SetupMint is not responsible for market slippage, missed stops, API downtime, or trading losses.
                </Typography>
              </Alert>

              {!isPrivacy ? (
                <Stack spacing={2.5}>
                  <Box>
                    <Typography variant="h5" sx={{ fontWeight: 800, mb: 0.5 }}>
                      Terms of Service
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Effective Date: December 2026 • SetupMint
                    </Typography>
                  </Box>

                  <Divider />

                  <Box>
                    <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 0.5 }}>
                      1. Account Responsibility &amp; Security
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.7 }}>
                      You are responsible for safeguarding your login credentials, API keys (such as Google Gemini, FYERS, Angel One, Telegram bot tokens), and per-account MT5 webhook secrets. Never share your MT5 webhook secret or session tokens with third parties.
                    </Typography>
                  </Box>

                  <Box>
                    <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 0.5 }}>
                      2. Fair Use &amp; Account Quotas
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.7 }}>
                      To keep the platform reliable for all traders, standard accounts include fair-use resource quotas for cloud attachment storage, trade records, and daily voice notes. AI features operate on a Bring-Your-Own-Key (BYOK) basis using your own Google AI Studio key or local Ollama endpoint. Automated scraping, abuse, or attempting to bypass security boundaries is prohibited.
                    </Typography>
                  </Box>

                  <Box>
                    <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 0.5 }}>
                      3. Software Provided &ldquo;As-Is&rdquo;
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.7 }}>
                      SetupMint is provided on an &ldquo;as-is&rdquo; and &ldquo;as-available&rdquo; basis without warranties of uninterrupted availability, exchange data accuracy, or order execution guarantees. Always verify open positions and resting stop-loss orders directly inside your broker terminal.
                    </Typography>
                  </Box>

                  <Box>
                    <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 0.5 }}>
                      4. Account Termination &amp; Data Export
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.7 }}>
                      You may export your entire trade ledger (CSV/JSON) at any time from Reports, or permanently delete your account and all associated records and files at any time from Settings &gt; Profile &amp; System.
                    </Typography>
                  </Box>
                </Stack>
              ) : (
                <Stack spacing={2.5}>
                  <Box>
                    <Typography variant="h5" sx={{ fontWeight: 800, mb: 0.5 }}>
                      Privacy Policy
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Effective Date: December 2026 • SetupMint
                    </Typography>
                  </Box>

                  <Divider />

                  <Box>
                    <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 0.5 }}>
                      1. Tenant Isolation &amp; Zero Telemetry
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.7 }}>
                      Every trade, account ledger, journal entry, voice recording, and chart screenshot is strictly isolated to your authenticated user ID. SetupMint contains zero third-party advertising trackers or behavioral analytics beacons and never sells or shares your trading data.
                    </Typography>
                  </Box>

                  <Box>
                    <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 0.5 }}>
                      2. Encryption &amp; Private Object Storage
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.7 }}>
                      Passwords are salted and hashed with bcrypt; session tokens, password reset OTPs, and MT5 webhook secrets are stored as cryptographic SHA-256 hashes; broker and AI API keys are encrypted at rest with AES-256-GCM. Chart screenshots and voice notes are stored in a private Cloudflare R2 bucket and streamed exclusively through authenticated endpoints.
                    </Typography>
                  </Box>

                  <Box>
                    <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 0.5 }}>
                      3. Optional Third-Party Integrations
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.7 }}>
                      Data is only transmitted to external APIs (such as Google Gemini, Telegram Bot API, FYERS, or Angel One) when you explicitly configure and enable those integrations. Local Ollama users can run AI workflows without sending prompts to cloud AI providers.
                    </Typography>
                  </Box>

                  <Box>
                    <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 0.5 }}>
                      4. Right to Export &amp; Permanent Deletion
                    </Typography>
                    <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.7 }}>
                      You retain full ownership of your records. You can permanently delete your account, all database records, and all Cloudflare R2 chart/audio files immediately from Settings &gt; Profile &amp; System &gt; Danger Zone.
                    </Typography>
                  </Box>
                </Stack>
              )}
            </CardContent>
          </Card>
        </Stack>
      </Container>
    </Box>
  );
}
