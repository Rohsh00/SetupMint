import React, { useEffect, useState } from 'react';
import Box from '@mui/material/Box';
import Grid from '@mui/material/Grid';
import Paper from '@mui/material/Paper';
import Typography from '@mui/material/Typography';
import Button from '@mui/material/Button';
import TextField from '@mui/material/TextField';
import Select from '@mui/material/Select';
import MenuItem from '@mui/material/MenuItem';
import FormControl from '@mui/material/FormControl';
import InputLabel from '@mui/material/InputLabel';
import Switch from '@mui/material/Switch';
import FormControlLabel from '@mui/material/FormControlLabel';
import IconButton from '@mui/material/IconButton';
import Chip from '@mui/material/Chip';
import Divider from '@mui/material/Divider';
import Tooltip from '@mui/material/Tooltip';
import { alpha, useTheme } from '@mui/material/styles';

import AddRoundedIcon from '@mui/icons-material/AddRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import SaveRoundedIcon from '@mui/icons-material/SaveRounded';
import AutoFixHighRoundedIcon from '@mui/icons-material/AutoFixHighRounded';

import {
  DISCIPLINE_CHALLENGE_TEMPLATES,
  DISCIPLINE_EVALUATOR_CATALOG,
  DisciplineChallengeTemplateKey,
  DisciplineEvaluatorType,
  DisciplineRuleCategory,
  IDisciplineChallenge,
  IDisciplineCustomRule,
  IDisciplinePrepItem,
} from '@tradevault/shared';

interface Props {
  challenge: IDisciplineChallenge;
  savingRules?: boolean;
  savingPrep?: boolean;
  onSaveRules: (rules: IDisciplineCustomRule[]) => void;
  onSavePrepList: (prepChecklist: IDisciplinePrepItem[]) => void;
}

