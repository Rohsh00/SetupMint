import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useForm, useFieldArray } from 'react-hook-form';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Box,
  Typography,
  Button,
  IconButton,
  CircularProgress,
  Chip,
  ToggleButtonGroup,
  ToggleButton,
  Divider,
  Alert,
  Tooltip,
  useTheme as useMuiTheme,
  Accordion,
  AccordionSummary,
  AccordionDetails,
} from '@mui/material';
import CloseRounded from '@mui/icons-material/CloseRounded';
import BoltRounded from '@mui/icons-material/BoltRounded';
import MenuBookRounded from '@mui/icons-material/MenuBookRounded';
import LayersRounded from '@mui/icons-material/LayersRounded';
import CheckCircleRounded from '@mui/icons-material/CheckCircleRounded';
import WarningAmberRounded from '@mui/icons-material/WarningAmberRounded';
import ExpandMoreRounded from '@mui/icons-material/ExpandMoreRounded';
import PsychologyRounded from '@mui/icons-material/PsychologyRounded';
import ReceiptLongRounded from '@mui/icons-material/ReceiptLongRounded';
import SwapHorizRounded from '@mui/icons-material/SwapHorizRounded';
import CollectionsRounded from '@mui/icons-material/CollectionsRounded';
import AutoAwesomeRounded from '@mui/icons-material/AutoAwesomeRounded';
import FactCheckRounded from '@mui/icons-material/FactCheckRounded';
import {
  IAttachment,
  ITradeTemplate,
  TemplatePatch,
  ProvenanceSource,
  BUILT_IN_TEMPLATES,
  IPreTradeChecklistSnapshot,
  sanitizePreTradeChecklistSnapshot,
} from '@tradevault/shared';
import {
  calculateLinearPnL,
  calculateRealizedRMultiple,
  calculateSimpleExecutionPnL,
  calculateFIFOExecution,
  sanitizeTradeFills,
  IndianChargesCalculator,
  FeeModelRegistry,
  resolveTemplate,
  rankTemplates,
  calculateContinuousTiltScore,
  resolveAccountUiCapabilities,
  deriveSessionFromTime,
} from '@tradevault/financial-engine';
import { api } from '../../lib/api.js';
import { useAuth } from '../../context/AuthContext.js';
import { useAccountScope } from '../../context/AccountScopeContext.js';
import { toast } from '../../context/ToastContext.js';
import { toLocalIsoDateTime, currentLocalIsoDateTime, fromLocalIsoDateTime } from '../../lib/utils.js';
import { PreTradeChecklistModal } from './PreTradeChecklistModal.js';
import { VoiceRecorderButton } from '../voice/VoiceRecorderButton.js';
import { TradeCalculationBanner } from './form/TradeCalculationBanner.js';
import { TradeTemplateSelector } from './form/TradeTemplateSelector.js';
import { TradeQuickSection } from './form/TradeQuickSection.js';
import { TradeAdvancedFills } from './form/TradeAdvancedFills.js';
import { TradeJournalDetails } from './form/TradeJournalDetails.js';
import {
  TradeAttachmentUploader,
  StagedAttachment,
} from './attachments/TradeAttachmentUploader.js';
import {
  getRememberedTradePreferences,
  saveRememberedTradePreferences,
  TradeSetupTemplate,
} from './tradeTemplates.js';
import { HelpHint } from '../help/index.js';

interface TradeFormModalProps {
  isOpen: boolean;
  onClose: () => void;
  defaultAccountId?: string;
  editTradeId?: string;
  initialValues?: any;
}

function extractValidationDetails(details: any, prefix = ''): string[] {
  if (!details || typeof details !== 'object') return [];
  const results: string[] = [];
  if (Array.isArray(details._errors) && details._errors.length > 0) {
    for (const errMsg of details._errors) {
      if (typeof errMsg === 'string' && errMsg.trim()) {
        results.push(prefix ? `${prefix}: ${errMsg}` : errMsg);
      }
    }
  }
  for (const [key, val] of Object.entries(details)) {
    if (key === '_errors') continue;
    if (val && typeof val === 'object') {
      const nextPath = prefix ? `${prefix}.${key}` : key;
      results.push(...extractValidationDetails(val, nextPath));
    }
  }
  return results;
}

function formatTradeSubmitError(err: any): string {
  const baseMsg = err?.message || 'Failed to save trade record';
  const fieldErrors = extractValidationDetails(err?.details);
  if (fieldErrors.length === 0) return baseMsg;
  const preview = fieldErrors.slice(0, 3).join('; ');
  const suffix = fieldErrors.length > 3 ? ` (+${fieldErrors.length - 3} more)` : '';
  return `${baseMsg} — ${preview}${suffix}`;
}

function buildInitialFormValues(
  initialValues: any,
  defaultAccountId: string | undefined,
  accounts: any[],
  rememberedPrefs: any
) {
  if (initialValues) {
    const initialEntry = Number(initialValues.simpleExecution?.entryPrice) || 0;
    const initialExit = Number(initialValues.simpleExecution?.exitPrice) || 0;
    const initialQty = Number(initialValues.simpleExecution?.quantity) || 1;
    const initialRisk = initialValues.risk ? { ...initialValues.risk } : {};
    // Auto-heal corrupted/truncated plannedEntryPrice (e.g. truncated keystroke '9' vs entryPrice '9233')
    if (
      initialEntry > 0 &&
      (!initialRisk.plannedEntryPrice ||
        (initialRisk.plannedEntryPrice < initialEntry / 2 && Math.abs(initialEntry - initialRisk.plannedEntryPrice) > 50))
    ) {
      initialRisk.plannedEntryPrice = initialEntry;
    }

    // Format fills timestamps properly for datetime-local input (YYYY-MM-DDTHH:mm), sanitizing any duplicate MT5 exit fills
    const sanitizedInitialFills = sanitizeTradeFills(initialValues.fills || []).fills;
    const formattedFills = Array.isArray(sanitizedInitialFills)
      ? sanitizedInitialFills.map((f: any) => ({
          ...f,
          fee: f.fee ?? 0,
          timestamp: toLocalIsoDateTime(f.timestamp) || toLocalIsoDateTime(initialValues.entryTime) || currentLocalIsoDateTime(),
        }))
      : [];

    // Auto-populate entry & exit fills if trade is CLOSED but fills array was empty
    if (formattedFills.length === 0 && initialValues.status === 'CLOSED' && initialEntry > 0 && initialExit > 0) {
      formattedFills.push({
        fillId: `fill_entry_${Date.now()}_init`,
        type: 'ENTRY',
        price: initialEntry,
        quantity: initialQty,
        timestamp: toLocalIsoDateTime(initialValues.entryTime) || currentLocalIsoDateTime(),
        fee: (initialValues.simpleExecution?.brokerage || 0) / 2,
        notes: 'Initial position entry',
      });
      formattedFills.push({
        fillId: `fill_exit_${Date.now()}_init`,
        type: 'EXIT',
        price: initialExit,
        quantity: initialQty,
        timestamp: toLocalIsoDateTime(initialValues.exitTime) || currentLocalIsoDateTime(),
        fee: (initialValues.simpleExecution?.brokerage || 0) / 2,
        notes: 'Position close exit',
      });
    }

    let initialExchange = initialValues.exchange || 'NSE';
    let initialMarketSegment = initialValues.marketSegment || 'NSE_FNO';
    let initialAssetClass = initialValues.assetClass || 'FUTURES';

    const symUpper = (initialValues.symbol || '').toUpperCase();
    if (
      initialExchange === 'MCX' ||
      symUpper.startsWith('MCX:') ||
      /^(CRUDEOIL|NATGAS|NATURALGAS|GOLD|SILVER|COPPER|ZINC|NICKEL|ALUMINIUM|LEAD)/i.test(symUpper.replace(/^MCX:/i, ''))
    ) {
      initialExchange = 'MCX';
      initialMarketSegment = 'MCX';
      initialAssetClass = 'COMMODITY';
    }

    const cleanSymNoPrefix = symUpper.replace(/^(NSE|BSE|MCX|CDS):/, '');
    const isInrCurrDeriv = /^(USDINR|EURINR|GBPINR|JPYINR)/.test(cleanSymNoPrefix);
    const isForexOrUsd =
      !isInrCurrDeriv &&
      (initialValues.currency === 'USD' ||
        initialValues.currency === 'EUR' ||
        initialValues.currency === 'GBP' ||
        initialValues.currency === 'USDT' ||
        initialValues.assetClass === 'FOREX' ||
        initialValues.assetClass === 'CRYPTO' ||
        initialValues.marketSegment === 'FOREX' ||
        initialValues.marketSegment === 'CRYPTO' ||
        symUpper.includes('XAU') ||
        symUpper.includes('EUR') ||
        symUpper.includes('GBP') ||
        (Array.isArray(initialValues.tags) && (initialValues.tags.includes('ELEFIN') || initialValues.tags.includes('MT5'))));

    if (isForexOrUsd) {
      initialExchange = 'FOREX';
      initialMarketSegment = 'FOREX';
      initialAssetClass = 'FOREX';
    }

    const targetAccId = typeof initialValues.accountId === 'object'
      ? (initialValues.accountId?._id || initialValues.accountId?.id)
      : (initialValues.accountId || defaultAccountId);
    const matchedAcc = accounts.find((a: any) => (a.id || a._id) === targetAccId);

    let initialExec = initialValues.simpleExecution ? { ...initialValues.simpleExecution } : {};
    const isSpreadOnlyAccount =
      isForexOrUsd &&
      (matchedAcc?.broker === 'ELEFIN' ||
        matchedAcc?.profile?.executionAdapterKey === 'ELEFIN_MT5' ||
        matchedAcc?.accountType === 'PROP_FIRM' ||
        (Array.isArray(initialValues?.tags) && (initialValues.tags.includes('ELEFIN') || initialValues.tags.includes('MT5'))));

    if (isForexOrUsd) {
      if (Number(initialExec.brokerage) === 40 || (isSpreadOnlyAccount && Number(initialExec.brokerage) === 7)) {
        initialExec.brokerage = 0;
      }
      initialExec.exchangeFees = 0;
      initialExec.regulatoryFees = 0;
      initialExec.taxes = 0;
    }
    const hasItemizedFees =
      Number(initialExec.brokerage || 0) > 0 ||
      Number(initialExec.exchangeFees || 0) > 0 ||
      Number(initialExec.regulatoryFees || 0) > 0 ||
      Number(initialExec.taxes || 0) > 0;

    let shouldAutoFees = true;
    if (hasItemizedFees || isSpreadOnlyAccount) {
      shouldAutoFees = false;
    } else {
      let entryP = Number(initialExec.entryPrice) || Number(initialValues.calculated?.averageEntryPrice) || 0;
      let exitP = Number(initialExec.exitPrice) || Number(initialValues.calculated?.averageExitPrice) || undefined;
      let qty = Number(initialExec.quantity) || Number(initialValues.calculated?.closedQuantity) || Number(initialValues.calculated?.openQuantity) || 1;
      const mult = Number(initialExec.contractMultiplier) || 1;

      if (initialValues.executionMode === 'ADVANCED' && formattedFills.length > 0) {
        try {
          const fifo = calculateFIFOExecution(initialValues.direction, formattedFills, mult);
          entryP = fifo.weightedAvgEntryPrice.toNumber() || entryP;
          if (fifo.weightedAvgExitPrice) {
            exitP = fifo.weightedAvgExitPrice.toNumber();
          }
          qty = fifo.closedQuantity.toNumber() || fifo.openQuantity.toNumber() || qty;
        } catch {
          // keep derived
        }
      }

      if (entryP > 0 && qty > 0) {
        const brokerCode = matchedAcc?.broker || initialValues.accountId?.broker;
        const normBrokerCode = String(brokerCode || '').toUpperCase().replace(/[\s_-]/g, '');
        const feeModelKey = matchedAcc?.profile?.feeModelKey || (matchedAcc?.baseCurrency === 'INR' ? 'INDIA_STATUTORY' : 'FOREX_COMMISSION');
        const isInitialSingleOpen = initialValues.status === 'OPEN' && !exitP;
        const autoCharges = FeeModelRegistry.calculate(feeModelKey, {
          assetClass: initialAssetClass,
          marketSegment: initialMarketSegment,
          exchange: initialExchange,
          symbol: initialValues.symbol,
          tradeDate: initialValues.tradeDate,
          entryPrice: entryP,
          exitPrice: exitP,
          quantity: qty,
          contractMultiplier: mult,
          brokerFlatFeePerLeg: feeModelKey === 'INDIA_STATUTORY' ? (normBrokerCode === 'FINVASIA' ? 0 : 20) : undefined,
          broker: brokerCode,
          direction: initialValues.direction,
          currency: matchedAcc?.baseCurrency || initialValues?.currency,
          isSingleLeg: isInitialSingleOpen,
          legSide: isInitialSingleOpen ? (initialValues.direction === 'SHORT' ? 'SELL' : 'BUY') : undefined,
        });
        if (autoCharges) {
          initialExec = {
            ...initialExec,
            brokerage: autoCharges.brokerage,
            exchangeFees: autoCharges.exchangeFees,
            regulatoryFees: autoCharges.regulatoryFees,
            taxes: feeModelKey === 'FOREX_COMMISSION' ? 0 : autoCharges.taxes,
            otherFees: feeModelKey === 'FOREX_COMMISSION' ? autoCharges.taxes : (initialExec.otherFees || 0),
            entryPrice: entryP,
            exitPrice: exitP,
            quantity: qty,
            contractMultiplier: mult,
          };
        }
      }
    }

    let initialThesis = initialValues.thesis ? { ...initialValues.thesis } : {};
    if (Array.isArray(initialThesis.confluences)) {
      initialThesis.confluences = initialThesis.confluences.filter((c: string) => {
        if (!c || c.trim().length === 0) return false;
        const trimmed = c.trim();
        if (trimmed.length > 55) return false;
        if (/^\d+\.\s+/i.test(trimmed)) return false;
        if (/^(Phase \d|Bullish Trap|Bearish Trap|For a (Short|Long) Setup)/i.test(trimmed)) return false;
        return true;
      });
    }

    const accId = typeof initialValues.accountId === 'object'
      ? initialValues.accountId?.id || initialValues.accountId?._id
      : initialValues.accountId;

    return {
      values: {
        ...initialValues,
        preTradeChecklist: sanitizePreTradeChecklistSnapshot(initialValues.preTradeChecklist),
        accountId: accId || defaultAccountId || accounts[0]?.id || '',
        exchange: initialExchange,
        marketSegment: initialMarketSegment,
        assetClass: initialAssetClass,
        risk: initialRisk,
        thesis: initialThesis,
        simpleExecution: initialExec,
        fills: formattedFills,
        tagsInput: Array.isArray(initialValues.tags)
          ? initialValues.tags.join(', ')
          : (initialValues.tagsInput || ''),
        tradeDate: initialValues.tradeDate
          ? initialValues.tradeDate.split('T')[0]
          : new Date().toISOString().split('T')[0],
        entryTime: initialValues.entryTime
          ? toLocalIsoDateTime(initialValues.entryTime)
          : currentLocalIsoDateTime(),
        exitTime: initialValues.exitTime
          ? toLocalIsoDateTime(initialValues.exitTime)
          : (initialValues.status === 'OPEN' ? '' : currentLocalIsoDateTime()),
      },
      shouldAutoFees,
      executionMode: (initialValues.executionMode as 'SIMPLE' | 'ADVANCED') || 'SIMPLE',
      workflowMode: ((initialValues.thesis?.entryRationale ||
        initialValues.psychology?.notes ||
        (initialValues.fills && initialValues.fills.length > 0) ||
        (initialValues.attachments && initialValues.attachments.length > 0)) ? 'COMPREHENSIVE' : 'QUICK') as 'QUICK' | 'COMPREHENSIVE',
    };
  }

  const validPrefAcc =
    rememberedPrefs.preferredAccountId &&
    accounts.some((a: any) => (a.id || a._id) === rememberedPrefs.preferredAccountId)
      ? rememberedPrefs.preferredAccountId
      : undefined;

  const initialAccountId =
    defaultAccountId ||
    validPrefAcc ||
    accounts[0]?.id ||
    accounts[0]?._id ||
    '';

  const selectedAcc = accounts.find((a: any) => (a.id || a._id) === initialAccountId);
  const isForex = selectedAcc?.baseCurrency === 'USD' || selectedAcc?.profile?.marketRegion === 'GLOBAL' || selectedAcc?.accountType === 'PROP_FIRM';

  return {
    values: {
      accountId: initialAccountId,
      symbol: rememberedPrefs.preferredSymbol || (isForex ? 'EURUSD' : 'NIFTY'),
      assetClass: isForex ? 'FOREX' : 'FUTURES',
      exchange: isForex ? 'FOREX' : 'NSE',
      marketSegment: isForex ? 'FOREX' : 'NSE_FNO',
      direction: 'LONG',
      status: 'CLOSED',
      strategyId: rememberedPrefs.preferredStrategyId || '',
      tradeDate: new Date().toISOString().split('T')[0],
      entryTime: currentLocalIsoDateTime(),
      exitTime: currentLocalIsoDateTime(),
      session: deriveSessionFromTime(
        currentLocalIsoDateTime(),
        isForex ? 'FOREX' : 'NSE',
        isForex ? 'FOREX_SPOT' : 'NSE_FNO',
        isForex ? 'FOREX_24_5' : 'NSE',
        rememberedPrefs.preferredSymbol || (isForex ? 'XAUUSD' : 'NIFTY')
      ),
      tradeTitle: '',
      tagsInput: '',

      simpleExecution: {
        entryPrice: isForex ? 1.0850 : 24000,
        exitPrice: isForex ? 1.0890 : 24100,
        quantity: isForex ? 1.0 : 25,
        contractMultiplier: isForex ? 100000 : 1,
        brokerage: isForex ? 0 : 40,
        exchangeFees: isForex ? 0 : 30,
        regulatoryFees: isForex ? 0 : 5,
        taxes: isForex ? 0 : 80,
        otherFees: 0,
        explicitAdjustments: 0,
      },

      fills: [],

      risk: {
        plannedEntryPrice: isForex ? 1.0850 : 24000,
        initialStopLoss: isForex ? 1.0820 : 23940,
        plannedTarget: isForex ? 1.0910 : 24150,
        riskBudgetAmount: isForex ? 300 : 2500,
      },

      thesis: {
        preMarketBias: 'BULLISH',
        marketStructure: 'TRENDING_UP',
        entryRationale: '',
        confluences: ['BOS', 'FVG'],
      },

      psychology: {
        emotionBefore: 'CALM',
        emotionDuring: 'CONFIDENT',
        emotionAfter: 'DISCIPLINED',
        disciplineScore: 5,
        rulesFollowed: true,
        checklistCompleted: false,
        revengeTrading: false,
        overtrading: false,
        prematureExit: false,
        stopLossMoved: false,
        positionSizeViolation: false,
        mistakes: [],
        notes: '',
      },
    },
    shouldAutoFees: true,
    executionMode: (rememberedPrefs.preferredExecutionMode || 'SIMPLE') as 'SIMPLE' | 'ADVANCED',
    workflowMode: (rememberedPrefs.preferredWorkflow || 'QUICK') as 'QUICK' | 'COMPREHENSIVE',
  };
}

