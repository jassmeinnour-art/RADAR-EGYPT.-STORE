import React, { useState, useEffect, useRef } from 'react';
import {
  X,
  RefreshCw,
  Mail,
  Store,
  Key,
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
  Settings,
  ShieldAlert,
  ExternalLink,
  History,
  Zap,
  Package,
  Copy,
  Save,
} from 'lucide-react';
import { Trader, isFakeDemoProductContent } from '../lib/supabase';
import { ImportRowErrorDetail } from '../utils/importHistoryService';
import { ImportErrorLog } from './ImportErrorLog';
import { useMaintenanceMode, MAINTENANCE_MODE_BLOCK_MESSAGE } from '../utils/maintenanceMode';
import { navigate } from '../utils/navigation';
import {
  ACCEPTED_IMPORT_EXTENSIONS,
  AMAZON_TXT_GUIDE_TEXT,
  CompetitorSyncStatus,
  DEFAULT_MARKETPLACE_ID,
  DIRECT_FETCH_BLOCKED_MESSAGE,
  FOUNDER_AMAZON_WARNING_TEXT,
  IMPORT_BUTTON_LABEL,
  NO_TRADER_SELECTED_ERROR,
  SellerCentralImportPreview,
  SellerCentralImportedRow,
  confirmSellerCentralImport,
  getAmazonSpApiSettings,
  getTraderAmazonConnection,
  invokeAmazonSpApiSyncEdgeFunction,
  isAmazonSpApiConfigured,
  previewSellerCentralFile,
  sanitizeProductPullError,
  buildMerchantAmazonAuthorizeUrl,
  normalizePlatformKey,
  NOON_IMPORT_BUTTON_LABEL,
  JUMIA_IMPORT_BUTTON_LABEL,
  NOON_NOT_CONNECTED_MESSAGE,
  JUMIA_NOT_CONNECTED_MESSAGE,
  getTraderNoonConnection,
  saveTraderNoonConnection,
  invokeNoonApiPullProducts,
  getTraderJumiaConnection,
  saveTraderJumiaConnection,
  invokeJumiaApiPullProducts,
} from '../utils/sellerCentralExcelImporter';

interface FetchProductsModalProps {
  trader: Trader;
  isOpen: boolean;
  onClose: () => void;
  onShowToast?: (message: string) => void;
  onSyncCompleted?: (stats: {
    total: number;
    dbTotal?: number;
    dbPricedCount?: number;
    dbFirstSamplePrice?: number | null;
    new: number;
    updated: number;
    skipped?: number;
  }) => void;
  initialPreview?: SellerCentralImportPreview | null;
  autoStartSpApi?: boolean;
  platformOverride?: string;
}