export function ChallengeRuleEditor({
  challenge,
  savingRules,
  savingPrep,
  onSaveRules,
  onSavePrepList,
}: Props) {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';

  const [rules, setRules] = useState<IDisciplineCustomRule[]>(challenge.rules || []);
  const [prepItems, setPrepItems] = useState<IDisciplinePrepItem[]>(challenge.prepChecklist || []);

  // Add new rule form
  const [newRuleLabel, setNewRuleLabel] = useState('');
  const [newRuleEvaluator, setNewRuleEvaluator] = useState<DisciplineEvaluatorType>('MANUAL');
  const [newRuleCategory, setNewRuleCategory] = useState<DisciplineRuleCategory>('CUSTOM');
  const [newRuleSeverity, setNewRuleSeverity] = useState<'CRITICAL' | 'STANDARD'>('STANDARD');

  // Add new prep item form
  const [newPrepLabel, setNewPrepLabel] = useState('');
  const [newPrepDesc, setNewPrepDesc] = useState('');

  useEffect(() => {
    setRules(challenge.rules || []);
    setPrepItems(challenge.prepChecklist || []);
  }, [challenge.id, challenge.updatedAt]);

  const handleAddRule = () => {
    const catalog = DISCIPLINE_EVALUATOR_CATALOG.find((c) => c.type === newRuleEvaluator);
    const label = newRuleLabel.trim() || catalog?.label || 'Custom Discipline Rule';
    const next: IDisciplineCustomRule = {
      id: `rule-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      label,
      description: catalog?.description || '',
      category: newRuleCategory || catalog?.defaultCategory || 'CUSTOM',
      severity: newRuleSeverity,
      active: true,
      evaluatorType: newRuleEvaluator,
      params: { ...(catalog?.defaultParams || {}) },
    };
    setRules((prev) => [...prev, next]);
    setNewRuleLabel('');
  };

  const updateRule = (idx: number, patch: Partial<IDisciplineCustomRule>) => {
    setRules((prev) => prev.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  };

  const updateRuleParam = (idx: number, key: string, value: any) => {
    setRules((prev) =>
      prev.map((r, i) =>
        i === idx ? { ...r, params: { ...(r.params || {}), [key]: value } } : r
      )
    );
  };

  const removeRule = (idx: number) => {
    setRules((prev) => prev.filter((_, i) => i !== idx));
  };

  const loadTemplateRules = (key: DisciplineChallengeTemplateKey) => {
    const tpl = DISCIPLINE_CHALLENGE_TEMPLATES[key];
    setRules(tpl.rules.map((r) => ({ ...r, params: { ...(r.params || {}) } })));
  };

  const handleAddPrep = () => {
    if (!newPrepLabel.trim()) return;
    const id = `prep-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    setPrepItems((prev) => [
      ...prev,
      {
        id,
        key: id,
        label: newPrepLabel.trim(),
        description: newPrepDesc.trim(),
        checked: false,
      },
    ]);
    setNewPrepLabel('');
    setNewPrepDesc('');
  };

  const updatePrepItem = (idx: number, patch: Partial<IDisciplinePrepItem>) => {
    setPrepItems((prev) => prev.map((p, i) => (i === idx ? { ...p, ...patch } : p)));
  };

  const removePrepItem = (idx: number) => {
    setPrepItems((prev) => prev.filter((_, i) => i !== idx));
  };

  const renderParamControls = (rule: IDisciplineCustomRule, idx: number) => {
    const p = rule.params || {};
    switch (rule.evaluatorType) {
      case 'PREDEFINED_PLAN':
        return (
          <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', mt: 1 }}>
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  checked={p.requireStopLoss !== false}
                  onChange={(e) => updateRuleParam(idx, 'requireStopLoss', e.target.checked)}
                />
              }
              label={<Typography variant="caption">Require Initial SL</Typography>}
            />
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  checked={p.requireTarget !== false}
                  onChange={(e) => updateRuleParam(idx, 'requireTarget', e.target.checked)}
                />
              }
              label={<Typography variant="caption">Require Exit Target</Typography>}
            />
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  checked={p.disallowWidenedStop !== false}
                  onChange={(e) => updateRuleParam(idx, 'disallowWidenedStop', e.target.checked)}
                />
              }
              label={<Typography variant="caption">Block Widened SL</Typography>}
            />
          </Box>
        );
      case 'POSITION_SIZE_CAP':
        return (
          <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'center', mt: 1 }}>
            <TextField
              size="small"
              type="number"
              label="Max Risk %"
              value={p.maxRiskPercent ?? 1.0}
              onChange={(e) => updateRuleParam(idx, 'maxRiskPercent', Number(e.target.value) || 1)}
              slotProps={{ htmlInput: { step: '0.25', min: '0.1', max: '25' } }}
              sx={{ width: 120 }}
            />
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  checked={p.requireRiskCalc !== false}
                  onChange={(e) => updateRuleParam(idx, 'requireRiskCalc', e.target.checked)}
                />
              }
              label={<Typography variant="caption">Require Pre-Entry Risk Budget</Typography>}
            />
          </Box>
        );
      case 'NO_POST_LOSS_RISK_INCREASE':
        return (
          <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'center', mt: 1 }}>
            <TextField
              size="small"
              type="number"
              label="Max Ratio vs Prior Loss"
              value={p.maxRiskMultiplier ?? 1.05}
              onChange={(e) => updateRuleParam(idx, 'maxRiskMultiplier', Number(e.target.value) || 1.05)}
              slotProps={{ htmlInput: { step: '0.05', min: '0.5', max: '2.0' } }}
              sx={{ width: 175 }}
            />
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  checked={p.checkRevengeFlag !== false}
                  onChange={(e) => updateRuleParam(idx, 'checkRevengeFlag', e.target.checked)}
                />
              }
              label={<Typography variant="caption">Flag Revenge Mistake Tag</Typography>}
            />
          </Box>
        );
      case 'NO_CHASING_ENTRY':
        return (
          <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'center', mt: 1 }}>
            <TextField
              size="small"
              type="number"
              label="Max Chase Drift (R)"
              value={p.maxChaseR ?? 0.35}
              onChange={(e) => updateRuleParam(idx, 'maxChaseR', Number(e.target.value) || 0.35)}
              slotProps={{ htmlInput: { step: '0.05', min: '0.05', max: '2.0' } }}
              sx={{ width: 155 }}
            />
            <TextField
              size="small"
              type="number"
              label="Max Drift (%) if No SL"
              value={p.maxChasePercent ?? 1.0}
              onChange={(e) => updateRuleParam(idx, 'maxChasePercent', Number(e.target.value) || 1)}
              slotProps={{ htmlInput: { step: '0.1', min: '0.1', max: '10' } }}
              sx={{ width: 165 }}
            />
          </Box>
        );
      case 'MAX_DAILY_TRADES':
        return (
          <Box sx={{ display: 'flex', gap: 1.5, mt: 1 }}>
            <TextField
              size="small"
              type="number"
              label="Max Trades / Day"
              value={p.maxDailyTrades ?? 3}
              onChange={(e) => updateRuleParam(idx, 'maxDailyTrades', Math.max(1, Number(e.target.value) || 1))}
              slotProps={{ htmlInput: { min: '1', max: '50' } }}
              sx={{ width: 145 }}
            />
          </Box>
        );
      case 'NO_POST_PROFIT_OVERTRADING':
        return (
          <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', mt: 1 }}>
            <TextField
              size="small"
              type="number"
              label="Max Trades/Day"
              value={p.maxDailyTrades ?? 3}
              onChange={(e) => updateRuleParam(idx, 'maxDailyTrades', Math.max(1, Number(e.target.value) || 1))}
              slotProps={{ htmlInput: { min: '1', max: '50' } }}
              sx={{ width: 130 }}
            />
            <TextField
              size="small"
              type="number"
              label="Win Cooldown (m)"
              value={p.postProfitCooldownMinutes ?? 15}
              onChange={(e) => updateRuleParam(idx, 'postProfitCooldownMinutes', Math.max(0, Number(e.target.value) || 0))}
              slotProps={{ htmlInput: { min: '0', max: '240' } }}
              sx={{ width: 145 }}
            />
            <TextField
              size="small"
              type="number"
              label="Pause After N Wins"
              value={p.maxDailyWinsBeforePause ?? 3}
              onChange={(e) => updateRuleParam(idx, 'maxDailyWinsBeforePause', Math.max(1, Number(e.target.value) || 1))}
              slotProps={{ htmlInput: { min: '1', max: '30' } }}
              sx={{ width: 150 }}
            />
          </Box>
        );
      case 'MIN_RISK_REWARD':
        return (
          <Box sx={{ display: 'flex', gap: 1.5, mt: 1 }}>
            <TextField
              size="small"
              type="number"
              label="Minimum R:R (1:X)"
              value={p.minRR ?? 1.5}
              onChange={(e) => updateRuleParam(idx, 'minRR', Number(e.target.value) || 1.5)}
              slotProps={{ htmlInput: { step: '0.25', min: '0.5', max: '10' } }}
              sx={{ width: 150 }}
            />
          </Box>
        );
      case 'PRETRADE_CHECKLIST_CLEARED':
        return (
          <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'center', mt: 1 }}>
            <TextField
              size="small"
              type="number"
              label="Min Score (%)"
              value={p.minScorePercent ?? 100}
              onChange={(e) => updateRuleParam(idx, 'minScorePercent', Math.min(100, Math.max(0, Number(e.target.value) || 100)))}
              sx={{ width: 130 }}
            />
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  checked={p.disallowOverride !== false}
                  onChange={(e) => updateRuleParam(idx, 'disallowOverride', e.target.checked)}
                />
              }
              label={<Typography variant="caption">Fail if Checklist Overridden</Typography>}
            />
          </Box>
        );
      case 'EMOTIONAL_STATE_LOGGED':
        return (
          <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', mt: 1 }}>
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  checked={Boolean(p.requireBefore)}
                  onChange={(e) => updateRuleParam(idx, 'requireBefore', e.target.checked)}
                />
              }
              label={<Typography variant="caption">Require Before-Trade Emotion</Typography>}
            />
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  checked={Boolean(p.requireAfter)}
                  onChange={(e) => updateRuleParam(idx, 'requireAfter', e.target.checked)}
                />
              }
              label={<Typography variant="caption">Require After-Trade Emotion</Typography>}
            />
          </Box>
        );
      case 'TRADE_REVIEWED':
        return (
          <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', mt: 1 }}>
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  checked={p.requireExplicitSignOff !== false}
                  onChange={(e) => updateRuleParam(idx, 'requireExplicitSignOff', e.target.checked)}
                />
              }
              label={<Typography variant="caption">Require Explicit Reviewed Sign-Off</Typography>}
            />
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  checked={Boolean(p.requireLesson)}
                  onChange={(e) => updateRuleParam(idx, 'requireLesson', e.target.checked)}
                />
              }
              label={<Typography variant="caption">Require Written Lesson</Typography>}
            />
          </Box>
        );
      case 'MANUAL':
      default:
        return (
          <Box sx={{ mt: 0.75 }}>
            <FormControlLabel
              control={
                <Switch
                  size="small"
                  checked={Boolean(p.defaultPending)}
                  onChange={(e) => updateRuleParam(idx, 'defaultPending', e.target.checked)}
                />
              }
              label={
                <Typography variant="caption">
                  Start as Pending until manually self-graded Pass/Fail
                </Typography>
              }
            />
          </Box>
        );
    }
  };

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
      {/* SECTION 1: DYNAMIC CHALLENGE RULES */}
      <Paper elevation={0} sx={{ p: 2.5, borderRadius: 3, border: '1px solid', borderColor: 'divider' }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5, mb: 2 }}>
          <Box>
            <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
              Custom Challenge Rules ({rules.filter((r) => r.active).length} active / {rules.length} total)
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Add, edit, customize thresholds, toggle ON/OFF, or remove any rule. Mix automated evaluators with your own personal self-audit rules.
            </Typography>
          </Box>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
            <Tooltip title="Load 20-Trade 7-Rule Template">
              <Chip
                size="small"
                clickable
                icon={<AutoFixHighRoundedIcon />}
                label="7-Rule Pack"
                variant="outlined"
                onClick={() => loadTemplateRules('CLASSIC_20_TRADE')}
                sx={{ fontWeight: 700 }}
              />
            </Tooltip>
            <Tooltip title="Load Prop Survival Template">
              <Chip
                size="small"
                clickable
                icon={<AutoFixHighRoundedIcon />}
                label="Prop Pack"
                variant="outlined"
                onClick={() => loadTemplateRules('PROP_SURVIVAL')}
                sx={{ fontWeight: 700 }}
              />
            </Tooltip>
            <Button
              variant="contained"
              color="success"
              size="small"
              startIcon={<SaveRoundedIcon />}
              disabled={savingRules}
              onClick={() => onSaveRules(rules)}
              sx={{ fontWeight: 800, textTransform: 'none' }}
            >
              {savingRules ? 'Saving...' : 'Save Rules'}
            </Button>
          </Box>
        </Box>

        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
          {rules.length === 0 ? (
            <Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>
              No rules configured yet. Add your first automated or custom rule below!
            </Typography>
          ) : (
            rules.map((rule, idx) => (
              <Box
                key={rule.id}
                sx={{
                  p: 1.75,
                  borderRadius: 2.5,
                  border: '1px solid',
                  borderColor: rule.active ? 'divider' : alpha('#64748B', 0.25),
                  bgcolor: rule.active
                    ? isDark
                      ? 'rgba(255,255,255,0.02)'
                      : 'rgba(15,23,42,0.015)'
                    : 'transparent',
                  opacity: rule.active ? 1 : 0.6,
                }}
              >
                <Grid container spacing={1.5} sx={{ alignItems: 'center' }}>
                  <Grid size={{ xs: 12, md: 5 }}>
                    <TextField
                      fullWidth
                      size="small"
                      label={`Rule #${idx + 1} Title`}
                      value={rule.label}
                      onChange={(e) => updateRule(idx, { label: e.target.value })}
                    />
                  </Grid>
                  <Grid size={{ xs: 12, sm: 6, md: 3 }}>
                    <FormControl fullWidth size="small">
                      <InputLabel>Evaluator</InputLabel>
                      <Select
                        label="Evaluator"
                        value={rule.evaluatorType}
                        onChange={(e) => {
                          const nextEval = e.target.value as DisciplineEvaluatorType;
                          const cat = DISCIPLINE_EVALUATOR_CATALOG.find((c) => c.type === nextEval);
                          updateRule(idx, {
                            evaluatorType: nextEval,
                            params: { ...(cat?.defaultParams || {}) },
                          });
                        }}
                      >
                        {DISCIPLINE_EVALUATOR_CATALOG.map((item) => (
                          <MenuItem key={item.type} value={item.type}>
                            {item.label}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>
                  </Grid>
                  <Grid size={{ xs: 6, sm: 3, md: 2 }}>
                    <FormControl fullWidth size="small">
                      <InputLabel>Severity</InputLabel>
                      <Select
                        label="Severity"
                        value={rule.severity}
                        onChange={(e) =>
                          updateRule(idx, { severity: e.target.value as 'CRITICAL' | 'STANDARD' })
                        }
                      >
                        <MenuItem value="CRITICAL">Critical</MenuItem>
                        <MenuItem value="STANDARD">Standard</MenuItem>
                      </Select>
                    </FormControl>
                  </Grid>
                  <Grid size={{ xs: 6, sm: 3, md: 2 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: 0.5 }}>
                      <Switch
                        size="small"
                        color="success"
                        checked={rule.active}
                        onChange={(e) => updateRule(idx, { active: e.target.checked })}
                      />
                      <IconButton size="small" color="error" onClick={() => removeRule(idx)}>
                        <DeleteOutlineRoundedIcon fontSize="small" />
                      </IconButton>
                    </Box>
                  </Grid>
                </Grid>

                {renderParamControls(rule, idx)}
              </Box>
            ))
          )}
        </Box>

        <Divider sx={{ my: 2 }} />

        {/* Add New Rule Bar */}
        <Typography variant="caption" sx={{ fontWeight: 800, color: 'text.secondary', textTransform: 'uppercase', display: 'block', mb: 1 }}>
          Add a New Rule
        </Typography>
        <Grid container spacing={1.5} sx={{ alignItems: 'center' }}>
          <Grid size={{ xs: 12, md: 4 }}>
            <TextField
              fullWidth
              size="small"
              label="Rule Label"
              placeholder="e.g. Wait for 5m liquidity sweep before entry"
              value={newRuleLabel}
              onChange={(e) => setNewRuleLabel(e.target.value)}
            />
          </Grid>
          <Grid size={{ xs: 12, sm: 6, md: 3 }}>
            <FormControl fullWidth size="small">
              <InputLabel>Evaluator Type</InputLabel>
              <Select
                label="Evaluator Type"
                value={newRuleEvaluator}
                onChange={(e) => {
                  const val = e.target.value as DisciplineEvaluatorType;
                  setNewRuleEvaluator(val);
                  const found = DISCIPLINE_EVALUATOR_CATALOG.find((c) => c.type === val);
                  if (found) setNewRuleCategory(found.defaultCategory);
                }}
              >
                {DISCIPLINE_EVALUATOR_CATALOG.map((item) => (
                  <MenuItem key={item.type} value={item.type}>
                    {item.label}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          </Grid>
          <Grid size={{ xs: 6, sm: 3, md: 2 }}>
            <FormControl fullWidth size="small">
              <InputLabel>Severity</InputLabel>
              <Select
                label="Severity"
                value={newRuleSeverity}
                onChange={(e) => setNewRuleSeverity(e.target.value as 'CRITICAL' | 'STANDARD')}
              >
                <MenuItem value="CRITICAL">Critical</MenuItem>
                <MenuItem value="STANDARD">Standard</MenuItem>
              </Select>
            </FormControl>
          </Grid>
          <Grid size={{ xs: 6, sm: 3, md: 3 }}>
            <Button
              fullWidth
              variant="outlined"
              color="success"
              startIcon={<AddRoundedIcon />}
              onClick={handleAddRule}
              sx={{ fontWeight: 700, textTransform: 'none', height: 40 }}
            >
              Add Rule
            </Button>
          </Grid>
        </Grid>
      </Paper>

      {/* SECTION 2: CUSTOM PREPARATION CHECKLIST EDITOR */}
      <Paper elevation={0} sx={{ p: 2.5, borderRadius: 3, border: '1px solid', borderColor: 'divider' }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5, mb: 2 }}>
          <Box>
            <Typography variant="subtitle1" sx={{ fontWeight: 800 }}>
              Custom Preparation Checklist ({prepItems.length} items)
            </Typography>
            <Typography variant="caption" color="text.secondary">
              Customize your pre-challenge preparation checklist freely — zero hardcoded items.
            </Typography>
          </Box>
          <Button
            variant="contained"
            color="primary"
            size="small"
            startIcon={<SaveRoundedIcon />}
            disabled={savingPrep}
            onClick={() => onSavePrepList(prepItems)}
            sx={{ fontWeight: 800, textTransform: 'none' }}
          >
            {savingPrep ? 'Saving...' : 'Save Prep Checklist'}
          </Button>
        </Box>

        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          {prepItems.map((item, idx) => (
            <Grid key={item.id} container spacing={1} sx={{ alignItems: 'center' }}>
              <Grid size={{ xs: 12, sm: 5 }}>
                <TextField
                  fullWidth
                  size="small"
                  label={`Item #${idx + 1}`}
                  value={item.label}
                  onChange={(e) => updatePrepItem(idx, { label: e.target.value })}
                />
              </Grid>
              <Grid size={{ xs: 10, sm: 6 }}>
                <TextField
                  fullWidth
                  size="small"
                  label="Description (optional)"
                  value={item.description || ''}
                  onChange={(e) => updatePrepItem(idx, { description: e.target.value })}
                />
              </Grid>
              <Grid size={{ xs: 2, sm: 1 }}>
                <IconButton size="small" color="error" onClick={() => removePrepItem(idx)}>
                  <DeleteOutlineRoundedIcon fontSize="small" />
                </IconButton>
              </Grid>
            </Grid>
          ))}
        </Box>

        <Divider sx={{ my: 2 }} />

        <Grid container spacing={1.25} sx={{ alignItems: 'center' }}>
          <Grid size={{ xs: 12, sm: 5 }}>
            <TextField
              fullWidth
              size="small"
              label="New Preparation Item"
              placeholder="e.g. Check high-impact calendar before London open"
              value={newPrepLabel}
              onChange={(e) => setNewPrepLabel(e.target.value)}
            />
          </Grid>
          <Grid size={{ xs: 12, sm: 5 }}>
            <TextField
              fullWidth
              size="small"
              label="Description (optional)"
              value={newPrepDesc}
              onChange={(e) => setNewPrepDesc(e.target.value)}
            />
          </Grid>
          <Grid size={{ xs: 12, sm: 2 }}>
            <Button
              fullWidth
              variant="outlined"
              startIcon={<AddRoundedIcon />}
              disabled={!newPrepLabel.trim()}
              onClick={handleAddPrep}
              sx={{ fontWeight: 700, textTransform: 'none', height: 40 }}
            >
              Add
            </Button>
          </Grid>
        </Grid>
      </Paper>
    </Box>
  );
}