function TradeFormModalContent({
  isOpen,
  onClose,
  defaultAccountId,
  editTradeId,
  initialValues,
}: TradeFormModalProps) {
  const queryClient = useQueryClient();
  const muiTheme = useMuiTheme();
  const isDark = muiTheme.palette.mode === 'dark';
  const { user } = useAuth();
  const checklistEnforcementMode = user?.preTradeChecklistSettings?.enforcementMode || 'ADVISORY';
  const [preTradeChecklist, setPreTradeChecklist] = useState<IPreTradeChecklistSnapshot | null>(
    () => sanitizePreTradeChecklistSnapshot(initialValues?.preTradeChecklist) || null
  );
  const [preTradeVoiceNoteIds, setPreTradeVoiceNoteIds] = useState<string[]>([]);
  useEffect(() => {
    if (!isOpen) {
      setPreTradeVoiceNoteIds([]);
    }
  }, [isOpen]);
  const [isChecklistModalOpen, setIsChecklistModalOpen] = useState(false);
  const pendingSubmitDataRef = useRef<any>(null);
  const { scopedAccounts, queryParams, selectedAccountId: scopeAccountId } = useAccountScope();
  const effectiveDefaultAccountId = defaultAccountId || scopeAccountId;

  // Reference data with high-performance cache retention
  const { data: allAccounts = [] } = useQuery({
    queryKey: ['accounts'],
    queryFn: () => api.accounts.list(),
    staleTime: 5 * 60 * 1000,
  });
  const accounts = useMemo(
    () => (editTradeId ? allAccounts : scopedAccounts.length > 0 ? scopedAccounts : allAccounts),
    [editTradeId, scopedAccounts, allAccounts]
  );
  const { data: instruments = [] } = useQuery({
    queryKey: ['instruments', queryParams],
    queryFn: () => api.instruments.list(queryParams),
    staleTime: 10 * 60 * 1000,
  });
  const { data: strategies = [] } = useQuery({
    queryKey: ['strategies', queryParams],
    queryFn: () => api.strategies.list(queryParams),
    staleTime: 5 * 60 * 1000,
  });
  const { data: recentTradesResponse } = useQuery({
    queryKey: ['trades', 'recent-tilt', queryParams],
    queryFn: () => api.trades.list({ ...queryParams, limit: 20 }),
    staleTime: 60 * 1000,
  });
  const recentTrades = recentTradesResponse?.data || [];

  // When editing from ledger/tables where full attachments may not be populated, load full trade data
  const { data: fullTradeData } = useQuery({
    queryKey: ['trade', editTradeId],
    queryFn: () => api.trades.get(editTradeId!),
    enabled: Boolean(editTradeId && isOpen && (!initialValues?.attachments || initialValues.attachments.length === 0)),
    staleTime: 60 * 1000,
  });

  // Determine initial account and preferences safely
  const rememberedPrefs = useMemo(() => getRememberedTradePreferences(), []);

  // Compute optimized initial values once on mount
  const initialConfig = useMemo(
    () => buildInitialFormValues(initialValues, effectiveDefaultAccountId, accounts, rememberedPrefs),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  // Workflow mode: 'QUICK' for express trade logging; 'COMPREHENSIVE' for deep journaling
  const [workflowMode, setWorkflowMode] = useState<'QUICK' | 'COMPREHENSIVE'>(initialConfig.workflowMode);
  const [executionMode, setExecutionMode] = useState<'SIMPLE' | 'ADVANCED'>(initialConfig.executionMode);
  const [isAutoFees, setIsAutoFees] = useState(initialConfig.shouldAutoFees);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const [templateNotice, setTemplateNotice] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Staged chart screenshots (ready to be uploaded on save)
  const [stagedAttachments, setStagedAttachments] = useState<StagedAttachment[]>([]);
  const [existingAttachments, setExistingAttachments] = useState<IAttachment[]>(
    initialValues?.attachments && Array.isArray(initialValues.attachments) ? initialValues.attachments : []
  );
  const [isUploadingAttachments, setIsUploadingAttachments] = useState(false);

  useEffect(() => {
    if (fullTradeData?.attachments && Array.isArray(fullTradeData.attachments) && fullTradeData.attachments.length > 0) {
      setExistingAttachments(fullTradeData.attachments);
    }
  }, [fullTradeData]);

  const {
    register,
    handleSubmit,
    watch,
    setValue,
    reset,
    control,
    getValues,
    formState: { errors, isSubmitting, isDirty, dirtyFields },
  } = useForm<any>({
    defaultValues: initialConfig.values,
  });

  const fillsFieldArray = useFieldArray({
    control,
    name: 'fills',
  });

  // Watch form fields for live calculation previews
  const watchedDirection = watch('direction') || 'LONG';
  const watchedStatus = watch('status') || 'CLOSED';
  const watchedSimple = watch('simpleExecution');
  const watchedFills = watch('fills') || [];
  const watchedRisk = watch('risk');
  const watchedSymbol = watch('symbol');
  const watchedAccountId = watch('accountId');

  // Continuous Tilt Score calculation (advisory pre-trade alert)
  const watchedQty = watchedSimple?.quantity || 1;
  const tiltResult = useMemo(() => {
    if (!recentTrades || recentTrades.length === 0) return null;
    const mapped = recentTrades.map((t: any) => ({
      netPnL: t.calculated?.netPnL ?? 0,
      tradeDate: t.tradeDate,
      quantity: t.simpleExecution?.quantity ?? t.calculated?.closedQuantity ?? 1,
      exitDate: t.exitTime || t.tradeDate,
    }));

    const currentAccount = accounts.find((a: any) => a.id === watchedAccountId);
    const dailyLimit = currentAccount?.maxDailyLoss ?? 10000;

    return calculateContinuousTiltScore({
      recentTrades: mapped,
      proposedQuantity: Number(watchedQty) || 1,
      dailyLossLimit: dailyLimit,
    });
  }, [recentTrades, watchedQty, watchedAccountId, accounts]);

  // Sync form if initialValues changes dynamically while modal is open
  useEffect(() => {
    if (initialValues) {
      const config = buildInitialFormValues(initialValues, effectiveDefaultAccountId, accounts, rememberedPrefs);
      reset(config.values);
      setIsAutoFees(config.shouldAutoFees);
      if (config.executionMode) {
        setExecutionMode(config.executionMode);
      }
      if (config.workflowMode) {
        setWorkflowMode(config.workflowMode);
      }
      if (initialValues.attachments && Array.isArray(initialValues.attachments)) {
        setExistingAttachments(initialValues.attachments);
      }
      const validInitialChecklist = sanitizePreTradeChecklistSnapshot(initialValues.preTradeChecklist);
      if (validInitialChecklist) {
        setPreTradeChecklist(validInitialChecklist);
        setValue(
          'psychology.checklistCompleted',
          Boolean(validInitialChecklist.passedAllRequired && !validInitialChecklist.overridden),
          { shouldDirty: false }
        );
      } else {
        setPreTradeChecklist(null);
      }
    } else if (!editTradeId && accounts.length > 0) {
      // If fresh trade mounted before accounts were cached or scope changed, harmonize default accountId
      const currentAcc = getValues('accountId');
      const isCurrentValid =
        currentAcc && accounts.some((a: any) => (a.id || a._id) === currentAcc);
      if (!isCurrentValid) {
        const validPref =
          rememberedPrefs.preferredAccountId &&
          accounts.some((a: any) => (a.id || a._id) === rememberedPrefs.preferredAccountId)
            ? rememberedPrefs.preferredAccountId
            : undefined;
        const fallback =
          effectiveDefaultAccountId || validPref || accounts[0]?.id || accounts[0]?._id;
        if (fallback) {
          setValue('accountId', fallback, { shouldDirty: false });
        }
      }
    }
    setSubmitError(null);
  }, [initialValues, editTradeId, reset, effectiveDefaultAccountId, accounts, rememberedPrefs, getValues, setValue]);

  const handleDeleteExistingAttachment = async (attId: string) => {
    try {
      await api.attachments.delete(attId);
      setExistingAttachments((prev) => prev.filter((a) => a.id !== attId));
      queryClient.invalidateQueries({ queryKey: ['trades'] });
      queryClient.invalidateQueries({ queryKey: ['trade', editTradeId] });
      toast.success('Chart screenshot removed.');
    } catch (err: any) {
      toast.error(`Failed to delete chart screenshot: ${err.message || 'Server error'}`);
    }
  };

  const watchedStrategyId = watch('strategyId');
  const watchedAssetClass = watch('assetClass');
  const watchedMarketSegment = watch('marketSegment');
  const watchedExchange = watch('exchange');
  const watchedTradeDate = watch('tradeDate');

  // Selected account for broker identification & UI capabilities
  const selectedAccount = useMemo(() => {
    return accounts.find((a: any) => a.id === watchedAccountId);
  }, [accounts, watchedAccountId]);

  const formCaps = useMemo(() => {
    if (!selectedAccount) return resolveAccountUiCapabilities({ mode: 'ALL' }, accounts);
    return resolveAccountUiCapabilities(
      { mode: 'ACCOUNT', accountId: selectedAccount.id || selectedAccount._id },
      accounts
    );
  }, [selectedAccount, accounts]);

  const isSelectedAccountProp = formCaps.prop.isProp;

  // Auto-switch away from ADVANCED mode if account uses Hedging position model
  useEffect(() => {
    if (formCaps.position.isHedging && executionMode === 'ADVANCED') {
      setExecutionMode('SIMPLE');
    }
  }, [formCaps.position.isHedging, executionMode]);

  const { data: selectedPropHealth } = useQuery<any>({
    queryKey: ['prop-health-form', selectedAccount?.id],
    queryFn: () => api.accounts.getPropHealth(selectedAccount!.id),
    enabled: Boolean(isOpen && isSelectedAccountProp && selectedAccount?.id),
    staleTime: 15000,
  });

  // Live Prop Firm Pre-Trade Lot & Buffer Guardrail
  const propSizingGuardrail = useMemo(() => {
    if (!isSelectedAccountProp || !selectedAccount) return null;
    const initialBal = Number(selectedAccount.initialBalance || 100000);
    const currentBal = Number(selectedAccount.currentBalance || initialBal);
    const dailyPct = Number(selectedAccount.propFirmConfig?.dailyLossLimitPercent ?? 3);
    const maxPct = Number(selectedAccount.propFirmConfig?.maxLossLimitPercent ?? 10);

    const dailyBuffer = Number(
      selectedPropHealth?.dailyBufferRemaining ??
        selectedPropHealth?.rules?.dailyLoss?.remaining ??
        (currentBal * dailyPct) / 100
    );
    const maxBuffer = Number(
      selectedPropHealth?.maxLossBufferRemaining ??
        selectedPropHealth?.rules?.maxLoss?.remaining ??
        currentBal - initialBal * (1 - maxPct / 100)
    );

    const entryNum = Number(watchedSimple?.entryPrice || watchedRisk?.plannedEntryPrice || 0);
    const stopNum = Number(watchedRisk?.initialStopLoss || 0);
    const qtyNum = Number(watchedSimple?.quantity || 0);
    const multNum = Number(watchedSimple?.contractMultiplier || 1);
    const slDist = entryNum > 0 && stopNum > 0 ? Math.abs(entryNum - stopNum) : 0;

    const riskPerOneLot = slDist > 0 ? slDist * multNum : 0;
    const tradeSlRiskDollars = slDist > 0 ? slDist * qtyNum * multNum : Number(watchedRisk?.riskBudgetAmount || 0);
    const safeRiskDollars = Math.max(0, Math.min(dailyBuffer * 0.25, initialBal * 0.005));
    const safeLots = riskPerOneLot > 0 ? Number((safeRiskDollars / riskPerOneLot).toFixed(2)) : null;
    const maxBreachLots = riskPerOneLot > 0 ? Number(( Math.max(0, dailyBuffer * 0.95) / riskPerOneLot).toFixed(2)) : null;
    const bufferUsedPct = dailyBuffer > 0 ? Number(((tradeSlRiskDollars / dailyBuffer) * 100).toFixed(1)) : 100;
    const wouldBreachDaily = tradeSlRiskDollars >= dailyBuffer && dailyBuffer > 0;
    const wouldBreachMax = tradeSlRiskDollars >= maxBuffer && maxBuffer > 0;

    return {
      dailyBuffer,
      maxBuffer,
      tradeSlRiskDollars,
      safeRiskDollars,
      safeLots,
      maxBreachLots,
      bufferUsedPct,
      wouldBreachDaily,
      wouldBreachMax,
    };
  }, [isSelectedAccountProp, selectedAccount, selectedPropHealth, watchedSimple, watchedRisk]);

  // Advisory Prop Firm Rules Verification
  const propAdvisories = useMemo(() => {
    if (!selectedAccount) return [];
    const isProp =
      selectedAccount.accountType === 'PROP_FIRM' ||
      Boolean(selectedAccount.propFirm?.firmKey) ||
      Boolean(selectedAccount.propFirmConfig?.enabled);
    if (!isProp) return [];

    const warnings: string[] = [];
    const overrides = selectedAccount.propFirm?.ruleSetOverrides;
    const rules = selectedAccount.propFirmConfig?.rules;

    // 1. Mandatory Stop Loss
    const slRequired = overrides?.mandatoryStopLoss ?? rules?.stopLossRequired;
    const hasSl = Boolean(watchedRisk?.initialStopLoss && Number(watchedRisk.initialStopLoss) > 0);
    if (slRequired && !hasSl) {
      warnings.push('Mandatory Stop Loss: This prop firm requires an active stop loss. Missing SL will breach challenge rules.');
    }

    // 2. Weekend Holding
    const weekendAllowed = overrides?.holdWeekend ?? rules?.holdOverWeekend;
    if (weekendAllowed === false && watchedStatus === 'OPEN') {
      const now = new Date();
      if (now.getDay() === 5 || now.getDay() === 6 || now.getDay() === 0) {
        warnings.push('Weekend Holding Ban: Holding open positions over the weekend is strictly prohibited.');
      }
    }

    // 3. Overnight Holding
    const overnightAllowed = overrides?.holdOvernight;
    if (overnightAllowed === false && watchedStatus === 'OPEN') {
      warnings.push('Overnight Holding Ban: Intraday-only rule active. All positions must be closed before market close.');
    }

    // 4. Lot Cap
    const lotCap = overrides?.maxLotsOrContracts;
    if (lotCap && (watchedSimple?.quantity || 1) > lotCap) {
      warnings.push(`Lot Cap Exceeded: Trade size (${watchedSimple?.quantity} units) exceeds the firm limit of ${lotCap} contracts/lots.`);
    }

    // 5. News Trading
    const newsRestricted = overrides?.newsTradingRestriction;
    if (newsRestricted) {
      warnings.push('News Trading Embargo: Economic calendar restrictions active (no trading within embargo window).');
    }

    return warnings;
  }, [selectedAccount, watchedRisk, watchedSimple, watchedStatus]);

  // Selected strategy for rules and confluences
  const selectedStrategy = useMemo(() => {
    if (!watchedStrategyId) return null;
    return strategies.find((s: any) => s.id === watchedStrategyId || s._id === watchedStrategyId) || null;
  }, [strategies, watchedStrategyId]);

  // Strategy-aware sync: sync strategyName when strategy is selected
  const prevStrategyIdRef = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!watchedStrategyId || watchedStrategyId === prevStrategyIdRef.current) {
      prevStrategyIdRef.current = watchedStrategyId;
      return;
    }
    prevStrategyIdRef.current = watchedStrategyId;

    if (selectedStrategy) {
      if (selectedStrategy.name) {
        setValue('strategyName', selectedStrategy.name);
      }
    }
  }, [watchedStrategyId, selectedStrategy, setValue]);

  // Persist preferences safely when user actively changes symbol, account, strategy, workflow, or execution mode
  const lastSavedPrefsRef = useRef<string>('');
  useEffect(() => {
    if (!editTradeId && (watchedAccountId || watchedSymbol || watchedStrategyId)) {
      const key = `${watchedAccountId}|${watchedSymbol}|${watchedStrategyId}|${workflowMode}|${executionMode}`;
      if (lastSavedPrefsRef.current !== key) {
        lastSavedPrefsRef.current = key;
        saveRememberedTradePreferences({
          preferredAccountId: watchedAccountId,
          preferredSymbol: watchedSymbol,
          preferredWorkflow: workflowMode,
          preferredStrategyId: watchedStrategyId,
          preferredExecutionMode: executionMode,
        });
      }
    }
  }, [watchedAccountId, watchedSymbol, watchedStrategyId, workflowMode, executionMode, editTradeId]);

  // Auto statutory fee calculation
  const computeAutoCharges = () => {
    let entryP = Number(watchedSimple?.entryPrice) || 0;
    const rawExitP = Number(watchedSimple?.exitPrice) || 0;
    let exitP: number | undefined = watchedStatus === 'CLOSED' ? (rawExitP || entryP) : (rawExitP > 0 ? rawExitP : undefined);
    let qty = Number(watchedSimple?.quantity) || 1;
    const mult = Number(watchedSimple?.contractMultiplier) || 1;

    if (executionMode === 'ADVANCED' && watchedFills.length > 0) {
      try {
        const fifo = calculateFIFOExecution(watchedDirection, watchedFills, mult);
        entryP = fifo.weightedAvgEntryPrice.toNumber() || entryP;
        if (fifo.weightedAvgExitPrice) {
          exitP = fifo.weightedAvgExitPrice.toNumber();
        }
        qty = fifo.closedQuantity.toNumber() || fifo.openQuantity.toNumber() || qty;
      } catch {
        // Fallback to watchedSimple
      }
    }

    if (entryP > 0 && qty > 0) {
      const feeModelKey = selectedAccount?.profile?.feeModelKey || (selectedAccount?.baseCurrency === 'INR' ? 'INDIA_STATUTORY' : 'FOREX_COMMISSION');
      const normBroker = String(selectedAccount?.broker || '').toUpperCase().replace(/[\s_-]/g, '');
      const isSingleOpen = watchedStatus !== 'CLOSED' && !exitP;
      const isMt5Account =
        selectedAccount?.profile?.executionAdapterKey === 'ELEFIN_MT5' ||
        normBroker === 'ELEFIN' ||
        (Array.isArray(initialValues?.tags) && (initialValues.tags.includes('ELEFIN') || initialValues.tags.includes('MT5')));
      const isForexOrUsdTrade =
        selectedAccount?.baseCurrency !== 'INR' ||
        watchedAssetClass === 'FOREX' ||
        watchedAssetClass === 'CRYPTO';

      return FeeModelRegistry.calculate(feeModelKey, {
        assetClass: watchedAssetClass || 'EQUITY',
        marketSegment: watchedMarketSegment || 'NSE_EQ',
        exchange: watchedExchange,
        symbol: watchedSymbol,
        tradeDate: watchedTradeDate,
        entryPrice: entryP,
        exitPrice: exitP,
        quantity: qty,
        contractMultiplier: mult,
        brokerFlatFeePerLeg: feeModelKey === 'INDIA_STATUTORY' ? (normBroker === 'FINVASIA' ? 0 : 20) : undefined,
        broker: selectedAccount?.broker,
        direction: watchedDirection,
        currency: selectedAccount?.currency || selectedAccount?.baseCurrency || initialValues?.currency || 'USD',
        isSingleLeg: isSingleOpen,
        legSide: isSingleOpen ? (watchedDirection === 'SHORT' ? 'SELL' : 'BUY') : undefined,
        isMt5: isMt5Account,
        isSpreadOnly: isForexOrUsdTrade && (isMt5Account || selectedAccount?.accountType === 'PROP_FIRM' || normBroker === 'ELEFIN'),
        spreadPoints: watchedSimple?.spreadPoints,
      });
    }
    return null;
  };

  const handleResetAutoFees = () => {
    setIsAutoFees(true);
    const charges = computeAutoCharges();
    if (charges) {
      setValue('simpleExecution.brokerage', charges.brokerage, { shouldDirty: false });
      setValue('simpleExecution.exchangeFees', charges.exchangeFees, { shouldDirty: false });
      setValue('simpleExecution.regulatoryFees', charges.regulatoryFees, { shouldDirty: false });
      setValue('simpleExecution.taxes', charges.taxes, { shouldDirty: false });
    }
  };

  // Stable signature for fills to prevent infinite re-render loops from new array references
  const fillsSignature = useMemo(() => {
    if (!watchedFills || watchedFills.length === 0) return '';
    return watchedFills.map((f: any) => `${f.price}_${f.quantity}_${f.action}_${f.fee || 0}`).join('|');
  }, [watchedFills]);

  // Automatically recalculate fees when isAutoFees is active, with value guarding to eliminate re-render loops
  useEffect(() => {
    if (isAutoFees) {
      const charges = computeAutoCharges();
      if (charges) {
        const curSimple = getValues('simpleExecution') || {};
        if (
          curSimple.brokerage !== charges.brokerage ||
          curSimple.exchangeFees !== charges.exchangeFees ||
          curSimple.regulatoryFees !== charges.regulatoryFees ||
          curSimple.taxes !== charges.taxes
        ) {
          setValue('simpleExecution.brokerage', charges.brokerage, { shouldDirty: false });
          setValue('simpleExecution.exchangeFees', charges.exchangeFees, { shouldDirty: false });
          setValue('simpleExecution.regulatoryFees', charges.regulatoryFees, { shouldDirty: false });
          setValue('simpleExecution.taxes', charges.taxes, { shouldDirty: false });
        }
      }
    }
  }, [
    executionMode,
    isAutoFees,
    watchedAccountId,
    selectedAccount?.broker,
    watchedAssetClass,
    watchedMarketSegment,
    watchedExchange,
    watchedSymbol,
    watchedTradeDate,
    watchedDirection,
    watchedSimple?.entryPrice,
    watchedSimple?.exitPrice,
    watchedSimple?.quantity,
    watchedSimple?.contractMultiplier,
    watchedStatus,
    fillsSignature,
    setValue,
    getValues,
  ]);

  // Live P&L, Execution & Risk Computation using financial-engine
  let liveGross = 0;
  let liveCosts = 0;
  let liveNet = 0;
  let liveOutcome: any = 'BREAKEVEN';
  let positionExposure = 0;
  const multiplier = Number(watchedSimple?.contractMultiplier || 1);

  if (executionMode === 'SIMPLE' && watchedSimple) {
    try {
      const entryP = Number(watchedSimple.entryPrice) || 0;
      const exitP = watchedStatus === 'OPEN' ? undefined : (Number(watchedSimple.exitPrice) || undefined);
      const qty = Number(watchedSimple.quantity) || 1;

      positionExposure = entryP * qty * multiplier;

      const calc = calculateSimpleExecutionPnL(watchedDirection, {
        entryPrice: entryP,
        exitPrice: exitP,
        quantity: qty,
        contractMultiplier: multiplier,
        brokerage: Number(watchedSimple.brokerage) || 0,
        exchangeFees: Number(watchedSimple.exchangeFees) || 0,
        regulatoryFees: Number(watchedSimple.regulatoryFees) || 0,
        taxes: Number(watchedSimple.taxes) || 0,
        otherFees: Number(watchedSimple.otherFees) || 0,
        explicitAdjustments: Number(watchedSimple.explicitAdjustments) || 0,
      });

      liveGross = calc.grossPnLNumber;
      liveCosts = calc.totalCostsNumber;
      liveNet = calc.netPnLNumber;
      liveOutcome = watchedStatus === 'OPEN' ? 'OPEN' : calc.outcome;
    } catch {
      // Incomplete values during typing
    }
  } else if (executionMode === 'ADVANCED' && watchedFills.length > 0) {
    try {
      const fifo = calculateFIFOExecution(watchedDirection, watchedFills, multiplier);
      liveGross = Number(fifo.realizedGrossPnL.toFixed(2));
      const fifoCosts = Number(fifo.totalCosts.toFixed(2));
      const simpleCosts = Number(
        (
          (Number(watchedSimple?.brokerage) || 0) +
          (Number(watchedSimple?.exchangeFees) || 0) +
          (Number(watchedSimple?.regulatoryFees) || 0) +
          (Number(watchedSimple?.taxes) || 0) +
          (Number(watchedSimple?.otherFees) || 0)
        ).toFixed(2)
      );
      const explicitAdj = Number(watchedSimple?.explicitAdjustments) || 0;

      liveCosts = fifoCosts > 0 ? fifoCosts : simpleCosts;
      if (liveCosts === 0 && isAutoFees) {
        const auto = computeAutoCharges();
        if (auto) liveCosts = auto.totalCosts;
      }
      liveNet = Number((liveGross - liveCosts + explicitAdj).toFixed(2));
      liveOutcome = watchedStatus === 'OPEN' ? 'OPEN' : liveNet > 0 ? 'WIN' : liveNet < 0 ? 'LOSS' : 'BREAKEVEN';
      positionExposure = Number(fifo.weightedAvgEntryPrice.toFixed(2)) * fifo.closedQuantity.plus(fifo.openQuantity).toNumber() * multiplier;
    } catch {
      // Incomplete fills
    }
  }

  // Calculate live planned risk
  let plannedRiskAmount = Number(watchedRisk?.riskBudgetAmount) || 0;
  const pEntry = Number(
    workflowMode === 'QUICK'
      ? (watchedSimple?.entryPrice || watchedRisk?.plannedEntryPrice)
      : (watchedRisk?.plannedEntryPrice || watchedSimple?.entryPrice)
  ) || 0;
  const pStop = Number(watchedRisk?.initialStopLoss) || 0;
  const pTarget = Number(watchedRisk?.plannedTarget) || 0;

  if (!plannedRiskAmount && pEntry > 0 && pStop > 0) {
    const dist = Math.abs(pEntry - pStop);
    const qty = Number(watchedSimple?.quantity) || 1;
    plannedRiskAmount = dist * qty * multiplier;
  }

  const liveRealizedR = calculateRealizedRMultiple(liveNet, plannedRiskAmount);

  // Direction validity audit (prevents buying high with a stop above entry or selling low with stop below entry)
  let isDirectionValid = true;
  if (pEntry > 0 && pStop > 0) {
    if (watchedDirection === 'LONG' && pStop >= pEntry) {
      isDirectionValid = false;
    } else if (watchedDirection === 'SHORT' && pStop <= pEntry) {
      isDirectionValid = false;
    }
  }

  // Potential Reward-to-Risk ratio preview
  let plannedRewardRiskRatio: number | undefined;
  if (pEntry > 0 && pStop > 0 && pTarget > 0) {
    const riskDist = Math.abs(pEntry - pStop);
    const rewardDist = Math.abs(pTarget - pEntry);
    if (riskDist > 0) {
      plannedRewardRiskRatio = Number((rewardDist / riskDist).toFixed(2));
    }
  }

  // Strategy rule: warn if planned R:R is below strategy minimum
  const strategyRRWarning = useMemo(() => {
    if (!selectedStrategy?.minRiskReward || plannedRewardRiskRatio === undefined) return undefined;
    if (plannedRewardRiskRatio < selectedStrategy.minRiskReward) {
      return `Strategy Rule Warning: Planned R:R (1:${plannedRewardRiskRatio.toFixed(2)}) is below the playbook minimum required (1:${selectedStrategy.minRiskReward.toFixed(2)}) for ${selectedStrategy.name}.`;
    }
    return undefined;
  }, [selectedStrategy, plannedRewardRiskRatio]);

  // Mutations
  const createMutation = useMutation({
    mutationFn: (tradeData: any) => api.trades.create(tradeData),
  });

  const updateMutation = useMutation({
    mutationFn: (tradeData: any) => api.trades.update(editTradeId!, tradeData),
  });

  // Query templates for user custom templates
  const { data: allTemplatesData = [] } = useQuery<ITradeTemplate[]>({
    queryKey: ['templates'],
    queryFn: () => api.templates.list(),
    staleTime: 5 * 60 * 1000,
  });

  // Selected instrument for contract specifications & tick size
  const selectedInstrument = useMemo(() => {
    if (!watchedSymbol) return null;
    return instruments.find((i: any) => i.symbol?.toUpperCase() === watchedSymbol.toUpperCase()) || null;
  }, [instruments, watchedSymbol]);

  // Market-based rule-driven template state
  const [activeTemplate, setActiveTemplate] = useState<ITradeTemplate | null>(null);
  const [provenanceMap, setProvenanceMap] = useState<Record<string, ProvenanceSource>>({});
  const [manualSlHint, setManualSlHint] = useState<string | null>(null);
  const [missingStrategyName, setMissingStrategyName] = useState<string | null>(null);
  const [isCreatingStrategy, setIsCreatingStrategy] = useState(false);
  const [previousFormSnapshot, setPreviousFormSnapshot] = useState<any | null>(null);

  // Dynamic recomputation of SL and target when entryPrice or direction changes later
  const watchedEntryPrice = watch('simpleExecution.entryPrice');
  const prevEntryPriceRef = useRef<number | undefined>(undefined);
  const prevDirectionRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (!activeTemplate || activeTemplate.slRule.type === 'MANUAL') return;

    const entryNum = Number(watchedEntryPrice) || 0;
    const dir = watchedDirection;

    if (entryNum === prevEntryPriceRef.current && dir === prevDirectionRef.current) {
      return;
    }
    prevEntryPriceRef.current = entryNum;
    prevDirectionRef.current = dir;

    if (entryNum > 0 && dir) {
      const isSlRuleDerived = provenanceMap['risk.initialStopLoss'] === 'RULE' && !dirtyFields.risk?.initialStopLoss;
      const isTargetRuleDerived = provenanceMap['risk.plannedTarget'] === 'RULE' && !dirtyFields.risk?.plannedTarget;

      if (isSlRuleDerived || isTargetRuleDerived) {
        const tick = selectedInstrument?.tickSize || 0.05;
        const recomputed = resolveTemplate(activeTemplate, {
          symbol: watchedSymbol,
          assetClass: watchedAssetClass,
          direction: dir,
          entryPrice: entryNum,
          tickSize: tick,
        });

        if (isSlRuleDerived && recomputed.risk?.initialStopLoss) {
          setValue('risk.initialStopLoss', recomputed.risk.initialStopLoss, { shouldDirty: false });
        }
        if (isTargetRuleDerived && recomputed.risk?.plannedTarget) {
          setValue('risk.plannedTarget', recomputed.risk.plannedTarget, { shouldDirty: false });
        }
      }
    }
  }, [watchedEntryPrice, watchedDirection, activeTemplate, provenanceMap, dirtyFields, selectedInstrument, watchedSymbol, watchedAssetClass, setValue]);

  // Template handling: never overwrites dirty/edited fields, fills empty/untouched fields
  const handleApplyTemplatePatch = (patch: TemplatePatch, template: ITradeTemplate) => {
    const cur = getValues();
    setPreviousFormSnapshot(JSON.parse(JSON.stringify(cur)));

    const newProvenance: Record<string, ProvenanceSource> = { ...patch.provenance };

    // Trade title: fill if not dirty and empty or placeholder
    if (!dirtyFields.tradeTitle && patch.tradeTitle) {
      setValue('tradeTitle', patch.tradeTitle, { shouldDirty: true });
    } else {
      delete newProvenance['tradeTitle'];
    }

    // Direction: fill if template has direction and not dirty
    if (patch.direction && !dirtyFields.direction) {
      setValue('direction', patch.direction, { shouldDirty: true });
    }

    // Strategy matching (case-insensitive)
    if (template.strategyName) {
      const matched = strategies.find(
        (s: any) => (s.name || '').trim().toLowerCase() === template.strategyName!.trim().toLowerCase()
      );
      if (matched) {
        setValue('strategyId', matched.id || matched._id, { shouldDirty: true });
        setValue('strategyName', matched.name, { shouldDirty: true });
        setMissingStrategyName(null);
      } else {
        setMissingStrategyName(template.strategyName);
        setValue('strategyId', '', { shouldDirty: true });
        setValue('strategyName', template.strategyName, { shouldDirty: true });
      }
    }

    // Tags
    if (!dirtyFields.tagsInput && patch.tags && patch.tags.length > 0) {
      setValue('tagsInput', patch.tags.join(', '), { shouldDirty: true });
    }

    // Confluences
    if (patch.confluences && patch.confluences.length > 0) {
      const curConfs = cur.thesis?.confluences || [];
      const combined = Array.from(new Set([...curConfs, ...patch.confluences]));
      setValue('thesis.confluences', combined, { shouldDirty: true });
      setValue('psychology.checklistCompleted', true, { shouldDirty: true });
    }

    // Planned R:R
    if (patch.risk?.plannedRewardRiskRatio) {
      setValue('risk.plannedRewardRiskRatio', patch.risk.plannedRewardRiskRatio);
    }

    // Stop loss & target
    if (template.slRule.type === 'MANUAL') {
      setManualSlHint(patch.risk?.slHint || template.slRule.manualHint || 'Structure-based stop loss required');
    } else {
      setManualSlHint(null);
      if (patch.risk?.initialStopLoss && !dirtyFields.risk?.initialStopLoss) {
        setValue('risk.initialStopLoss', patch.risk.initialStopLoss, { shouldDirty: true });
      } else {
        delete newProvenance['risk.initialStopLoss'];
      }
      if (patch.risk?.plannedTarget && !dirtyFields.risk?.plannedTarget) {
        setValue('risk.plannedTarget', patch.risk.plannedTarget, { shouldDirty: true });
      } else {
        delete newProvenance['risk.plannedTarget'];
      }
    }

    // Trading session
    if (patch.session && !dirtyFields.session) {
      setValue('session', patch.session, { shouldDirty: true });
    }

    setActiveTemplate(template);
    setProvenanceMap(newProvenance);
    setTemplateNotice(`Setup template applied: "${template.name}". Set execution details.`);
    setTimeout(() => setTemplateNotice(null), 4000);
  };

  const handleUndoTemplate = () => {
    if (previousFormSnapshot) {
      if (previousFormSnapshot.tradeTitle !== undefined) setValue('tradeTitle', previousFormSnapshot.tradeTitle);
      if (previousFormSnapshot.direction !== undefined) setValue('direction', previousFormSnapshot.direction);
      if (previousFormSnapshot.strategyId !== undefined) setValue('strategyId', previousFormSnapshot.strategyId);
      if (previousFormSnapshot.strategyName !== undefined) setValue('strategyName', previousFormSnapshot.strategyName);
      if (previousFormSnapshot.tagsInput !== undefined) setValue('tagsInput', previousFormSnapshot.tagsInput);
      if (previousFormSnapshot.thesis?.confluences !== undefined) setValue('thesis.confluences', previousFormSnapshot.thesis.confluences);
      if (previousFormSnapshot.risk?.initialStopLoss !== undefined) setValue('risk.initialStopLoss', previousFormSnapshot.risk.initialStopLoss);
      if (previousFormSnapshot.risk?.plannedTarget !== undefined) setValue('risk.plannedTarget', previousFormSnapshot.risk.plannedTarget);
      if (previousFormSnapshot.risk?.plannedRewardRiskRatio !== undefined) setValue('risk.plannedRewardRiskRatio', previousFormSnapshot.risk.plannedRewardRiskRatio);
      if (previousFormSnapshot.session !== undefined) setValue('session', previousFormSnapshot.session);
    }
    setActiveTemplate(null);
    setProvenanceMap({});
    setManualSlHint(null);
    setMissingStrategyName(null);
    setPreviousFormSnapshot(null);
    toast.info('Template undone. Previous values restored.');
  };

  const [isAiAnalyzing, setIsAiAnalyzing] = useState(false);

  const handleAutoFillWithAi = async () => {
    if (!editTradeId) return;
    setIsAiAnalyzing(true);
    try {
      const res = await api.trades.analyzeAi(editTradeId, { force: true, autoApply: true });
      const aiData = res?.data;
      if (aiData) {
        // Switch to Comprehensive Journal view to reveal auto-filled thesis and psychology
        setWorkflowMode('COMPREHENSIVE');

        if (aiData.matchedStrategyId) {
          setValue('strategyId', String(aiData.matchedStrategyId), { shouldDirty: true });
        }
        if (aiData.matchedVariantKey) {
          setValue('setup.variantKey', aiData.matchedVariantKey, { shouldDirty: true });
          setValue('setup.variantStatus', 'CLASSIFIED', { shouldDirty: true });
        }
        if (aiData.entryReview?.summary) {
          setValue('thesis.entryRationale', aiData.entryReview.summary, { shouldDirty: true });
        }
        if (aiData.riskManagement?.summary) {
          setValue('thesis.stopLossRationale', aiData.riskManagement.summary, { shouldDirty: true });
        }
        if (aiData.exitReview?.summary) {
          setValue('thesis.exitRationale', aiData.exitReview.summary, { shouldDirty: true });
        }
        if (aiData.marketStructure) {
          setValue('thesis.marketStructure', aiData.marketStructure, { shouldDirty: true });
        }
        if (aiData.chartAnalysis?.summary) {
          setValue('thesis.higherTimeframeContext', aiData.chartAnalysis.summary, { shouldDirty: true });
        }
        if (Array.isArray(aiData.chartAnalysis?.confluences)) {
          setValue('thesis.confluences', aiData.chartAnalysis.confluences as any, { shouldDirty: true });
        }
        if (aiData.disciplineScore) {
          setValue('psychology.disciplineScore', aiData.disciplineScore, { shouldDirty: true });
        }
        if (aiData.lessonsLearned) {
          setValue('psychology.lessonsLearned', aiData.lessonsLearned, { shouldDirty: true });
        }
        if (Array.isArray(aiData.identifiedMistakes)) {
          setValue('psychology.mistakes', aiData.identifiedMistakes, { shouldDirty: true });
        }
        if (Array.isArray(aiData.suggestedTags)) {
          const currentTags = getValues('tags') || [];
          const combined = Array.from(new Set([...currentTags, ...aiData.suggestedTags]));
          setValue('tags', combined, { shouldDirty: true });
        }

        queryClient.invalidateQueries({ queryKey: ['trade', editTradeId] });
        queryClient.invalidateQueries({ queryKey: ['trades'] });
        toast.success('Trade form auto-filled with AI analysis.');
      }
    } catch (err: any) {
      toast.error(err.message || 'Failed to auto-fill trade form with AI');
    } finally {
      setIsAiAnalyzing(false);
    }
  };

  const handleCreateMissingStrategy = async (strategyName: string) => {
    if (!strategyName || isCreatingStrategy) return;
    try {
      setIsCreatingStrategy(true);

      // Check if strategy already exists in current list (case-insensitive)
      let targetStrategy = strategies.find(
        (s: any) => (s.name || '').trim().toLowerCase() === strategyName.trim().toLowerCase()
      );

      if (!targetStrategy) {
        try {
          const res = await api.strategies.create({
            name: strategyName.trim(),
            description: activeTemplate?.description || `Playbook strategy for ${strategyName}`,
            tags: activeTemplate?.tags || [],
            entryRules: activeTemplate?.confluences || [],
            minRiskReward: activeTemplate?.minRR || 1.5,
          });
          targetStrategy = res?.data || res;
        } catch (createErr: any) {
          // If server reports it already exists (409), refetch the list and find it
          const freshList = await api.strategies.list();
          targetStrategy = freshList.find(
            (s: any) => (s.name || '').trim().toLowerCase() === strategyName.trim().toLowerCase()
          );
          if (!targetStrategy) {
            throw createErr;
          }
        }
      }

      const stratId = targetStrategy?.id || targetStrategy?._id;
      if (!stratId) {
        throw new Error('Strategy was created but no ID was returned');
      }

      // Update React Query cache immediately so dropdown has the new option
      queryClient.setQueryData(['strategies'], (old: any[] = []) => {
        const alreadyInList = old.some((s: any) => (s.id || s._id) === stratId);
        return alreadyInList ? old : [...old, targetStrategy];
      });
      await queryClient.invalidateQueries({ queryKey: ['strategies'] });

      // Update form values with both strategyId and strategyName
      setValue('strategyId', stratId, { shouldDirty: true });
      setValue('strategyName', targetStrategy.name || strategyName, { shouldDirty: true });

      // Clear missingStrategyName so the helper button disappears
      setMissingStrategyName(null);

      toast.success(`Strategy "${strategyName}" created and linked to trade!`);
    } catch (err: any) {
      console.error('Error creating strategy from template:', err);
      toast.error(err?.message || 'Failed to create strategy playbook');
    } finally {
      setIsCreatingStrategy(false);
    }
  };

  const handleSelectTemplate = (template: any) => {
    const matchBuiltIn = BUILT_IN_TEMPLATES.find((t) => t.id === template.id);
    const targetTemplate: ITradeTemplate = matchBuiltIn || {
      id: template.id || `custom-${Date.now()}`,
      name: template.name,
      description: template.description || 'Custom template',
      group: 'PRICE_ACTION',
      markets: [watch('assetClass') || 'FUTURES'],
      slRule: { type: 'PERCENT', value: 0.5 },
      minRR: 2.0,
      titlePattern: `${watch('symbol') || 'Trade'} {DIR}`,
      tags: template.tags || [],
      confluences: template.confluences || [],
      isBuiltIn: false,
    };

    const patch = resolveTemplate(targetTemplate, {
      symbol: watch('symbol'),
      assetClass: watch('assetClass'),
      direction: watch('direction'),
      entryPrice: Number(watch('simpleExecution.entryPrice')) || undefined,
      tickSize: selectedInstrument?.tickSize || 0.05,
    });
    handleApplyTemplatePatch(patch, targetTemplate);
  };

  const handleResetDefaults = () => {
    const prefs = getRememberedTradePreferences();
    const validPref =
      prefs.preferredAccountId &&
      accounts.some((a: any) => (a.id || a._id) === prefs.preferredAccountId)
        ? prefs.preferredAccountId
        : undefined;
    const acc =
      effectiveDefaultAccountId || validPref || accounts[0]?.id || accounts[0]?._id || '';
    const targetAccount = accounts.find((a) => (a.id || a._id) === acc);
    const targetIsForex =
      targetAccount?.profile?.sessionCalendarKey === 'FOREX_24_5' ||
      targetAccount?.baseCurrency === 'USD' ||
      /elefin|the5ers/i.test(targetAccount?.broker || '');
    reset({
      accountId: acc,
      symbol: targetIsForex ? 'XAUUSD' : 'NIFTY',
      assetClass: targetIsForex ? 'FOREX' : 'FUTURES',
      exchange: targetIsForex ? 'FOREX' : 'NSE',
      marketSegment: targetIsForex ? 'FOREX' : 'NSE_FNO',
      direction: 'LONG',
      status: 'CLOSED',
      strategyId: '',
      tradeDate: new Date().toISOString().split('T')[0],
      entryTime: currentLocalIsoDateTime(),
      exitTime: currentLocalIsoDateTime(),
      session: deriveSessionFromTime(
        currentLocalIsoDateTime(),
        targetIsForex ? 'FOREX' : 'NSE',
        targetIsForex ? 'FOREX_SPOT' : 'NSE_FNO',
        targetIsForex ? 'FOREX_24_5' : 'NSE',
        targetIsForex ? 'XAUUSD' : 'NIFTY'
      ),
      tradeTitle: '',
      tagsInput: '',

      simpleExecution: {
        entryPrice: 24000,
        exitPrice: 24100,
        quantity: 25,
        contractMultiplier: 1,
        brokerage: 40,
        exchangeFees: 30,
        regulatoryFees: 5,
        taxes: 80,
        otherFees: 0,
        explicitAdjustments: 0,
      },

      fills: [],

      risk: {
        plannedEntryPrice: 24000,
        initialStopLoss: 23940,
        plannedTarget: 24150,
        riskBudgetAmount: 2500,
      },

      thesis: {
        preMarketBias: 'BULLISH',
        marketStructure: 'TRENDING_UP',
        entryRationale: '',
        confluences: ['BOS', 'FVG'],
      },

      psychology: {
        emotionBefore: 'CALM',
        emotionDuring: 'CONFIDENT',
        emotionAfter: 'DISCIPLINED',
        disciplineScore: 5,
        rulesFollowed: true,
        checklistCompleted: false,
        revengeTrading: false,
        overtrading: false,
        prematureExit: false,
        stopLossMoved: false,
        positionSizeViolation: false,
        mistakes: [],
        notes: '',
      },
    });
    setExecutionMode('SIMPLE');
    setWorkflowMode('QUICK');
  };

  const getCurrentFormStateForTemplate = () => {
    const vals = getValues();
    return {
      assetClass: vals.assetClass,
      direction: vals.direction,
      strategyName: selectedStrategy?.name || vals.strategyName,
      entryPrice: Number(vals.simpleExecution?.entryPrice) || undefined,
      initialStopLoss: Number(vals.risk?.initialStopLoss) || undefined,
      plannedTarget: Number(vals.risk?.plannedTarget) || undefined,
      plannedRR: plannedRewardRiskRatio,
      tags: vals.tagsInput
        ? vals.tagsInput.split(',').map((t: string) => t.trim().toUpperCase()).filter(Boolean)
        : [],
      confluences: vals.thesis?.confluences || [],
    };
  };

  // Safe dismiss with unsaved changes verification
  const handleRequestClose = () => {
    if (isDirty) {
      setDiscardConfirmOpen(true);
    } else {
      onClose();
    }
  };

  const handleConfirmDiscard = () => {
    setDiscardConfirmOpen(false);
    onClose();
  };

  // Submission handler (accepts optional freshly verified checklist snapshot for strict gate resume)
  const executeTradeSubmit = async (data: any, overrideChecklist?: IPreTradeChecklistSnapshot | null) => {
    const activeChecklist =
      sanitizePreTradeChecklistSnapshot(overrideChecklist !== undefined ? overrideChecklist : preTradeChecklist) ||
      null;
    const isLiveEntry = data.status === 'OPEN' || data.status === 'PLANNED';

    // Strict Gate: Intercept new OPEN / PLANNED entries if checklist hasn't been completed yet
    if (!editTradeId && isLiveEntry && checklistEnforcementMode === 'STRICT' && !activeChecklist) {
      pendingSubmitDataRef.current = data;
      setIsChecklistModalOpen(true);
      toast.info('Strict Pre-Trade Gate: complete your checklist before saving this entry.');
      return;
    }

    const tags = data.tagsInput
      ? data.tagsInput
          .split(',')
          .map((t: string) => t.trim().toUpperCase())
          .filter(Boolean)
      : [];

    // In advanced execution mode, ensure simpleExecution holds the calculated average prices
    let simpleExecPayload = { ...data.simpleExecution };
    if (executionMode === 'ADVANCED' && watchedFills.length > 0) {
      try {
        const fifo = calculateFIFOExecution(data.direction, watchedFills, multiplier);
        simpleExecPayload.entryPrice = Number(fifo.weightedAvgEntryPrice.toFixed(4));
        if (fifo.weightedAvgExitPrice) {
          simpleExecPayload.exitPrice = Number(fifo.weightedAvgExitPrice.toFixed(4));
        }
        simpleExecPayload.quantity = fifo.closedQuantity.plus(fifo.openQuantity).toNumber();
      } catch {
        // Fallback to existing
      }
    }

    const hasItemizedInPayload =
      Number(simpleExecPayload.brokerage || 0) > 0 ||
      Number(simpleExecPayload.exchangeFees || 0) > 0 ||
      Number(simpleExecPayload.regulatoryFees || 0) > 0 ||
      Number(simpleExecPayload.taxes || 0) > 0;

    if (!hasItemizedInPayload && isAutoFees) {
      const auto = computeAutoCharges();
      if (auto) {
        simpleExecPayload.brokerage = auto.brokerage;
        simpleExecPayload.exchangeFees = auto.exchangeFees;
        simpleExecPayload.regulatoryFees = auto.regulatoryFees;
        simpleExecPayload.taxes = auto.taxes;
      }
    }

    // Ensure plannedEntryPrice in risk is synced with entry price in Quick mode
    const finalRisk = { ...data.risk };
    if (workflowMode === 'QUICK' && simpleExecPayload.entryPrice) {
      finalRisk.plannedEntryPrice = simpleExecPayload.entryPrice;
    }
    if (!finalRisk.riskBudgetAmount && plannedRiskAmount > 0) {
      finalRisk.plannedRiskAmount = plannedRiskAmount;
      finalRisk.estimatedRiskAmount = plannedRiskAmount;
    }
    if (liveRealizedR !== undefined) {
      finalRisk.realizedRMultiple = liveRealizedR;
    }

    const finalEntryTime = data.entryTime
      ? fromLocalIsoDateTime(data.entryTime) || new Date(data.entryTime).toISOString()
      : new Date().toISOString();
    const finalExitTime = data.exitTime && data.status !== 'OPEN'
      ? fromLocalIsoDateTime(data.exitTime) || new Date(data.exitTime).toISOString()
      : undefined;

    // Sanitize fills payloads and deduplicate excess exit fills
    const mappedFills = Array.isArray(data.fills)
      ? data.fills.map((f: any) => ({
          ...f,
          fee: Number(f.fee) || 0,
          price: Number(f.price) || 0,
          quantity: Number(f.quantity) || 0,
          timestamp: f.timestamp
            ? fromLocalIsoDateTime(f.timestamp) || new Date(f.timestamp).toISOString()
            : finalEntryTime,
        }))
      : [];
    const sanitizedFills = sanitizeTradeFills(mappedFills).fills;

    let finalFills = sanitizedFills;
    const entryP = Number(simpleExecPayload.entryPrice);
    const exitP = Number(simpleExecPayload.exitPrice);
    const fillQty = Number(simpleExecPayload.quantity || 1);
    if (finalFills.length === 0 && data.status === 'CLOSED' && entryP > 0 && exitP > 0) {
      finalFills = [
        {
          fillId: `fill_entry_${Date.now()}_auto`,
          type: 'ENTRY',
          price: entryP,
          quantity: fillQty,
          timestamp: finalEntryTime,
          fee: (Number(simpleExecPayload.brokerage) || 0) / 2,
          notes: 'Initial position entry',
        },
        {
          fillId: `fill_exit_${Date.now()}_auto`,
          type: 'EXIT',
          price: exitP,
          quantity: fillQty,
          timestamp: finalExitTime || new Date().toISOString(),
          fee: (Number(simpleExecPayload.brokerage) || 0) / 2,
          notes: 'Position close exit',
        },
      ];
    }

    // Auto-harmonize exchange, marketSegment, and assetClass for MCX / Commodities
    let finalExchange = data.exchange || 'NSE';
    let finalMarketSegment = data.marketSegment || 'NSE_FNO';
    let finalAssetClass = data.assetClass || 'FUTURES';
    const subSymUpper = (data.symbol || '').toUpperCase();
    if (
      finalExchange === 'MCX' ||
      subSymUpper.startsWith('MCX:') ||
      /^(CRUDEOIL|NATGAS|NATURALGAS|GOLD|SILVER|COPPER|ZINC|NICKEL|ALUMINIUM|LEAD)/i.test(subSymUpper.replace(/^MCX:/i, ''))
    ) {
      finalExchange = 'MCX';
      finalMarketSegment = 'MCX';
      finalAssetClass = 'COMMODITY';
    }

    const payload = {
      ...data,
      entryTime: finalEntryTime,
      exitTime: finalExitTime,
      exchange: finalExchange,
      marketSegment: finalMarketSegment,
      assetClass: finalAssetClass,
      risk: finalRisk,
      fills: finalFills,
      templateId: activeTemplate?.id || data.templateId || undefined,
      simpleExecution: simpleExecPayload,
      tags,
      executionMode,
      ...(preTradeVoiceNoteIds.length > 0 && !editTradeId ? { preTradeVoiceNoteIds } : {}),
      ...(activeChecklist
        ? {
            preTradeChecklist: activeChecklist,
            psychology: {
              ...(data.psychology || {}),
              checklistCompleted: Boolean(activeChecklist.passedAllRequired && !activeChecklist.overridden),
            },
          }
        : {}),
    };
    if (!finalExitTime) {
      delete payload.exitTime;
    }
    if (!activeChecklist) {
      delete payload.preTradeChecklist;
    }
    delete payload.tagsInput;

    // If template has a strategy that wasn't explicitly created via the button, auto-create it now
    if (!payload.strategyId && missingStrategyName) {
      try {
        let autoStrat = strategies.find(
          (s: any) => (s.name || '').trim().toLowerCase() === missingStrategyName.trim().toLowerCase()
        );
        if (!autoStrat) {
          const res = await api.strategies.create({
            name: missingStrategyName.trim(),
            description: activeTemplate?.description || `Playbook strategy for ${missingStrategyName}`,
            tags: activeTemplate?.tags || [],
            entryRules: activeTemplate?.confluences || [],
            minRiskReward: activeTemplate?.minRR || 1.5,
          });
          autoStrat = res?.data || res;
        }
        const sid = autoStrat?.id || autoStrat?._id;
        if (sid) {
          payload.strategyId = sid;
          payload.strategyName = autoStrat.name || missingStrategyName;
          queryClient.invalidateQueries({ queryKey: ['strategies'] });
        }
      } catch (err) {
        console.warn('Auto-create strategy on submit skipped:', err);
      }
    }

    if (!payload.strategyId) delete payload.strategyId;
    if (!payload.instrumentId) delete payload.instrumentId;
    if (!payload.templateId) delete payload.templateId;

    try {
      setIsUploadingAttachments(true);
      setSubmitError(null);
      let targetTradeId = editTradeId;
      if (editTradeId) {
        await updateMutation.mutateAsync(payload);
      } else {
        const res = await createMutation.mutateAsync(payload);
        targetTradeId = res?.data?.id || res?.data?._id || res?.id || res?._id;
      }

      // Upload staged chart screenshots linked to this trade
      if (targetTradeId && stagedAttachments.length > 0) {
        for (const staged of stagedAttachments) {
          try {
            await api.attachments.upload(targetTradeId, staged.file, {
              category: staged.category,
              caption: staged.caption,
              timeframe: staged.timeframe,
            });
          } catch (uploadErr) {
            console.error('Failed to upload chart screenshot:', uploadErr);
          }
        }
      }

      // Clean up object URLs
      stagedAttachments.forEach((s) => {
        try {
          URL.revokeObjectURL(s.previewUrl);
        } catch {
          // ignore
        }
      });
      setStagedAttachments([]);

      queryClient.invalidateQueries({ queryKey: ['trades'] });
      if (targetTradeId) {
        queryClient.invalidateQueries({ queryKey: ['trade', targetTradeId] });
      }
      queryClient.invalidateQueries({ queryKey: ['dashboard-stats'] });
      queryClient.invalidateQueries({ queryKey: ['accounts'] });
      queryClient.invalidateQueries({ queryKey: ['strategies'] });
      queryClient.invalidateQueries({ queryKey: ['templates'] });

      // Reset form state so isDirty becomes false and close modal cleanly
      reset();
      onClose();
      toast.success(editTradeId ? 'Trade updated successfully.' : 'Trade added successfully.');
    } catch (err: any) {
      console.error('Error saving trade:', err);
      const msg = formatTradeSubmitError(err);
      setSubmitError(msg);
      toast.error(msg);
    } finally {
      setIsUploadingAttachments(false);
    }
  };

  const onInvalid = (errors: any) => {
    const errorKeys = Object.keys(errors);
    if (errorKeys.length > 0) {
      const firstKey = errorKeys[0];
      const errorObj = errors[firstKey];
      const message = errorObj?.message || errorObj?.root?.message || `Please check the ${firstKey} field.`;
      toast.warning(`Validation: ${message}`);
    } else {
      toast.warning('Please correct the validation errors in the form.');
    }
  };

  return (
    <>
      <Dialog
        open={isOpen}
        onClose={handleRequestClose}
        maxWidth="lg"
        fullWidth
        scroll="paper"
        aria-labelledby="trade-entry-dialog-title"
        slotProps={{
          paper: {
            sx: {
              borderRadius: 3,
              maxHeight: '94vh',
              border: `1px solid ${muiTheme.palette.divider}`,
              backgroundImage: 'none',
              boxShadow: isDark
                ? '0 24px 48px -12px rgba(0, 0, 0, 0.8), 0 0 0 1px rgba(255, 255, 255, 0.08)'
                : '0 24px 48px -12px rgba(15, 23, 42, 0.25), 0 0 0 1px rgba(0, 0, 0, 0.05)',
            },
          },
          backdrop: {
            sx: {
              backdropFilter: 'blur(6px)',
              backgroundColor: isDark ? 'rgba(3, 7, 18, 0.75)' : 'rgba(15, 23, 42, 0.5)',
            },
          },
        }}
      >
        {/* Modal Header */}
        <DialogTitle
          id="trade-entry-dialog-title"
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 1.5,
            px: 3,
            py: 2,
            borderBottom: `1px solid ${muiTheme.palette.divider}`,
            backgroundColor: isDark ? 'rgba(15, 23, 42, 0.85)' : 'rgba(248, 250, 252, 0.95)',
          }}
        >
          {/* Title & Badge */}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <Box
              sx={{
                width: 38,
                height: 38,
                borderRadius: 2,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                backgroundColor: isDark ? 'rgba(16, 185, 129, 0.15)' : 'rgba(16, 185, 129, 0.12)',
                color: muiTheme.palette.primary.main,
                border: `1px solid ${isDark ? 'rgba(16, 185, 129, 0.3)' : 'rgba(16, 185, 129, 0.2)'}`,
              }}
            >
              <BoltRounded sx={{ fontSize: 22 }} />
            </Box>
            <Box>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Typography variant="h6" sx={{ fontWeight: 800, fontSize: '1.125rem', letterSpacing: '-0.02em' }}>
                  {editTradeId ? 'Edit Trade Record' : 'Record New Trade'}
                </Typography>
                <Chip
                  size="small"
                  label={formCaps.position.isHedging ? 'Ticket-Based (Hedging)' : executionMode === 'ADVANCED' ? 'FIFO Multi-Fill' : 'Simple Fill'}
                  sx={{
                    height: 20,
                    fontSize: '0.6875rem',
                    fontWeight: 700,
                    fontFamily: `'JetBrains Mono', monospace`,
                    backgroundColor: executionMode === 'ADVANCED' ? 'rgba(99, 102, 241, 0.15)' : 'rgba(16, 185, 129, 0.15)',
                    color: executionMode === 'ADVANCED' ? '#818cf8' : '#34d399',
                    border: `1px solid ${executionMode === 'ADVANCED' ? 'rgba(99, 102, 241, 0.3)' : 'rgba(16, 185, 129, 0.3)'}`,
                  }}
                />
                <HelpHint hintKey="trade.form.fifo" />
              </Box>
              <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary }}>
                High-precision execution auditing, live risk metrics & psychological tracking
              </Typography>
            </Box>
          </Box>

          {/* Header Controls: Workflow Mode Toggle + Templates + Execution Switch */}
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
            {/* Express vs Comprehensive Workflow Switcher */}
            <ToggleButtonGroup
              size="small"
              value={workflowMode}
              exclusive
              onChange={(_e, val) => val && setWorkflowMode(val)}
              sx={{
                height: 32,
                backgroundColor: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(0, 0, 0, 0.04)',
                border: `1px solid ${muiTheme.palette.divider}`,
                borderRadius: 2,
                '& .MuiToggleButton-root': {
                  px: 1.5,
                  py: 0.5,
                  fontSize: '0.75rem',
                  fontWeight: 700,
                  textTransform: 'none',
                  gap: 0.75,
                  border: 'none',
                  '&.Mui-selected': {
                    backgroundColor: muiTheme.palette.primary.main,
                    color: '#fff',
                    '&:hover': {
                      backgroundColor: muiTheme.palette.primary.dark,
                    },
                  },
                },
              }}
            >
              <ToggleButton value="QUICK">
                <BoltRounded sx={{ fontSize: 16 }} />
                Express Entry
              </ToggleButton>
              <ToggleButton value="COMPREHENSIVE">
                <MenuBookRounded sx={{ fontSize: 16 }} />
                Comprehensive Journal
              </ToggleButton>
            </ToggleButtonGroup>

            {/* Template Selector */}
            <TradeTemplateSelector
              onSelectTemplate={handleSelectTemplate}
              onResetDefaults={handleResetDefaults}
              getCurrentFormStateForTemplate={getCurrentFormStateForTemplate}
            />

            {/* AI Auto-Fill Form Button */}
            {editTradeId && (
              <Tooltip title="Auto-fill setup, thesis, psychology, and mistake audit using Gemini AI">
                <Button
                  size="small"
                  variant="outlined"
                  color="secondary"
                  disabled={isAiAnalyzing}
                  onClick={handleAutoFillWithAi}
                  startIcon={isAiAnalyzing ? <CircularProgress size={14} color="inherit" /> : <AutoAwesomeRounded sx={{ fontSize: 16 }} />}
                  sx={{
                    height: 32,
                    textTransform: 'none',
                    fontWeight: 700,
                    fontSize: '0.75rem',
                    borderRadius: 2,
                    px: 1.5,
                  }}
                >
                  {isAiAnalyzing ? 'Auto-filling...' : 'Auto-Fill with AI'}
                </Button>
              </Tooltip>
            )}

            {/* Close Button */}
            <IconButton
              size="small"
              onClick={handleRequestClose}
              sx={{
                color: muiTheme.palette.text.secondary,
                '&:hover': {
                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.06)',
                  color: muiTheme.palette.text.primary,
                },
              }}
            >
              <CloseRounded fontSize="small" />
            </IconButton>
          </Box>
        </DialogTitle>

        {/* Real-Time Financial Calculations Ribbon */}
        <Box sx={{ px: 3, pt: 2.5, pb: 1 }}>
          <TradeCalculationBanner
            grossPnL={liveGross}
            totalCosts={liveCosts}
            netPnL={liveNet}
            outcome={liveOutcome}
            currency={formCaps.currency.code || selectedAccount?.currency || selectedAccount?.baseCurrency || 'USD'}
            realizedR={liveRealizedR}
            plannedRisk={plannedRiskAmount}
            status={watchedStatus}
            isDirectionValid={isDirectionValid}
            rewardRiskRatio={plannedRewardRiskRatio}
            positionValue={positionExposure}
            isAutoFees={isAutoFees}
            onResetAutoFees={handleResetAutoFees}
            strategyRRWarning={strategyRRWarning}
            costLabel={formCaps.fees.costLabel}
            isForexOrCfd={formCaps.fees.showCommissionSwap || selectedAccount?.baseCurrency !== 'INR' || watchedAssetClass === 'FOREX' || watchedAssetClass === 'CRYPTO'}
            spreadPoints={watchedSimple?.spreadPoints}
            spreadCost={watchedSimple?.spreadCost || (watchedSimple?.spreadPoints ? Number((Number(watchedSimple.spreadPoints) * multiplier * (Number(watchedSimple.quantity) || 1)).toFixed(2)) : undefined)}
            excursion={initialValues?.calculated?.excursion}
          />

          {templateNotice && (
            <Alert
              severity="success"
              icon={<CheckCircleRounded fontSize="small" />}
              sx={{ mt: 1.5, py: 0.5, borderRadius: 2, fontSize: '0.8125rem' }}
            >
              {templateNotice}
            </Alert>
          )}
        </Box>

        {/* Modal Body / Scrollable Form */}
        <form onSubmit={handleSubmit((d) => executeTradeSubmit(d), onInvalid)} noValidate>
          <DialogContent
            sx={{
              p: 3,
              pt: 1.5,
              display: 'flex',
              flexDirection: 'column',
              gap: 2.5,
            }}
          >
            {submitError && (
              <Alert severity="error" onClose={() => setSubmitError(null)}>
                {submitError}
              </Alert>
            )}

            {/* Pre-Trade Execution Checklist Readiness Bar (for OPEN/PLANNED entries or existing snapshot) */}
            {checklistEnforcementMode !== 'OFF' &&
              (watchedStatus === 'OPEN' || watchedStatus === 'PLANNED' || preTradeChecklist) && (
                <Box
                  sx={{
                    px: 2,
                    py: 1.25,
                    borderRadius: 2,
                    border: '1px solid',
                    borderColor: preTradeChecklist
                      ? preTradeChecklist.overridden
                        ? 'error.main'
                        : preTradeChecklist.passedAllRequired
                        ? 'success.main'
                        : 'warning.main'
                      : checklistEnforcementMode === 'STRICT'
                      ? 'error.main'
                      : 'warning.main',
                    bgcolor: preTradeChecklist
                      ? preTradeChecklist.overridden
                        ? (isDark ? 'rgba(239, 68, 68, 0.08)' : 'rgba(239, 68, 68, 0.05)')
                        : preTradeChecklist.passedAllRequired
                        ? (isDark ? 'rgba(16, 185, 129, 0.08)' : 'rgba(16, 185, 129, 0.05)')
                        : (isDark ? 'rgba(245, 158, 11, 0.08)' : 'rgba(245, 158, 11, 0.05)')
                      : isDark
                      ? 'rgba(245, 158, 11, 0.08)'
                      : 'rgba(245, 158, 11, 0.05)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: 1.25,
                  }}
                >
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                    <FactCheckRounded
                      sx={{
                        color: preTradeChecklist
                          ? preTradeChecklist.overridden
                            ? 'error.main'
                            : preTradeChecklist.passedAllRequired
                            ? 'success.main'
                            : 'warning.main'
                          : checklistEnforcementMode === 'STRICT'
                          ? 'error.main'
                          : 'warning.main',
                      }}
                    />
                    <Box>
                      <Typography variant="subtitle2" sx={{ fontWeight: 800, fontSize: '0.84rem' }}>
                        {preTradeChecklist
                          ? preTradeChecklist.overridden
                            ? `Pre-Trade Gate Overridden (${preTradeChecklist.scorePercent}%)`
                            : preTradeChecklist.passedAllRequired
                            ? `Pre-Trade Checklist Cleared (${preTradeChecklist.scorePercent}%)`
                            : `Pre-Trade Checklist Partial (${preTradeChecklist.scorePercent}%)`
                          : checklistEnforcementMode === 'STRICT'
                          ? 'Strict Pre-Trade Checklist Required Before Entry'
                          : 'Pre-Trade Checklist Not Verified Yet'}
                      </Typography>
                      <Typography variant="caption" color="text.secondary">
                        {preTradeChecklist
                          ? preTradeChecklist.overridden
                            ? `Override reason: ${preTradeChecklist.overrideReason || 'Manual discretion'}`
                            : `${preTradeChecklist.checkedCount}/${preTradeChecklist.totalCount} checks passed (${preTradeChecklist.requiredPassedCount}/${preTradeChecklist.requiredCount} required)`
                          : 'Verify live risk guardrails, personal rules & strategy playbook conditions before taking this trade.'}
                      </Typography>
                    </Box>
                  </Box>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                    <VoiceRecorderButton
                      tradeId={editTradeId || undefined}
                      accountId={watchedAccountId || undefined}
                      defaultPhase="PRE_TRADE"
                      defaultTitle={
                        watchedSymbol ? `Pre-Trade Thesis — ${String(watchedSymbol).trim().toUpperCase()}` : 'Pre-Trade Thesis'
                      }
                      tags={
                        watchedSymbol
                          ? ['PRE_TRADE', `PRE_SYMBOL:${String(watchedSymbol).trim().toUpperCase()}`]
                          : ['PRE_TRADE']
                      }
                      tradeLabel={watchedSymbol ? `${String(watchedSymbol).trim().toUpperCase()} ${watchedDirection}` : undefined}
                      variant="compact"
                      buttonVariant={preTradeVoiceNoteIds.length > 0 ? 'outlined' : 'outlined'}
                      tone={preTradeVoiceNoteIds.length > 0 ? 'emerald' : 'blue'}
                      buttonLabel={
                        preTradeVoiceNoteIds.length > 0
                          ? `Before Voice (${preTradeVoiceNoteIds.length})`
                          : 'Before Voice'
                      }
                      onCreated={(vn) => {
                        if (!editTradeId) {
                          setPreTradeVoiceNoteIds((prev) => (prev.includes(vn.id) ? prev : [...prev, vn.id]));
                        }
                      }}
                    />
                    <Button
                      size="small"
                      variant={preTradeChecklist ? 'outlined' : 'contained'}
                      color={
                        preTradeChecklist
                          ? preTradeChecklist.passedAllRequired && !preTradeChecklist.overridden
                            ? 'success'
                            : 'warning'
                          : checklistEnforcementMode === 'STRICT'
                          ? 'error'
                          : 'warning'
                      }
                      startIcon={<FactCheckRounded />}
                      onClick={() => setIsChecklistModalOpen(true)}
                      sx={{ fontWeight: 700, textTransform: 'none', borderRadius: 1.5 }}
                    >
                      {preTradeChecklist ? 'Review Checklist' : 'Run Checklist'}
                    </Button>
                  </Box>
                </Box>
              )}

            {/* Advisory Prop Firm Rules Warnings */}
            {propAdvisories.length > 0 && (
              <Alert
                severity="warning"
                icon={<WarningAmberRounded />}
                sx={{
                  border: `1px solid ${muiTheme.palette.warning.main}`,
                  backgroundColor: isDark ? 'rgba(245, 158, 11, 0.1)' : 'rgba(245, 158, 11, 0.08)',
                }}
              >
                <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                  Prop Firm Rule Advisory Warnings ({propAdvisories.length})
                </Typography>
                <ul style={{ margin: '4px 0 0 0', paddingLeft: 18 }}>
                  {propAdvisories.map((w, idx) => (
                    <li key={idx}>
                      <Typography variant="caption" sx={{ fontWeight: 600 }}>
                        {w}
                      </Typography>
                    </li>
                  ))}
                </ul>
                <Typography variant="caption" sx={{ display: 'block', mt: 0.5, fontStyle: 'italic', color: 'text.secondary', fontSize: '0.625rem' }}>
                  Non-blocking advisory warning. Ensure execution aligns with your evaluation rules.
                </Typography>
              </Alert>
            )}

            {/* Advisory Continuous Tilt Alert */}
            {tiltResult && (tiltResult.level === 'HIGH_TILT' || tiltResult.level === 'SEVERE_TILT') && (
              <Alert
                severity="warning"
                icon={<WarningAmberRounded />}
                sx={{
                  border: `1px solid ${muiTheme.palette.warning.main}`,
                  backgroundColor: isDark ? 'rgba(245, 158, 11, 0.1)' : 'rgba(245, 158, 11, 0.08)',
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                    Advisory Risk Warning: Tilt Detected ({tiltResult.score}/100 — {tiltResult.level})
                  </Typography>
                  <Chip
                    label={`${tiltResult.score}/100`}
                    size="small"
                    color="warning"
                    sx={{ fontWeight: 800, height: 20, fontSize: '0.625rem' }}
                  />
                </Box>
                <Typography variant="caption" sx={{ display: 'block', mt: 0.5 }}>
                  {tiltResult.advisoryNote}
                </Typography>
                <Box sx={{ display: 'flex', gap: 2, mt: 0.75, flexWrap: 'wrap' }}>
                  <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                    Streak: {tiltResult.components.lossStreakScore}/100
                  </Typography>
                  <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                    Size Escalation: {tiltResult.components.sizeEscalationScore}/100
                  </Typography>
                  <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                    Time Compression: {tiltResult.components.timeCompressionScore}/100
                  </Typography>
                </Box>
                <Typography variant="caption" sx={{ display: 'block', mt: 0.5, fontStyle: 'italic', color: 'text.secondary', fontSize: '0.625rem' }}>
                  Non-blocking advisory alert. Does not prevent trade logging or diagnose psychology.
                </Typography>
              </Alert>
            )}

            {/* Advisory Prop Firm Rules Warnings */}
            {propAdvisories.length > 0 && (
              <Alert
                severity="warning"
                icon={<WarningAmberRounded />}
                sx={{
                  border: `1px solid ${muiTheme.palette.warning.main}`,
                  backgroundColor: isDark ? 'rgba(245, 158, 11, 0.1)' : 'rgba(245, 158, 11, 0.08)',
                }}
              >
                <Typography variant="subtitle2" sx={{ fontWeight: 800 }}>
                  Prop Firm Rule Advisory Warnings ({propAdvisories.length})
                </Typography>
                <ul style={{ margin: '4px 0 0 0', paddingLeft: 18 }}>
                  {propAdvisories.map((w, idx) => (
                    <li key={idx}>
                      <Typography variant="caption" sx={{ fontWeight: 600 }}>
                        {w}
                      </Typography>
                    </li>
                  ))}
                </ul>
                <Typography variant="caption" sx={{ display: 'block', mt: 0.5, fontStyle: 'italic', color: 'text.secondary', fontSize: '0.625rem' }}>
                  Non-blocking advisory warning. Ensure execution aligns with your evaluation rules.
                </Typography>
              </Alert>
            )}

            {/* Live Prop Firm Pre-Trade Lot & Daily Buffer Guardrail */}
            {propSizingGuardrail && (
              <Box
                sx={{
                  p: 1.75,
                  borderRadius: 2,
                  border: `1px solid ${
                    propSizingGuardrail.wouldBreachDaily || propSizingGuardrail.wouldBreachMax
                      ? muiTheme.palette.error.main
                      : propSizingGuardrail.bufferUsedPct > 40
                      ? muiTheme.palette.warning.main
                      : 'rgba(139, 92, 246, 0.4)'
                  }`,
                  backgroundColor:
                    propSizingGuardrail.wouldBreachDaily || propSizingGuardrail.wouldBreachMax
                      ? 'rgba(239, 68, 68, 0.08)'
                      : isDark
                      ? 'rgba(139, 92, 246, 0.06)'
                      : 'rgba(139, 92, 246, 0.04)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: 1.5,
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
                  <Chip
                    size="small"
                    label="PROP GUARDRAIL"
                    sx={{
                      fontWeight: 800,
                      fontSize: '0.625rem',
                      height: 20,
                      backgroundColor: 'rgba(139, 92, 246, 0.2)',
                      color: '#c4b5fd',
                    }}
                  />
                  <Typography variant="caption" sx={{ fontFamily: `'JetBrains Mono', monospace`, fontWeight: 700 }}>
                    Daily Buffer Left: <strong style={{ color: '#10b981' }}>${propSizingGuardrail.dailyBuffer.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                  </Typography>
                  <Typography variant="caption" sx={{ fontFamily: `'JetBrains Mono', monospace`, fontWeight: 700 }}>
                    Max Loss Buffer: <strong>${propSizingGuardrail.maxBuffer.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                  </Typography>
                  <Typography
                    variant="caption"
                    sx={{
                      fontFamily: `'JetBrains Mono', monospace`,
                      fontWeight: 800,
                      color:
                        propSizingGuardrail.wouldBreachDaily || propSizingGuardrail.wouldBreachMax
                          ? muiTheme.palette.error.main
                          : propSizingGuardrail.bufferUsedPct > 35
                          ? muiTheme.palette.warning.main
                          : muiTheme.palette.text.primary,
                    }}
                  >
                    Planned SL Risk: ${propSizingGuardrail.tradeSlRiskDollars.toFixed(2)} ({propSizingGuardrail.bufferUsedPct}% of Daily Buffer)
                  </Typography>
                  {propSizingGuardrail.safeLots !== null && propSizingGuardrail.safeLots > 0 && (
                    <Typography variant="caption" sx={{ fontFamily: `'JetBrains Mono', monospace`, color: '#a78bfa', fontWeight: 700 }}>
                      Safe Size (0.5%): <strong>{propSizingGuardrail.safeLots} lots</strong> (Max Cap: {propSizingGuardrail.maxBreachLots} lots)
                    </Typography>
                  )}
                </Box>
                {propSizingGuardrail.safeLots !== null && propSizingGuardrail.safeLots > 0 && (
                  <Button
                    size="small"
                    variant="outlined"
                    onClick={() => setValue('simpleExecution.quantity', propSizingGuardrail.safeLots!, { shouldDirty: true })}
                    sx={{
                      textTransform: 'none',
                      fontSize: '0.7rem',
                      fontWeight: 700,
                      py: 0.25,
                      px: 1.25,
                      borderColor: 'rgba(139, 92, 246, 0.5)',
                      color: '#c4b5fd',
                    }}
                  >
                    Apply Safe {propSizingGuardrail.safeLots} Lots
                  </Button>
                )}
              </Box>
            )}
            {/* Primary Express Trade Entry Section */}
            <TradeQuickSection
              register={register}
              watch={watch}
              setValue={setValue}
              accounts={accounts}
              instruments={instruments}
              strategies={strategies}
              isAutoFees={isAutoFees}
              onToggleAutoFees={(val) => setIsAutoFees(val)}
              onResetAutoFees={handleResetAutoFees}
              dirtyFields={dirtyFields}
              activeTemplate={activeTemplate}
              provenanceMap={provenanceMap}
              manualSlHint={manualSlHint}
              onApplyTemplatePatch={handleApplyTemplatePatch}
              onUndoTemplate={handleUndoTemplate}
              hasAppliedTemplate={Boolean(activeTemplate)}
              appliedTemplateName={activeTemplate?.name}
              missingStrategyName={missingStrategyName}
              onCreateMissingStrategy={handleCreateMissingStrategy}
              isCreatingStrategy={isCreatingStrategy}
              userTemplates={allTemplatesData.filter((t: any) => !t.isBuiltIn)}
              capabilities={formCaps}
            />

            {/* Execution Mode Toggle Bar (hidden for Hedging accounts which are ticket-based) */}
            {!formCaps.position.isHedging && (
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  px: 2,
                  py: 1.25,
                  borderRadius: 2,
                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.03)' : 'rgba(0, 0, 0, 0.02)',
                  border: `1px dashed ${muiTheme.palette.divider}`,
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <LayersRounded sx={{ fontSize: 18, color: muiTheme.palette.text.secondary }} />
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    Execution Engine Mode:
                  </Typography>
                  <Typography variant="caption" sx={{ color: muiTheme.palette.text.secondary }}>
                    {executionMode === 'SIMPLE'
                      ? 'Single Entry & Exit Price (Standard)'
                      : 'Real-time FIFO Matching with multiple scaled entries & partial profit scales'}
                  </Typography>
                </Box>

                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Button
                    size="small"
                    variant={executionMode === 'ADVANCED' ? 'contained' : 'outlined'}
                    color={executionMode === 'ADVANCED' ? 'secondary' : 'inherit'}
                    onClick={() => setExecutionMode((prev) => (prev === 'SIMPLE' ? 'ADVANCED' : 'SIMPLE'))}
                    startIcon={<SwapHorizRounded />}
                    sx={{
                      textTransform: 'none',
                      fontSize: '0.75rem',
                      fontWeight: 700,
                      borderRadius: 1.5,
                    }}
                  >
                    {executionMode === 'SIMPLE' ? 'Switch to Multi-Fill (FIFO)' : 'Switch to Simple Fill'}
                  </Button>
                  <HelpHint hintKey="trade.form.fifo" />
                </Box>
              </Box>
            )}

            {/* Advanced Multi-Fill Section (if executionMode === 'ADVANCED' and Netting account) */}
            {!formCaps.position.isHedging && executionMode === 'ADVANCED' && (
              <TradeAdvancedFills
                register={register}
                watch={watch}
                setValue={setValue}
                fillsFieldArray={fillsFieldArray}
              />
            )}

            {/* Comprehensive Journal Section (Progressive disclosure or when workflowMode === 'COMPREHENSIVE') */}
            {workflowMode === 'COMPREHENSIVE' ? (
              <TradeJournalDetails
                register={register}
                watch={watch}
                setValue={setValue}
              />
            ) : (
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  p: 2,
                  borderRadius: 2,
                  border: `1px dashed ${muiTheme.palette.divider}`,
                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.015)' : 'rgba(0, 0, 0, 0.01)',
                }}
              >
                <Button
                  size="small"
                  variant="text"
                  onClick={() => setWorkflowMode('COMPREHENSIVE')}
                  startIcon={<PsychologyRounded />}
                  sx={{
                    textTransform: 'none',
                    fontWeight: 700,
                    fontSize: '0.8125rem',
                    color: muiTheme.palette.text.secondary,
                    '&:hover': { color: muiTheme.palette.primary.main },
                  }}
                >
                  Expand Comprehensive Post-Trade Journal (Confluences, Psychology, Mistakes & Notes) ➔
                </Button>
              </Box>
            )}

            {/* Chart Screenshots & Visual Review Section */}
            <Accordion
              defaultExpanded={
                workflowMode === 'COMPREHENSIVE' ||
                stagedAttachments.length > 0 ||
                existingAttachments.length > 0
              }
              sx={{
                borderRadius: 2.5,
                border: `1px solid ${muiTheme.palette.divider}`,
                backgroundColor: isDark ? 'rgba(15, 23, 42, 0.4)' : 'rgba(255, 255, 255, 0.7)',
                '&:before': { display: 'none' },
                overflow: 'hidden',
              }}
            >
              <AccordionSummary
                expandIcon={<ExpandMoreRounded />}
                sx={{
                  px: 2.5,
                  py: 1,
                  backgroundColor: isDark ? 'rgba(255, 255, 255, 0.02)' : 'rgba(0, 0, 0, 0.015)',
                  borderBottom: `1px solid ${muiTheme.palette.divider}`,
                }}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
                  <CollectionsRounded sx={{ fontSize: 20, color: muiTheme.palette.primary.main }} />
                  <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                    Chart Screenshots & Visual Attachments
                  </Typography>
                  <Chip
                    size="small"
                    label={`${stagedAttachments.length + existingAttachments.length} attached`}
                    sx={{
                      height: 20,
                      fontSize: '0.6875rem',
                      fontWeight: 700,
                      fontFamily: `'JetBrains Mono', monospace`,
                    }}
                  />
                </Box>
              </AccordionSummary>
              <AccordionDetails sx={{ p: 2.5 }}>
                <TradeAttachmentUploader
                  stagedAttachments={stagedAttachments}
                  onAddStaged={(newItems) => setStagedAttachments((prev) => [...prev, ...newItems])}
                  onUpdateStaged={(id, updates) =>
                    setStagedAttachments((prev) =>
                      prev.map((item) => (item.id === id ? { ...item, ...updates } : item))
                    )
                  }
                  onRemoveStaged={(id) => {
                    setStagedAttachments((prev) => {
                      const item = prev.find((i) => i.id === id);
                      if (item?.previewUrl) URL.revokeObjectURL(item.previewUrl);
                      return prev.filter((i) => i.id !== id);
                    });
                  }}
                  existingAttachments={existingAttachments}
                  onDeleteExisting={handleDeleteExistingAttachment}
                  symbol={watchedSymbol}
                />
              </AccordionDetails>
            </Accordion>
          </DialogContent>

          {/* Sticky Dialog Footer */}
          <DialogActions
            sx={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              px: 3,
              py: 2,
              borderTop: `1px solid ${muiTheme.palette.divider}`,
              backgroundColor: isDark ? 'rgba(15, 23, 42, 0.85)' : 'rgba(248, 250, 252, 0.95)',
            }}
          >
            {/* Trust and precision note */}
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <ReceiptLongRounded sx={{ fontSize: 16, color: muiTheme.palette.text.secondary }} />
              <Typography
                variant="caption"
                sx={{
                  fontFamily: `'JetBrains Mono', monospace`,
                  fontSize: '0.75rem',
                  color: muiTheme.palette.text.secondary,
                  display: { xs: 'none', sm: 'inline' },
                }}
              >
                Monetary calculations verified with 30-digit precision arithmetic.
              </Typography>
            </Box>

            {/* Action Buttons */}
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
              <Button
                variant="outlined"
                color="inherit"
                onClick={handleRequestClose}
                sx={{
                  fontWeight: 600,
                  fontSize: '0.8125rem',
                  borderRadius: 2,
                  textTransform: 'none',
                }}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="contained"
                color="primary"
                disabled={isSubmitting || isUploadingAttachments || createMutation.isPending || updateMutation.isPending}
                sx={{
                  fontWeight: 800,
                  fontSize: '0.8125rem',
                  px: 3.5,
                  py: 1,
                  borderRadius: 2,
                  textTransform: 'none',
                  boxShadow: '0 4px 12px rgba(16, 185, 129, 0.25)',
                }}
              >
                {isSubmitting || isUploadingAttachments || createMutation.isPending || updateMutation.isPending ? (
                  <CircularProgress size={18} color="inherit" />
                ) : editTradeId ? (
                  'Update Trade Record'
                ) : (
                  'Save Trade Entry'
                )}
              </Button>
            </Box>
          </DialogActions>
        </form>
      </Dialog>

      {/* Pre-Trade Execution Checklist Gate Modal */}
      <PreTradeChecklistModal
        open={isChecklistModalOpen}
        onClose={() => {
          setIsChecklistModalOpen(false);
          pendingSubmitDataRef.current = null;
        }}
        initialContext={{
          accountId: watchedAccountId || undefined,
          strategyId: watch('strategyId') || undefined,
          variantKey: watch('setup.variantKey') || undefined,
          symbol: watchedSymbol || undefined,
          direction: watchedDirection,
          entryPrice: Number(watchedSimple?.entryPrice || watchedRisk?.plannedEntryPrice) || undefined,
          stopLossPrice: Number(watchedRisk?.initialStopLoss) || undefined,
          targetPrice: Number(watchedRisk?.plannedTarget) || undefined,
        }}
        initialSnapshot={preTradeChecklist}
        confirmLabel={pendingSubmitDataRef.current ? 'Cleared — Save Trade Entry' : 'Attach Verified Checklist'}
        onComplete={(snapshot, selectedCtx) => {
          setPreTradeChecklist(snapshot);
          if (selectedCtx?.preTradeVoiceNoteId && !editTradeId) {
            const voiceId = selectedCtx.preTradeVoiceNoteId;
            setPreTradeVoiceNoteIds((prev) => (prev.includes(voiceId) ? prev : [...prev, voiceId]));
          }
          setValue(
            'psychology.checklistCompleted',
            Boolean(snapshot.passedAllRequired && !snapshot.overridden),
            { shouldDirty: true }
          );
          setIsChecklistModalOpen(false);
          if (pendingSubmitDataRef.current) {
            const pending = pendingSubmitDataRef.current;
            pendingSubmitDataRef.current = null;
            void executeTradeSubmit(pending, snapshot);
          } else {
            toast.success(`Pre-trade checklist attached (${snapshot.scorePercent}%).`);
          }
        }}
      />

      {/* Unsaved Changes Confirmation Modal */}
      <Dialog
        open={discardConfirmOpen}
        onClose={() => setDiscardConfirmOpen(false)}
        maxWidth="xs"
        fullWidth
        slotProps={{
          paper: {
            sx: {
              borderRadius: 3,
              p: 1,
              border: `1px solid ${muiTheme.palette.divider}`,
            },
          },
        }}
      >
        <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1.25, pb: 1 }}>
          <WarningAmberRounded color="warning" />
          <Typography variant="h6" sx={{ fontWeight: 700, fontSize: '1rem' }}>
            Discard Unsaved Trade?
          </Typography>
        </DialogTitle>
        <DialogContent sx={{ py: 1 }}>
          <Typography variant="body2" sx={{ color: muiTheme.palette.text.secondary }}>
            You have unsaved changes in this trade entry. Discarding will permanently lose any entered prices, confluences, or notes.
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 2, pb: 1.5 }}>
          <Button
            variant="text"
            onClick={() => setDiscardConfirmOpen(false)}
            sx={{ fontWeight: 600, textTransform: 'none' }}
          >
            Keep Editing
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={handleConfirmDiscard}
            sx={{ fontWeight: 700, textTransform: 'none', borderRadius: 2 }}
          >
            Discard & Close
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}

/**
 * Performance-optimized TradeFormModal wrapper:
 * Defers mounting the heavy 1,800+ LOC form engine, queries, and watchers until isOpen is true.
 * Ensures instant 0ms unmount when closed and sub-100ms instant open with warm TanStack cache.
 */
export function TradeFormModal(props: TradeFormModalProps) {
  if (!props.isOpen) {
    return null;
  }
  return <TradeFormModalContent {...props} />;
}