export const FetchProductsModal: React.FC<FetchProductsModalProps> = ({
  trader,
  isOpen,
  onClose,
  onShowToast,
  onSyncCompleted,
  initialPreview = null,
  autoStartSpApi = false,
  platformOverride,
}) => {
  const { isMaintenanceMode } = useMaintenanceMode();
  const [isFetching, setIsFetching] = useState(false);
  const [isParsingFile, setIsParsingFile] = useState(false);
  const [isConfirmingImport, setIsConfirmingImport] = useState(false);
  const [previewData, setPreviewData] = useState<SellerCentralImportPreview | null>(initialPreview);
  const [pulledProducts, setPulledProducts] = useState<SellerCentralImportedRow[]>([]);
  const [fetchStats, setFetchStats] = useState<{
    total: number;
    dbTotal?: number;
    dbPricedCount?: number;
    dbFirstSamplePrice?: number | null;
    new: number;
    updated: number;
    skipped?: number;
  } | null>(null);
  const [importMessage, setImportMessage] = useState<string | null>(null);
  const [postImportPriceWarning, setPostImportPriceWarning] = useState<string | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [competitorSyncStatus, setCompetitorSyncStatus] = useState<CompetitorSyncStatus | null>(null);
  const [lastImportErrors, setLastImportErrors] = useState<ImportRowErrorDetail[]>([]);
  const [lastImportFileName, setLastImportFileName] = useState<string | undefined>(undefined);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const autoTriggeredKeyRef = useRef<string | null>(null);

  const activePlatform = normalizePlatformKey(platformOverride || trader?.platform || 'amazon');

  const rawTraderId = String(trader?.id || '').trim();
  const targetTraderId =
    rawTraderId && !['all', 'null', 'undefined'].includes(rawTraderId.toLowerCase())
      ? rawTraderId
      : '';

  // Amazon connection
  const traderConn = getTraderAmazonConnection(trader);
  const spApiSettings = getAmazonSpApiSettings();
  const hasAmazonToken = Boolean(traderConn.refreshToken);
  const spApiReady = hasAmazonToken || isAmazonSpApiConfigured(undefined, trader);
  const resolvedAmazonSellerId = traderConn.sellerId || String(trader?.seller_id || targetTraderId || '').trim();
  const resolvedMarketplaceId = spApiSettings.marketplaceId || DEFAULT_MARKETPLACE_ID;

  // Noon connection
  const noonConn = getTraderNoonConnection(trader);
  const [noonSellerIdInput, setNoonSellerIdInput] = useState(noonConn.noonSellerId || trader.noon_seller_id || '');
  const [noonTokenInput, setNoonTokenInput] = useState(noonConn.noonApiToken || trader.noon_api_token || '');
  const [isSavingNoon, setIsSavingNoon] = useState(false);

  // Jumia connection
  const jumiaConn = getTraderJumiaConnection(trader);
  const [jumiaSellerIdInput, setJumiaSellerIdInput] = useState(jumiaConn.jumiaSellerId || trader.jumia_seller_id || '');
  const [jumiaKeyInput, setJumiaKeyInput] = useState(jumiaConn.jumiaApiKey || trader.jumia_api_key || '');
  const [isSavingJumia, setIsSavingJumia] = useState(false);

  useEffect(() => {
    setPreviewData(initialPreview || null);
    setPulledProducts([]);
    setFetchStats(null);
    setImportMessage(null);
    setPostImportPriceWarning(null);
    setFetchError(null);
    setCompetitorSyncStatus(null);
    setLastImportErrors([]);
    setLastImportFileName(undefined);
    setNoonSellerIdInput(getTraderNoonConnection(trader).noonSellerId || trader.noon_seller_id || '');
    setNoonTokenInput(getTraderNoonConnection(trader).noonApiToken || trader.noon_api_token || '');
    setJumiaSellerIdInput(getTraderJumiaConnection(trader).jumiaSellerId || trader.jumia_seller_id || '');
    setJumiaKeyInput(getTraderJumiaConnection(trader).jumiaApiKey || trader.jumia_api_key || '');
    if (!isOpen) {
      autoTriggeredKeyRef.current = null;
    }
  }, [trader, isOpen, initialPreview]);

  const handleStartFetch = async () => {
    if (isMaintenanceMode) {
      setFetchError(MAINTENANCE_MODE_BLOCK_MESSAGE);
      onShowToast?.(MAINTENANCE_MODE_BLOCK_MESSAGE);
      return;
    }

    if (!targetTraderId) {
      setFetchError(NO_TRADER_SELECTED_ERROR);
      onShowToast?.(NO_TRADER_SELECTED_ERROR);
      return;
    }

    setFetchError(null);
    setFetchStats(null);
    setImportMessage(null);
    setPulledProducts([]);

    setIsFetching(true);
    try {
      let outcome: any;
      if (activePlatform === 'noon') {
        if (!noonTokenInput.trim()) {
          setFetchError(NOON_NOT_CONNECTED_MESSAGE);
          onShowToast?.(NOON_NOT_CONNECTED_MESSAGE);
          setIsFetching(false);
          return;
        }
        outcome = await invokeNoonApiPullProducts(targetTraderId, { ...trader, noon_api_token: noonTokenInput.trim() });
      } else if (activePlatform === 'jumia') {
        if (!jumiaKeyInput.trim()) {
          setFetchError(JUMIA_NOT_CONNECTED_MESSAGE);
          onShowToast?.(JUMIA_NOT_CONNECTED_MESSAGE);
          setIsFetching(false);
          return;
        }
        outcome = await invokeJumiaApiPullProducts(targetTraderId, { ...trader, jumia_api_key: jumiaKeyInput.trim() });
      } else {
        if (!spApiReady) {
          setFetchError(DIRECT_FETCH_BLOCKED_MESSAGE);
          onShowToast?.(DIRECT_FETCH_BLOCKED_MESSAGE);
          setIsFetching(false);
          return;
        }
        outcome = await invokeAmazonSpApiSyncEdgeFunction(targetTraderId, trader);
      }

      if (!outcome.success) {
        const cleanMsg = sanitizeProductPullError(outcome.message);
        setFetchError(cleanMsg);
        onShowToast?.(cleanMsg);
        return;
      }

      const liveRows = Array.isArray(outcome.products)
        ? outcome.products.filter((r: any) => !isFakeDemoProductContent(r))
        : [];
      setPulledProducts(liveRows);
      const firstPriced = liveRows.find((r) => Number(r.price) > 0);
      const pricedCount = liveRows.filter((r) => Number(r.price) > 0).length;

      const stats = {
        total: outcome.total ?? liveRows.length,
        dbTotal: outcome.total ?? liveRows.length,
        ...(liveRows.length > 0 ? { dbPricedCount: pricedCount } : {}),
        ...(firstPriced ? { dbFirstSamplePrice: firstPriced.price } : {}),
        new: outcome.newCount || 0,
        updated: outcome.updatedCount || 0,
        skipped: 0,
      };
      setFetchStats(stats);
      setImportMessage(outcome.message);
      onSyncCompleted?.(stats);
      onShowToast?.(outcome.message);
    } catch (err) {
      const cleanMsg = sanitizeProductPullError(err);
      setFetchError(cleanMsg);
      onShowToast?.(cleanMsg);
    } finally {
      setIsFetching(false);
    }
  };

  useEffect(() => {
    const autoKey = `${targetTraderId}:${activePlatform}:${hasAmazonToken || Boolean(noonTokenInput) || Boolean(jumiaKeyInput)}`;
    if (
      isOpen &&
      autoStartSpApi &&
      (hasAmazonToken || (activePlatform === 'noon' && noonTokenInput) || (activePlatform === 'jumia' && jumiaKeyInput)) &&
      !initialPreview &&
      autoTriggeredKeyRef.current !== autoKey
    ) {
      autoTriggeredKeyRef.current = autoKey;
      void handleStartFetch();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, autoStartSpApi, hasAmazonToken, noonTokenInput, jumiaKeyInput, targetTraderId, activePlatform, initialPreview]);

  if (!isOpen) return null;

  const traderGmail = trader.gmail || trader.email || '';

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (isMaintenanceMode) {
      setFetchError(MAINTENANCE_MODE_BLOCK_MESSAGE);
      onShowToast?.(MAINTENANCE_MODE_BLOCK_MESSAGE);
      return;
    }

    if (!targetTraderId) {
      setFetchError(NO_TRADER_SELECTED_ERROR);
      onShowToast?.(NO_TRADER_SELECTED_ERROR);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    setIsParsingFile(true);
    setFetchError(null);
    setFetchStats(null);
    setImportMessage(null);
    setPostImportPriceWarning(null);
    setPreviewData(null);

    try {
      const preview = await previewSellerCentralFile(
        file,
        targetTraderId,
        activePlatform
      );
      setPreviewData({
        ...preview,
        traderName: trader.seller_name || preview.traderName,
      });
      if (preview.priceWarning) {
        onShowToast?.(preview.priceWarning);
      }
    } catch (err) {
      const cleanMsg = sanitizeProductPullError(err);
      setFetchError(cleanMsg);
      onShowToast?.(cleanMsg);
    } finally {
      setIsParsingFile(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleConfirmImport = async () => {
    if (!previewData) return;
    if (isMaintenanceMode) {
      setFetchError(MAINTENANCE_MODE_BLOCK_MESSAGE);
      onShowToast?.(MAINTENANCE_MODE_BLOCK_MESSAGE);
      return;
    }

    const effectiveTraderId = targetTraderId || previewData.traderId;
    if (!effectiveTraderId) {
      setFetchError(NO_TRADER_SELECTED_ERROR);
      onShowToast?.(NO_TRADER_SELECTED_ERROR);
      return;
    }

    setIsConfirmingImport(true);
    setFetchError(null);
    setPostImportPriceWarning(null);
    setCompetitorSyncStatus(null);
    try {
      const summary = await confirmSellerCentralImport({
        ...previewData,
        traderId: effectiveTraderId,
        traderName: previewData.traderName || trader.seller_name,
      });
      const stats = {
        total: summary.verifiedDbCount ?? summary.total,
        dbTotal: summary.verifiedDbCount,
        dbPricedCount: summary.dbPricedCount,
        dbFirstSamplePrice: summary.dbFirstSamplePrice,
        new: summary.newCount,
        updated: summary.updatedCount,
        skipped: summary.skippedCount,
      };
      setLastImportErrors(summary.rowErrors || previewData.rowErrors || []);
      setLastImportFileName(previewData.fileName);
      setCompetitorSyncStatus(summary.competitorSync || null);
      setFetchStats(stats);
      setImportMessage(summary.message);
      setPostImportPriceWarning(summary.priceWarning || previewData.priceWarning || null);
      setPreviewData(null);
      onSyncCompleted?.(stats);
      onShowToast?.(summary.priceWarning ? `${summary.message} — ⚠️ ${summary.priceWarning}` : summary.message);
    } catch (err) {
      const cleanMsg = sanitizeProductPullError(err);
      setFetchStats(null);
      setImportMessage(null);
      setFetchError(cleanMsg);
      onShowToast?.(cleanMsg);
    } finally {
      setIsConfirmingImport(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[160] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm font-['Cairo']"
      dir="rtl"
    >
      <div className="bg-slate-900 border border-slate-700 rounded-3xl max-w-3xl w-full p-6 shadow-2xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-800">
          <h3 className="text-lg font-black text-white flex items-center gap-2">
            {activePlatform === 'noon' ? (
              <Store className="w-5 h-5 text-yellow-400" />
            ) : activePlatform === 'jumia' ? (
              <Store className="w-5 h-5 text-orange-400" />
            ) : hasAmazonToken ? (
              <Zap className="w-5 h-5 text-amber-400" />
            ) : (
              <FileSpreadsheet className="w-5 h-5 text-emerald-400" />
            )}
            <span>
              {activePlatform === 'noon'
                ? 'سحب منتجات نون'
                : activePlatform === 'jumia'
                ? 'سحب منتجات جوميا'
                : hasAmazonToken
                ? 'سحب المنتجات مباشرة من Amazon SP-API'
                : 'سحب المنتجات أو استيراد ملف أمازون (TXT / Excel / CSV)'}
            </span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-4 text-slate-300 text-xs">
          {/* Trader Info Summary */}
          <div className="p-3.5 bg-slate-950/70 border border-slate-800 rounded-2xl grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="flex items-center gap-2">
              <Store className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="font-bold text-slate-400">التاجر:</span>
              <span className="font-black text-white truncate">{trader.seller_name}</span>
            </div>
            <div className="flex items-center gap-2">
              <Key className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="font-bold text-slate-400">
                {activePlatform === 'noon' ? 'Noon Seller ID:' : activePlatform === 'jumia' ? 'Jumia Seller ID:' : 'Seller ID:'}
              </span>
              <span className="font-mono font-bold text-amber-300" dir="ltr">
                {activePlatform === 'noon' ? noonSellerIdInput || trader.noon_seller_id || targetTraderId : activePlatform === 'jumia' ? jumiaSellerIdInput || trader.jumia_seller_id || targetTraderId : resolvedAmazonSellerId}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <Mail className="w-4 h-4 text-sky-400 shrink-0" />
              <span className="font-bold text-slate-400">البريد:</span>
              <span className="font-mono text-slate-200 truncate" dir="ltr">
                {traderGmail || 'غير محدد'}
              </span>
            </div>
          </div>

          {/* Platform Specific Pull Card / Panel */}
          {activePlatform === 'noon' && (
            <div className="p-4 bg-yellow-500/10 border border-yellow-500/40 rounded-2xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-black text-yellow-300 flex items-center gap-2">
                  <span>سحب منتجات نون</span>
                </h4>
                <span className={`text-[11px] font-black px-2.5 py-1 rounded-lg border ${noonTokenInput ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/35' : 'bg-rose-500/20 text-rose-300 border-rose-500/35'}`}>
                  {noonTokenInput ? 'حساب نون مربوط ✓' : NOON_NOT_CONNECTED_MESSAGE}
                </span>
              </div>

              <div className="space-y-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">Noon Seller ID</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={noonSellerIdInput}
                    onChange={(e) => setNoonSellerIdInput(e.target.value)}
                    placeholder="noon_seller_xyz"
                    className="w-full h-9 px-3 rounded-xl bg-slate-950 border border-slate-700 text-xs font-mono text-white text-left focus:outline-none focus:border-yellow-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">Noon API Token</label>
                  <input
                    type="password"
                    dir="ltr"
                    value={noonTokenInput}
                    onChange={(e) => setNoonTokenInput(e.target.value)}
                    placeholder="noon_token_..."
                    className="w-full h-9 px-3 rounded-xl bg-slate-950 border border-slate-700 text-xs font-mono text-white text-left focus:outline-none focus:border-yellow-400"
                  />
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    setIsSavingNoon(true);
                    try {
                      await saveTraderNoonConnection({
                        traderId: targetTraderId,
                        noonSellerId: noonSellerIdInput.trim(),
                        noonApiToken: noonTokenInput.trim(),
                        existingTrader: trader,
                      });
                      onShowToast?.('✅ تم حفظ مفاتيح نون بنجاح');
                    } catch (err: any) {
                      onShowToast?.(`❌ فشل حفظ مفاتيح نون: ${err?.message || err}`);
                    } finally {
                      setIsSavingNoon(false);
                    }
                  }}
                  disabled={isSavingNoon}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-yellow-300 font-black text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{isSavingNoon ? 'جاري الحفظ...' : 'حفظ مفاتيح نون'}</span>
                </button>
              </div>

              {!noonTokenInput && (
                <div className="p-3 bg-rose-950/50 border border-rose-500/40 rounded-xl text-rose-200 text-xs font-bold">
                  {NOON_NOT_CONNECTED_MESSAGE}
                </div>
              )}

              <button
                type="button"
                onClick={handleStartFetch}
                disabled={isFetching || isMaintenanceMode || !noonTokenInput}
                className="w-full min-h-[44px] bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-black py-3 px-4 rounded-xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
              >
                {isFetching ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>جاري سحب منتجات نون بالـ API...</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-4 h-4" />
                    <span>سحب من نون بالـ API</span>
                  </>
                )}
              </button>
            </div>
          )}

          {activePlatform === 'jumia' && (
            <div className="p-4 bg-orange-500/10 border border-orange-500/40 rounded-2xl space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-black text-orange-300 flex items-center gap-2">
                  <span>سحب منتجات جوميا</span>
                </h4>
                <span className={`text-[11px] font-black px-2.5 py-1 rounded-lg border ${jumiaKeyInput ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/35' : 'bg-rose-500/20 text-rose-300 border-rose-500/35'}`}>
                  {jumiaKeyInput ? 'حساب جوميا مربوط ✓' : JUMIA_NOT_CONNECTED_MESSAGE}
                </span>
              </div>

              <div className="space-y-2">
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">Jumia Seller ID</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={jumiaSellerIdInput}
                    onChange={(e) => setJumiaSellerIdInput(e.target.value)}
                    placeholder="jumia_seller_xyz"
                    className="w-full h-9 px-3 rounded-xl bg-slate-950 border border-slate-700 text-xs font-mono text-white text-left focus:outline-none focus:border-orange-400"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-300 mb-1">Jumia API Key</label>
                  <input
                    type="password"
                    dir="ltr"
                    value={jumiaKeyInput}
                    onChange={(e) => setJumiaKeyInput(e.target.value)}
                    placeholder="jumia_key_..."
                    className="w-full h-9 px-3 rounded-xl bg-slate-950 border border-slate-700 text-xs font-mono text-white text-left focus:outline-none focus:border-orange-400"
                  />
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    setIsSavingJumia(true);
                    try {
                      await saveTraderJumiaConnection({
                        traderId: targetTraderId,
                        jumiaSellerId: jumiaSellerIdInput.trim(),
                        jumiaApiKey: jumiaKeyInput.trim(),
                        existingTrader: trader,
                      });
                      onShowToast?.('✅ تم حفظ مفاتيح جوميا بنجاح');
                    } catch (err: any) {
                      onShowToast?.(`❌ فشل حفظ مفاتيح جوميا: ${err?.message || err}`);
                    } finally {
                      setIsSavingJumia(false);
                    }
                  }}
                  disabled={isSavingJumia}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-orange-300 font-black text-xs inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{isSavingJumia ? 'جاري الحفظ...' : 'حفظ مفاتيح جوميا'}</span>
                </button>
              </div>

              {!jumiaKeyInput && (
                <div className="p-3 bg-rose-950/50 border border-rose-500/40 rounded-xl text-rose-200 text-xs font-bold">
                  {JUMIA_NOT_CONNECTED_MESSAGE}
                </div>
              )}

              <button
                type="button"
                onClick={handleStartFetch}
                disabled={isFetching || isMaintenanceMode || !jumiaKeyInput}
                className="w-full min-h-[44px] bg-orange-500 hover:bg-orange-400 text-slate-950 font-black py-3 px-4 rounded-xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
              >
                {isFetching ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>جاري سحب منتجات جوميا بالـ API...</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-4 h-4" />
                    <span>سحب من جوميا بالـ API</span>
                  </>
                )}
              </button>
            </div>
          )}

          {activePlatform === 'amazon' && hasAmazonToken && (
            <div
              data-testid="sp-api-live-pull-panel"
              className="p-4 bg-amber-500/10 border border-amber-500/40 rounded-2xl space-y-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-sm font-black text-amber-300 flex items-center gap-2">
                  <Zap className="w-4 h-4" />
                  <span>سحب المنتجات الحقيقية من Amazon SP-API مباشرة</span>
                </h4>
                <span className="text-[11px] font-black px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/35">
                  Refresh Token: متوفر ✓
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px] bg-slate-950/65 p-3 rounded-xl border border-slate-800">
                <div>
                  <span className="text-slate-400 font-bold">Marketplace ID: </span>
                  <span className="font-mono text-sky-300 font-bold" dir="ltr">
                    {resolvedMarketplaceId}
                  </span>
                </div>
                <div>
                  <span className="text-slate-400 font-bold">نقطة السحب: </span>
                  <span className="font-mono text-emerald-300 font-bold" dir="ltr">
                    /listings/2021-08-01 + /catalog/2022-04-01
                  </span>
                </div>
              </div>

              <button
                type="button"
                data-testid="sp-api-pull-now-btn"
                onClick={handleStartFetch}
                disabled={isFetching || isMaintenanceMode}
                className="w-full min-h-[44px] bg-amber-500 hover:bg-amber-400 text-slate-950 font-black py-3 px-4 rounded-xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
              >
                {isFetching ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>جاري الاتصال بأمازون وسحب المنتجات الحقيقية...</span>
                  </>
                ) : (
                  <>
                    <RefreshCw className="w-4 h-4" />
                    <span>سحب المنتجات الحقيقية من أمازون الآن (SP-API)</span>
                  </>
                )}
              </button>
            </div>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPTED_IMPORT_EXTENSIONS}
            data-testid="modal-excel-file-input"
            onChange={handleFileSelected}
            className="hidden"
          />

          {/* File Import Section */}
          {activePlatform === 'noon' ? (
            <div className="p-4 bg-yellow-950/40 border border-yellow-500/40 rounded-2xl space-y-3">
              <div className="space-y-1.5">
                <h4 className="text-sm font-black text-yellow-300 flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>استيراد ملف نون (Excel / CSV)</span>
                </h4>
                <p className="text-xs text-yellow-100 font-bold bg-slate-950/60 border border-yellow-500/30 rounded-xl p-2.5 leading-relaxed">
                  من لوحة تحكم نون &gt; المنتجات &gt; تصدير الكتالوج بصيغة Excel أو CSV وارفع الملف هنا.
                </p>
              </div>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isParsingFile || isConfirmingImport || isMaintenanceMode}
                className="w-full min-h-[44px] bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-black py-3 px-4 rounded-xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
              >
                {isParsingFile ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>جاري قراءة ملف نون...</span>
                  </>
                ) : (
                  <>
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>{NOON_IMPORT_BUTTON_LABEL}</span>
                  </>
                )}
              </button>
            </div>
          ) : activePlatform === 'jumia' ? (
            <div className="p-4 bg-orange-950/40 border border-orange-500/40 rounded-2xl space-y-3">
              <div className="space-y-1.5">
                <h4 className="text-sm font-black text-orange-300 flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>استيراد ملف جوميا (Excel / CSV)</span>
                </h4>
                <p className="text-xs text-orange-100 font-bold bg-slate-950/60 border border-orange-500/30 rounded-xl p-2.5 leading-relaxed">
                  من لوحة تحكم جوميا &gt; Products &gt; Export وارفع الملف هنا.
                </p>
              </div>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isParsingFile || isConfirmingImport || isMaintenanceMode}
                className="w-full min-h-[44px] bg-orange-500 hover:bg-orange-400 text-slate-950 font-black py-3 px-4 rounded-xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
              >
                {isParsingFile ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>جاري قراءة ملف جوميا...</span>
                  </>
                ) : (
                  <>
                    <FileSpreadsheet className="w-4 h-4" />
                    <span>{JUMIA_IMPORT_BUTTON_LABEL}</span>
                  </>
                )}
              </button>
            </div>
          ) : !hasAmazonToken && (
            <div className="p-4 bg-emerald-950/40 border border-emerald-500/40 rounded-2xl space-y-3">
              <div className="space-y-1.5">
                <h4 className="text-sm font-black text-emerald-300 flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>استيراد ملف منتجات أمازون (أو أضف Refresh Token للسحب المباشر)</span>
                </h4>
                <p className="text-xs text-emerald-100 font-bold bg-slate-950/60 border border-emerald-500/30 rounded-xl p-2.5 leading-relaxed">
                  {AMAZON_TXT_GUIDE_TEXT}
                </p>
                <div className="p-2.5 rounded-xl bg-amber-950/50 border border-amber-500/40 flex items-start gap-2 text-amber-200 text-xs font-bold">
                  <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>{FOUNDER_AMAZON_WARNING_TEXT}</span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={isParsingFile || isConfirmingImport || isMaintenanceMode}
                  className="w-full min-h-[44px] bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black py-3 px-4 rounded-xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {isParsingFile ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>جاري قراءة الملف وتجهيز المعاينة...</span>
                    </>
                  ) : (
                    <>
                      <FileSpreadsheet className="w-4 h-4" />
                      <span>{IMPORT_BUTTON_LABEL}</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleStartFetch}
                  disabled={isFetching || isMaintenanceMode}
                  className="w-full min-h-[44px] bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 font-black py-3 px-4 rounded-xl flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 transition-colors"
                >
                  <Zap className="w-4 h-4 text-amber-400" />
                  <span>سحب المنتجات مباشرة (SP-API)</span>
                </button>
              </div>
            </div>
          )}

          {/* 5-Product Preview Before Confirming */}
          {previewData && (
            <div
              data-testid="import-preview-panel"
              className="p-4 bg-slate-950 border border-sky-500/40 rounded-2xl space-y-3"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <h4 className="text-sm font-black text-sky-300">
                  معاينة أول 5 منتجات قبل التأكيد ({previewData.fileName})
                </h4>
                <span className="text-[11px] font-bold px-2.5 py-1 rounded-lg bg-sky-500/15 text-sky-200 border border-sky-500/30">
                  {previewData.summaryMessage}
                </span>
              </div>

              {previewData.detectedHeaders && previewData.detectedHeaders.length > 0 && (
                <p
                  data-testid="detected-headers-banner"
                  className="text-xs font-bold text-sky-200 bg-sky-950/40 border border-sky-500/30 rounded-xl px-3 py-2"
                >
                  {`تم قراءة ${previewData.totalRead} منتج - الأعمدة الموجودة: ${previewData.detectedHeaders.join(' - ')}`}
                </p>
              )}

              {previewData.priceWarning && (
                <p
                  data-testid="missing-price-column-warning"
                  className="text-xs font-bold text-amber-200 bg-amber-950/45 border border-amber-500/40 rounded-xl px-3 py-2 flex items-center gap-2"
                >
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>{previewData.priceWarning}</span>
                </p>
              )}

              {previewData.missingCatalogNotice && (
                <p
                  data-testid="missing-catalog-columns-warning"
                  className="text-xs font-bold text-sky-200 bg-slate-900 border border-sky-500/30 rounded-xl px-3 py-2"
                >
                  {previewData.missingCatalogNotice}
                </p>
              )}

              {previewData.linePreviewMessage && (
                <p
                  data-testid="import-line-preview-banner"
                  className="text-xs font-bold text-emerald-300 bg-emerald-950/35 border border-emerald-500/30 rounded-xl px-3 py-2"
                >
                  {previewData.linePreviewMessage}
                </p>
              )}

              <div className="overflow-x-auto rounded-xl border border-slate-800">
                <table className="w-full text-right text-[11px]">
                  <thead className="bg-slate-900 text-slate-300 font-black border-b border-slate-800">
                    <tr>
                      <th className="p-2">المنتج</th>
                      <th className="p-2">SKU</th>
                      <th className="p-2">ASIN</th>
                      <th className="p-2 text-center">السعر</th>
                      <th className="p-2 text-center">المخزون</th>
                      <th className="p-2 text-center">الحالة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {previewData.previewRows.map((row, idx) => (
                      <tr key={`${row.sku}-${idx}`} className="hover:bg-slate-900/50">
                        <td className="p-2 font-bold text-white max-w-[180px] truncate" title={row.title}>
                          {row.title}
                        </td>
                        <td className="p-2 font-mono text-amber-300" dir="ltr">
                          {row.sku}
                        </td>
                        <td className="p-2 font-mono text-sky-300" dir="ltr">
                          {row.asin || '—'}
                        </td>
                        <td className="p-2 text-center font-mono font-bold text-white">
                          {row.price.toLocaleString()} ج.م
                        </td>
                        <td className="p-2 text-center font-mono font-bold text-emerald-400">
                          {row.stock ?? 'غير متوفر'}
                        </td>
                        <td className="p-2 text-center font-bold">
                          <span className={row.status === 'inactive' ? 'text-slate-400' : 'text-emerald-400'}>
                            {row.status === 'inactive' ? 'غير نشط' : 'نشط'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setPreviewData(null)}
                  disabled={isConfirmingImport}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs cursor-pointer"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  onClick={handleConfirmImport}
                  disabled={isConfirmingImport}
                  className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isConfirmingImport ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>جاري حفظ المنتجات...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-4 h-4" />
                      <span>تأكيد الاستيراد ({previewData.totalRead})</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Detailed Error Log for Invalid/Missing SKU Rows */}
          {((previewData?.rowErrors && previewData.rowErrors.length > 0) || lastImportErrors.length > 0) && (
            <ImportErrorLog
              errors={previewData?.rowErrors && previewData.rowErrors.length > 0 ? previewData.rowErrors : lastImportErrors}
              fileName={previewData?.fileName || lastImportFileName}
              onShowToast={onShowToast}
            />
          )}

          {isMaintenanceMode && (
            <div className="p-3 bg-rose-950/60 border border-rose-500/40 rounded-xl flex items-start gap-2 text-rose-200">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span className="leading-relaxed font-bold">{MAINTENANCE_MODE_BLOCK_MESSAGE}</span>
            </div>
          )}

          {fetchError && (
            <div
              role="alert"
              data-testid="sp-api-error-alert"
              className="p-3.5 bg-rose-950/60 border border-rose-500/50 rounded-xl flex items-start gap-2.5 text-rose-200"
            >
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <div className="space-y-2 min-w-0 flex-1">
                <p className="font-black text-rose-300">خطأ في الاتصال بالمنصة:</p>
                <span className="leading-relaxed font-bold break-words block">{fetchError}</span>
              </div>
            </div>
          )}

          {fetchStats && (
            <div
              role="status"
              className="p-4 bg-emerald-900/25 border border-emerald-500/40 rounded-2xl text-center space-y-2"
            >
              <div className="flex items-center justify-center gap-1.5 text-sm font-black text-emerald-400">
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {importMessage ||
                    `تم جلب ${fetchStats.total} منتج - جديد ${fetchStats.new} - محدّث ${fetchStats.updated}`}
                </span>
              </div>
              <div className="text-xs text-slate-300 font-bold flex flex-wrap items-center justify-center gap-3">
                {fetchStats.dbTotal !== undefined && (
                  <span>في قاعدة البيانات: {fetchStats.dbTotal}</span>
                )}
                {fetchStats.dbFirstSamplePrice !== undefined && fetchStats.dbFirstSamplePrice !== null && (
                  <span data-testid="db-verified-price-summary" className="text-emerald-300">
                    السعر الحقيقي في قاعدة البيانات: {Number(fetchStats.dbFirstSamplePrice).toLocaleString()} ج.م
                  </span>
                )}
              </div>
              {postImportPriceWarning && (
                <p
                  data-testid="post-import-price-warning"
                  className="text-xs font-bold text-amber-300 bg-amber-950/40 border border-amber-500/30 rounded-xl px-3 py-1.5"
                >
                  {postImportPriceWarning}
                </p>
              )}
            </div>
          )}

          {fetchStats && fetchStats.total === 0 && pulledProducts.length === 0 && (
            <div
              data-testid="sp-api-empty-products-notice"
              className="p-4 bg-slate-950 border border-slate-800 rounded-2xl text-center text-sm font-bold text-slate-300"
            >
              لا توجد منتجات بعد - اسحب من أمازون
            </div>
          )}

          {pulledProducts.length > 0 && (
            <div
              data-testid="sp-api-pulled-products-table"
              className="p-4 bg-slate-950 border border-emerald-500/40 rounded-2xl space-y-3"
            >
              <h4 className="text-sm font-black text-emerald-300 flex items-center gap-2">
                <Package className="w-4 h-4" />
                <span>المنتجات الحقيقية المسحوبة ({pulledProducts.length})</span>
              </h4>
              <div className="overflow-x-auto rounded-xl border border-slate-800 max-h-64 overflow-y-auto">
                <table className="w-full text-right text-[11px]">
                  <thead className="bg-slate-900 text-slate-300 font-black border-b border-slate-800">
                    <tr>
                      <th className="p-2">المنتج</th>
                      <th className="p-2">SKU</th>
                      <th className="p-2">ASIN</th>
                      <th className="p-2 text-center">السعر</th>
                      <th className="p-2 text-center">المخزون</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {pulledProducts.map((item, idx) => (
                      <tr key={`${item.sku}-${idx}`} className="hover:bg-slate-900/50">
                        <td className="p-2 font-bold text-white max-w-[200px] truncate" title={item.title}>
                          {item.title}
                        </td>
                        <td className="p-2 font-mono text-amber-300" dir="ltr">
                          {item.sku}
                        </td>
                        <td className="p-2 font-mono text-sky-300" dir="ltr">
                          {item.asin || '—'}
                        </td>
                        <td className="p-2 text-center font-mono font-bold text-white">
                          {Number(item.price || 0).toLocaleString()} ج.م
                        </td>
                        <td className="p-2 text-center font-mono font-bold text-emerald-400">
                          {item.stock ?? 'غير متوفر'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="pt-2 border-t border-slate-800 space-y-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                navigate('/settings');
              }}
              className="w-full py-2 rounded-xl text-[11px] font-bold text-sky-400 hover:text-sky-300 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>إعدادات مفاتيح المنصات العامة</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
