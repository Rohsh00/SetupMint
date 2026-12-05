import React, { useState } from 'react';
import { Link as RouterLink, useNavigate } from 'react-router-dom';
import {
  Box,
  Card,
  CardContent,
  Typography,
  TextField,
  Button,
  Alert,
  Divider,
  Link,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  IconButton,
  InputAdornment,
  useTheme,
} from '@mui/material';
import ArrowForwardRounded from '@mui/icons-material/ArrowForwardRounded';
import AutoAwesomeRounded from '@mui/icons-material/AutoAwesomeRounded';
import LockResetRounded from '@mui/icons-material/LockResetRounded';
import CloseRounded from '@mui/icons-material/CloseRounded';
import VisibilityRounded from '@mui/icons-material/VisibilityRounded';
import VisibilityOffRounded from '@mui/icons-material/VisibilityOffRounded';
import { useAuth } from '../context/AuthContext.js';
import { api } from '../lib/api.js';
import { SetupMintLogo } from '../components/brand/SetupMintLogo.js';
import { toast } from '../context/ToastContext.js';

export function LoginPage() {
  const muiTheme = useTheme();
  const { login } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Forgot / Reset Password state (2-step verified OTP flow)
  const [forgotOpen, setForgotOpen] = useState(false);
  const [forgotStep, setForgotStep] = useState<'REQUEST' | 'CONFIRM'>('REQUEST');
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotOtp, setForgotOtp] = useState('');
  const [forgotNewPassword, setForgotNewPassword] = useState('');
  const [forgotConfirmPassword, setForgotConfirmPassword] = useState('');
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState<string | null>(null);
  const [forgotInfo, setForgotInfo] = useState<string | null>(null);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      toast.warning('Please enter your email and password.');
      return;
    }
    setError(null);
    setLoading(true);

    try {
      await login({ email, password });
      toast.success('Welcome back!');
      navigate('/');
    } catch (err: any) {
      const msg = err.message || 'Invalid credentials';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async () => {
    setEmail('trader@tradevault.local');
    setPassword('TradeVault@123');
    setError(null);
    setLoading(true);

    try {
      await login({ email: 'trader@tradevault.local', password: 'TradeVault@123' });
      toast.success('Welcome back! Demo account signed in.');
      navigate('/');
    } catch (err: any) {
      const msg = err.message || 'Demo login failed';
      setError(msg);
      toast.error(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleOpenForgotDialog = () => {
    setForgotStep('REQUEST');
    setForgotEmail(email.trim());
    setForgotOtp('');
    setForgotNewPassword('');
    setForgotConfirmPassword('');
    setForgotError(null);
    setForgotInfo(null);
    setShowNewPassword(false);
    setShowConfirmPassword(false);
    setForgotOpen(true);
  };

  const handleRequestResetOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setForgotError(null);

    const targetEmail = forgotEmail.trim();
    if (!targetEmail) {
      setForgotError('Please enter your registered email address.');
      return;
    }

    setForgotLoading(true);
    try {
      const res = await api.auth.requestPasswordReset({ email: targetEmail });
      setForgotInfo(
        res.message ||
          'If this account has Telegram or Email recovery configured, a 6-digit verification code has been sent (valid for 10 minutes).'
      );
      setForgotStep('CONFIRM');
      toast.info('Verification code requested. Check your Telegram bot or email.');
    } catch (err: any) {
      setForgotError(err.message || 'Unable to send verification code. Please try again.');
    } finally {
      setForgotLoading(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (forgotStep === 'REQUEST') {
      await handleRequestResetOtp();
      return;
    }

    setForgotError(null);
    const targetEmail = forgotEmail.trim();
    const cleanOtp = forgotOtp.trim();

    if (!targetEmail) {
      setForgotError('Please enter your email address.');
      return;
    }

    if (!/^\d{6}$/.test(cleanOtp)) {
      setForgotError('Please enter the 6-digit verification code sent to your Telegram bot or email.');
      return;
    }

    if (!forgotNewPassword) {
      setForgotError('Please enter a new password.');
      return;
    }

    if (forgotNewPassword.length < 8) {
      setForgotError('New password must be at least 8 characters long.');
      return;
    }

    if (forgotNewPassword !== forgotConfirmPassword) {
      setForgotError('Passwords do not match. Please verify and re-enter.');
      return;
    }

    setForgotLoading(true);
    try {
      const res = await api.auth.confirmPasswordReset({
        email: targetEmail,
        otp: cleanOtp,
        newPassword: forgotNewPassword,
      });

      toast.success(res.message || 'Password updated successfully! Please sign in with your new password.');
      setEmail(targetEmail);
      setPassword(forgotNewPassword);
      setError(null);
      setForgotOpen(false);
    } catch (err: any) {
      const msg = err.message || 'Verification code is invalid or expired.';
      setForgotError(msg);
    } finally {
      setForgotLoading(false);
    }
  };

  return (
    <Box
      sx={{
        minHeight: '100vh',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        p: 2,
        bgcolor: 'background.default',
      }}
    >
      <Card
        variant="outlined"
        sx={{
          width: '100%',
          maxWidth: 440,
          p: { xs: 2, sm: 3 },
          boxShadow: muiTheme.palette.mode === 'dark' ? '0 24px 64px rgba(0,0,0,0.6)' : '0 16px 40px rgba(0,0,0,0.08)',
        }}
      >
        <CardContent sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          {/* Brand Header */}
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 1.5 }}>
            <SetupMintLogo size="lg" />
            <Box>
              <Typography variant="h5" sx={{ fontWeight: 800, letterSpacing: '-0.02em' }}>
                Welcome to SetupMint
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                Sign in to your professional trading journal &amp; performance analytics
              </Typography>
            </Box>
          </Box>

          {error && (
            <Alert severity="error">
              {error}
            </Alert>
          )}

          {/* Login Form */}
          <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <TextField
              label="Email Address"
              type="email"
              size="small"
              required
              fullWidth
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoComplete="email"
            />

            <TextField
              label="Password"
              type="password"
              size="small"
              required
              fullWidth
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
            />

            <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: -1 }}>
              <Link
                component="button"
                type="button"
                variant="caption"
                onClick={handleOpenForgotDialog}
                sx={{
                  color: 'text.secondary',
                  textDecoration: 'none',
                  cursor: 'pointer',
                  '&:hover': { color: 'primary.main', textDecoration: 'underline' },
                }}
              >
                Forgot password?
              </Link>
            </Box>

            <Button
              type="submit"
              variant="contained"
              color="primary"
              fullWidth
              size="large"
              disabled={loading}
              endIcon={<ArrowForwardRounded />}
              sx={{ fontWeight: 700, mt: 0.5 }}
            >
              {loading ? 'Signing in...' : 'Sign In to Journal'}
            </Button>
          </form>

          <Divider sx={{ my: 0.5 }}>
            <Typography variant="caption" color="text.secondary">
              QUICK ACCESS
            </Typography>
          </Divider>

          {/* Demo Login Button */}
          <Button
            type="button"
            variant="outlined"
            color="primary"
            fullWidth
            onClick={handleDemoLogin}
            disabled={loading}
            startIcon={<AutoAwesomeRounded />}
            sx={{ fontWeight: 600, py: 1 }}
          >
            Explore Read-Only Demo Account
          </Button>

          <Box sx={{ textAlign: 'center', display: 'flex', flexDirection: 'column', gap: 1 }}>
            <Typography variant="body2" color="text.secondary">
              Don&apos;t have an account?{' '}
              <Link component={RouterLink} to="/register" sx={{ fontWeight: 600, color: 'primary.main', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>
                Create an Account
              </Link>
            </Typography>
            <Typography variant="caption" color="text.secondary">
              <Link component={RouterLink} to="/terms" color="inherit" sx={{ textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>
                Terms &amp; Risk Disclaimer
              </Link>
              {' • '}
              <Link component={RouterLink} to="/privacy" color="inherit" sx={{ textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}>
                Privacy Policy
              </Link>
            </Typography>
          </Box>
        </CardContent>
      </Card>

      {/* Reset Password Dialog */}
      <Dialog
        open={forgotOpen}
        onClose={() => !forgotLoading && setForgotOpen(false)}
        maxWidth="xs"
        fullWidth
        slotProps={{
          paper: {
            sx: {
              borderRadius: 2,
              p: 1,
              boxShadow: muiTheme.palette.mode === 'dark' ? '0 24px 64px rgba(0,0,0,0.8)' : '0 16px 40px rgba(0,0,0,0.12)',
            },
          },
        }}
      >
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pb: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <LockResetRounded color="primary" />
            <Typography variant="h6" sx={{ fontWeight: 700 }}>
              Reset Password
            </Typography>
          </Box>
          <IconButton
            size="small"
            onClick={() => setForgotOpen(false)}
            disabled={forgotLoading}
            aria-label="close"
          >
            <CloseRounded fontSize="small" />
          </IconButton>
        </DialogTitle>

        <form onSubmit={handleForgotSubmit}>
          <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 1 }}>
            {forgotStep === 'REQUEST' ? (
              <>
                <Typography variant="body2" color="text.secondary">
                  Enter your registered account email. We&apos;ll send a <strong>6-digit verification code</strong> to your linked Telegram bot (and email if configured).
                </Typography>

                {forgotError && (
                  <Alert severity="error" sx={{ py: 0.5 }}>
                    {forgotError}
                  </Alert>
                )}

                <TextField
                  label="Account Email"
                  type="email"
                  size="small"
                  required
                  fullWidth
                  autoFocus
                  value={forgotEmail}
                  onChange={(e) => setForgotEmail(e.target.value)}
                  autoComplete="email"
                />

                <Typography variant="caption" color="text.secondary" sx={{ lineHeight: 1.5 }}>
                  Need help recovering an account without Telegram or Email configured? Contact the platform administrator for verified account recovery.
                </Typography>
              </>
            ) : (
              <>
                {forgotInfo && (
                  <Alert severity="info" sx={{ py: 0.5 }}>
                    {forgotInfo}
                  </Alert>
                )}

                {forgotError && (
                  <Alert severity="error" sx={{ py: 0.5 }}>
                    {forgotError}
                  </Alert>
                )}

                <TextField
                  label="Account Email"
                  type="email"
                  size="small"
                  required
                  fullWidth
                  disabled
                  value={forgotEmail}
                />

                <TextField
                  label="6-Digit Verification Code"
                  size="small"
                  required
                  fullWidth
                  autoFocus
                  value={forgotOtp}
                  onChange={(e) => setForgotOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  helperText="Enter the 6-digit code sent to your Telegram bot or email (expires in 10 min)"
                  slotProps={{
                    htmlInput: {
                      inputMode: 'numeric',
                      maxLength: 6,
                      style: {
                        fontFamily: 'monospace',
                        fontSize: '1.15rem',
                        letterSpacing: '0.35em',
                        textAlign: 'center',
                        fontWeight: 700,
                      },
                    },
                  }}
                />

                <TextField
                  label="New Password"
                  type={showNewPassword ? 'text' : 'password'}
                  size="small"
                  required
                  fullWidth
                  value={forgotNewPassword}
                  onChange={(e) => setForgotNewPassword(e.target.value)}
                  helperText="Must be at least 8 characters"
                  slotProps={{
                    input: {
                      endAdornment: (
                        <InputAdornment position="end">
                          <IconButton
                            size="small"
                            onClick={() => setShowNewPassword((prev) => !prev)}
                            edge="end"
                          >
                            {showNewPassword ? <VisibilityOffRounded fontSize="small" /> : <VisibilityRounded fontSize="small" />}
                          </IconButton>
                        </InputAdornment>
                      ),
                    },
                  }}
                />

                <TextField
                  label="Confirm New Password"
                  type={showConfirmPassword ? 'text' : 'password'}
                  size="small"
                  required
                  fullWidth
                  value={forgotConfirmPassword}
                  onChange={(e) => setForgotConfirmPassword(e.target.value)}
                  slotProps={{
                    input: {
                      endAdornment: (
                        <InputAdornment position="end">
                          <IconButton
                            size="small"
                            onClick={() => setShowConfirmPassword((prev) => !prev)}
                            edge="end"
                          >
                            {showConfirmPassword ? <VisibilityOffRounded fontSize="small" /> : <VisibilityRounded fontSize="small" />}
                          </IconButton>
                        </InputAdornment>
                      ),
                    },
                  }}
                />

                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Link
                    component="button"
                    type="button"
                    variant="caption"
                    disabled={forgotLoading}
                    onClick={() => {
                      setForgotStep('REQUEST');
                      setForgotError(null);
                    }}
                    sx={{ cursor: 'pointer', textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}
                  >
                    ← Change email
                  </Link>
                  <Link
                    component="button"
                    type="button"
                    variant="caption"
                    disabled={forgotLoading}
                    onClick={() => handleRequestResetOtp()}
                    sx={{ cursor: 'pointer', fontWeight: 600, textDecoration: 'none', '&:hover': { textDecoration: 'underline' } }}
                  >
                    Resend code
                  </Link>
                </Box>
              </>
            )}
          </DialogContent>

          <DialogActions sx={{ px: 3, pb: 2, pt: 1, gap: 1 }}>
            <Button
              type="button"
              variant="text"
              color="inherit"
              disabled={forgotLoading}
              onClick={() => setForgotOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              variant="contained"
              color="primary"
              disabled={forgotLoading}
              startIcon={<LockResetRounded />}
              sx={{ fontWeight: 600 }}
            >
              {forgotStep === 'REQUEST'
                ? forgotLoading
                  ? 'Sending Code...'
                  : 'Send Verification Code'
                : forgotLoading
                  ? 'Verifying...'
                  : 'Verify & Update Password'}
            </Button>
          </DialogActions>
        </form>
      </Dialog>
    </Box>
  );
}
