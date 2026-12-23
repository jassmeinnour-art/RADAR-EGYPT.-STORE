import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import {
  Camera,
  Upload,
  Search,
  Sparkles,
  ExternalLink,
  PlusCircle,
  BookmarkPlus,
  RefreshCw,
  AlertCircle,
  CheckCircle2,
  Star,
  Truck,
  Tag,
  Lock,
  Trash2,
  Image as ImageIcon,
  History,
  Crown,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { multiTenantDb, supabaseClient, isSupabaseConfigured, type Trader } from '../lib/supabase';
import { navigate } from '../utils/navigation';
import {
  type CompetitorFilterMode,
  type CompetitorPlatform,
  type ImageCompetitorItem,
  type PlatformSearchResult,
  type RecognizedProduct,
  type SavedImageSearchRecord,
  PLATFORM_LABELS_AR,
  PLATFORM_ERROR_TEXT,
  PLATFORM_DELAYED_TEXT,
  EMPTY_RESULTS_TEXT,
  IMAGE_SEARCH_REQUEST_TIMEOUT_MS,
  validateImageUploadFile,
  compressImageToDataUrl,
  formatBytes,
  sanitizeExternalHttpUrl,
  invokeImageCompetitorApi,
  filterAndSortItems,
  getImageSearchQuotaStatus,
  fetchUserImageSearchCount,
  incrementLocalImageSearchCount,
  saveImageSearchToDb,
  fetchMarketerImageSearches,
  addImageResultAsCompetitor,
} from '../utils/imageCompetitorSearch';
import { syncLocalTraderRefreshTokensToSupabase } from '../utils/sellerCentralExcelImporter';
import { extractTraderSellerId } from '../utils/traderReconciliation';

interface ImageCompetitorSearchPageProps {
  onShowToast?: (msg: string) => void;
}

interface TraderProductOption {
  id: string;
  title: string;
  asin?: string | null;
  sku?: string | null;
  trader_id?: string | null;
}

type SearchPhase =
  | 'idle'
  | 'compressing'
  | 'analyzing'
  | 'recognized'
  | 'searching'
  | 'done'
  | 'error';

const PLATFORM_ORDER: CompetitorPlatform[] = ['amazon', 'noon', 'jumia'];

const PLATFORM_ACCENTS: Record<
  CompetitorPlatform,
  { badge: string; border: string; headerBg: string; dot: string }
> = {
  amazon: {
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    border: 'border-amber-500/25',
    headerBg: 'bg-amber-500/5',
    dot: 'bg-amber-400',
  },
  noon: {
    badge: 'bg-yellow-400/15 text-yellow-200 border-yellow-400/30',
    border: 'border-yellow-400/25',
    headerBg: 'bg-yellow-400/5',
    dot: 'bg-yellow-300',
  },
  jumia: {
    badge: 'bg-orange-500/15 text-orange-300 border-orange-500/30',
    border: 'border-orange-500/25',
    headerBg: 'bg-orange-500/5',
    dot: 'bg-orange-400',
  },
};

export default function ImageCompetitorSearchPage({
  onShowToast,
}: ImageCompetitorSearchPageProps) {
  const { user, profile, isOwner } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Upload & preview state
  const [imageDataUrl, setImageDataUrl] = useState<string>('');
  const [imageMimeType, setImageMimeType] = useState<string>('image/webp');
  const [imageStats, setImageStats] = useState<{
    originalBytes: number;
    compressedBytes: number;
    fileName: string;
  } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Quota & Subscription state
  const [usedSearchesCount, setUsedSearchesCount] = useState<number>(0);
  const [isSubscribed, setIsSubscribed] = useState<boolean>(false);

  // Analysis & Search state
  const isRequestInFlightRef = useRef(false);
  const [phase, setPhase] = useState<SearchPhase>('idle');
  const [phaseError, setPhaseError] = useState<string | null>(null);
  const [retryNotice, setRetryNotice] = useState<string | null>(null);
  const [platformLoading, setPlatformLoading] = useState<Record<CompetitorPlatform, boolean>>({
    amazon: false,
    noon: false,
    jumia: false,
  });
  const [stageTimings, setStageTimings] = useState<{
    analyzeMs?: number;
    amazonMs?: number;
    noonMs?: number;
    jumiaMs?: number;
  }>({});
  const [recognizedProduct, setRecognizedProduct] = useState<RecognizedProduct | null>(null);
  const [keywords, setKeywords] = useState<string[]>([]);
  const [queriesUsed, setQueriesUsed] = useState<string[]>([]);
  const [newKeywordInput, setNewKeywordInput] = useState('');
  const [platforms, setPlatforms] = useState<Record<CompetitorPlatform, PlatformSearchResult> | null>(null);
  const [overallLowest, setOverallLowest] = useState<{
    price: number | null;
    platform: CompetitorPlatform;
    seller_name: string | null;
    title: string;
    product_url: string;
  } | null>(null);
  const [filterMode, setFilterMode] = useState<CompetitorFilterMode>('all');
  const [savedSearchId, setSavedSearchId] = useState<string | null>(null);
  const [isSavingSearch, setIsSavingSearch] = useState(false);
  const [addedKeys, setAddedKeys] = useState<Set<string>>(new Set());

  // Linking to trader & product
  const [traders, setTraders] = useState<Trader[]>([]);
  const [products, setProducts] = useState<TraderProductOption[]>([]);
  const [selectedTraderId, setSelectedTraderId] = useState<string>('');
  const selectedTraderIdRef = useRef<string>('');
  const [selectedProductId, setSelectedProductId] = useState<string>('');

  const resolveSelectedTraderContext = useCallback(
    (overrideTraderId?: string | null) => {
      const rawId = String(
        overrideTraderId !== undefined
          ? overrideTraderId || ''
          : selectedTraderIdRef.current || selectedTraderId || ''
      ).trim();
      const effectiveTraderId =
        rawId && rawId !== 'all' && rawId.toLowerCase() !== 'null' && rawId.toLowerCase() !== 'undefined'
          ? rawId
          : null;
      const matchedTrader = effectiveTraderId
        ? traders.find(
            (t) =>
              String(t.id || '').trim() === effectiveTraderId ||
              extractTraderSellerId(t) === effectiveTraderId
          ) || null
        : null;
      const extractedSeller = matchedTrader
        ? extractTraderSellerId(matchedTrader)
        : effectiveTraderId && /^A[A-Z0-9]{8,}$/i.test(effectiveTraderId)
          ? effectiveTraderId
          : '';
      const effectiveSellerId = extractedSeller || null;
      const traderIdSelected = Boolean(effectiveTraderId || effectiveSellerId);
      return { effectiveTraderId, effectiveSellerId, traderIdSelected };
    },
    [selectedTraderId, traders]
  );

  // History
  const [history, setHistory] = useState<SavedImageSearchRecord[]>([]);
  const [showHistory, setShowHistory] = useState(false);

  const loadQuotaAndMeta = useCallback(async () => {
    if (!user?.uid) return;
    try {
      const [count, traderList] = await Promise.all([
        fetchUserImageSearchCount(user.uid),
        multiTenantDb.getTradersByUser(user.uid).catch(() => [] as Trader[]),
      ]);
      setUsedSearchesCount(count);
      setTraders(traderList || []);
      void syncLocalTraderRefreshTokensToSupabase(user.uid, traderList || []).catch(() => 0);

      if (isSupabaseConfigured && supabaseClient) {
        const { data: subData } = await supabaseClient
          .from('subscriptions')
          .select('status')
          .eq('user_id', user.uid)
          .in('status', ['active', 'paid'])
          .limit(1);
        if (Array.isArray(subData) && subData.length > 0) {
          setIsSubscribed(true);
        }
      }
      const searches = await fetchMarketerImageSearches(user.uid);
      setHistory(searches);
    } catch {
      // safe non-blocking load
    }
  }, [user?.uid]);

  useEffect(() => {
    loadQuotaAndMeta();
  }, [loadQuotaAndMeta]);

  useEffect(() => {
    let active = true;
    const loadTraderProducts = async () => {
      if (!selectedTraderId || !isSupabaseConfigured || !supabaseClient) {
        if (active) setProducts([]);
        return;
      }
      try {
        const { data } = await supabaseClient
          .from('products')
          .select('id, title, asin, sku, trader_id')
          .eq('trader_id', selectedTraderId)
          .order('title', { ascending: true })
          .limit(200);
        if (active && Array.isArray(data)) {
          setProducts(data as TraderProductOption[]);
        }
      } catch {
        if (active) setProducts([]);
      }
    };
    loadTraderProducts();
    return () => {
      active = false;
    };
  }, [selectedTraderId]);

  const quota = useMemo(
    () =>
      getImageSearchQuotaStatus({
        role: profile?.role,
        isOwner,
        isSubscribed,
        createdAt: profile?.createdAt || (user as any)?.metadata?.creationTime,
        usedCount: usedSearchesCount,
      }),
    [profile?.role, profile?.createdAt, isOwner, isSubscribed, user, usedSearchesCount]
  );

  const handleSelectedFile = async (file: File | null | undefined) => {
    if (!file) return;
    setUploadError(null);
    setPhaseError(null);

    const validation = validateImageUploadFile(file);
    if (!validation.valid) {
      setUploadError(validation.error || 'ملف غير صالح.');
      return;
    }

    try {
      setPhase('compressing');
      const compressed = await compressImageToDataUrl(file);
      setImageDataUrl(compressed.dataUrl);
      setImageMimeType(compressed.mimeType);
      setImageStats({
        originalBytes: compressed.originalBytes,
        compressedBytes: compressed.compressedBytes,
        fileName: file.name,
      });
      setRecognizedProduct(null);
      setKeywords([]);
      setQueriesUsed([]);
      setPlatforms(null);
      setOverallLowest(null);
      setSavedSearchId(null);
      setAddedKeys(new Set());
      setPhase('idle');
    } catch (err: any) {
      setUploadError(err?.message || 'تعذر ضغط الصورة.');
      setPhase('idle');
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    handleSelectedFile(file);
  };

  const clearImage = () => {
    setImageDataUrl('');
    setImageStats(null);
    setUploadError(null);
    setPhaseError(null);
    setRecognizedProduct(null);
    setKeywords([]);
    setQueriesUsed([]);
    setPlatforms(null);
    setOverallLowest(null);
    setSavedSearchId(null);
    setAddedKeys(new Set());
    setPhase('idle');
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const computeOverallLowest = (
    current: Record<CompetitorPlatform, PlatformSearchResult>
  ): {
    price: number | null;
    platform: CompetitorPlatform;
    seller_name: string | null;
    title: string;
    product_url: string;
  } | null => {
    const priced = [
      ...(current.amazon?.items || []),
      ...(current.noon?.items || []),
      ...(current.jumia?.items || []),
    ]
      .filter((it) => typeof it.price === 'number' && it.price > 0)
      .sort((a, b) => (a.price as number) - (b.price as number));

    if (priced.length === 0) return null;
    return {
      price: priced[0].price,
      platform: priced[0].platform,
      seller_name: priced[0].seller_name,
      title: priced[0].title,
      product_url: priced[0].product_url,
    };
  };

  const makeEmptyPlatformResult = (platform: CompetitorPlatform): PlatformSearchResult => ({
    platform,
    status: 'empty',
    items: [],
    lowestPrice: null,
    lowestSeller: null,
  });

  const runParallelPlatformSearches = async (
    recognized: RecognizedProduct,
    activeKeywords: string[],
    lockedTraderContext?: { effectiveTraderId: string | null; effectiveSellerId: string | null; traderIdSelected: boolean }
  ): Promise<Record<CompetitorPlatform, PlatformSearchResult>> => {
    const nextPlatforms: Record<CompetitorPlatform, PlatformSearchResult> = {
      amazon: makeEmptyPlatformResult('amazon'),
      noon: makeEmptyPlatformResult('noon'),
      jumia: makeEmptyPlatformResult('jumia'),
    };
    setPlatforms({ ...nextPlatforms });
    setOverallLowest(null);
    setPlatformLoading({ amazon: true, noon: true, jumia: true });
    setPhase('searching');

    const { effectiveTraderId, effectiveSellerId, traderIdSelected } =
      lockedTraderContext || resolveSelectedTraderContext();
    console.info(
      `[image-competitor-search] UI dispatch search_platform trader_id_selected=${traderIdSelected} has_trader_id=${Boolean(
        effectiveTraderId
      )} has_seller_id=${Boolean(effectiveSellerId)}`
    );

    const tasks = PLATFORM_ORDER.map(async (platformKey) => {
      const start = Date.now();
      try {
        const res = await invokeImageCompetitorApi(
          {
            action: 'search_platform',
            platform: platformKey,
            recognizedProduct: recognized,
            keywords: activeKeywords,
            traderId: effectiveTraderId,
            trader_id: effectiveTraderId,
            sellerId: effectiveSellerId,
            productId: selectedProductId || null,
          },
          {
            timeoutMs: IMAGE_SEARCH_REQUEST_TIMEOUT_MS,
            maxRetries: 1,
            onRetry: () => {
              setRetryNotice(`جاري إعادة المحاولة (${PLATFORM_LABELS_AR[platformKey]})...`);
            },
          }
        );
        const durationMs = res.timingMs ?? res.timings?.[`${platformKey}Ms` as const] ?? (Date.now() - start);
        setStageTimings((prev) => ({ ...prev, [`${platformKey}Ms`]: durationMs }));

        if (Array.isArray(res.queriesUsed) && res.queriesUsed.length > 0) {
          setQueriesUsed((prev) => Array.from(new Set([...prev, ...res.queriesUsed!])));
        }

        const platformResult: PlatformSearchResult =
          res.success && res.result
            ? {
                ...res.result,
                queriesTried: res.result.queriesTried || res.queriesUsed,
              }
            : res.success && res.platforms?.[platformKey]
            ? {
                ...res.platforms[platformKey],
                queriesTried: res.platforms[platformKey].queriesTried || res.queriesUsed,
              }
            : {
                platform: platformKey,
                status: 'error',
                message: 'فشل الاتصال بالمنصة',
                errorDetail: res.error || PLATFORM_ERROR_TEXT,
                queriesTried: res.queriesUsed || activeKeywords.slice(0, 3),
                items: [],
                lowestPrice: null,
                lowestSeller: null,
              };

        nextPlatforms[platformKey] = platformResult;
        console.info(
          `[image-competitor-search] UI platform=${platformKey} status=${platformResult.status} count=${platformResult.items.length} durationMs=${durationMs} queries=${JSON.stringify(
            platformResult.queriesTried || []
          )}${platformResult.errorDetail ? ` reason="${platformResult.errorDetail}"` : ''}`
        );

        setPlatforms({ ...nextPlatforms });
        setOverallLowest(computeOverallLowest(nextPlatforms));
      } catch (err: any) {
        const durationMs = Date.now() - start;
        const reason = String(err?.message || PLATFORM_ERROR_TEXT);
        setStageTimings((prev) => ({ ...prev, [`${platformKey}Ms`]: durationMs }));
        nextPlatforms[platformKey] = {
          platform: platformKey,
          status: 'error',
          message: PLATFORM_DELAYED_TEXT,
          errorDetail: reason,
          items: [],
          lowestPrice: null,
          lowestSeller: null,
        };
        console.warn(
          `[image-competitor-search] UI platform=${platformKey} status=error durationMs=${durationMs} reason="${reason}"`
        );
        setPlatforms({ ...nextPlatforms });
        setOverallLowest(computeOverallLowest(nextPlatforms));
      } finally {
        setPlatformLoading((prev) => ({ ...prev, [platformKey]: false }));
      }
    });

    await Promise.allSettled(tasks);
    return nextPlatforms;
  };

  const runSearchByImage = async () => {
    if (isRequestInFlightRef.current) {
      console.info('[image-competitor-search] ignored duplicate click while request is in flight');
      return;
    }
    if (!imageDataUrl) {
      setUploadError('يرجى رفع صورة منتج أولًا.');
      return;
    }
    if (!quota.allowed) {
      setPhaseError(quota.message || 'يرجى الاشتراك للمتابعة.');
      return;
    }

    isRequestInFlightRef.current = true;
    setPhaseError(null);
    setRetryNotice(null);
    setSavedSearchId(null);
    setAddedKeys(new Set());
    setStageTimings({});
    setQueriesUsed([]);

    try {
      const traderContext = resolveSelectedTraderContext();
      const { effectiveTraderId, effectiveSellerId, traderIdSelected } = traderContext;
      console.info(
        `[image-competitor-search] UI dispatch analyze trader_id_selected=${traderIdSelected} has_trader_id=${Boolean(
          effectiveTraderId
        )} has_seller_id=${Boolean(effectiveSellerId)}`
      );

      // Step 1: Analyze image with Gemini (independent >=120s timeout + 1 auto-retry on abort/timeout)
      setPhase('analyzing');
      const analyzeStart = Date.now();
      const analyzeRes = await invokeImageCompetitorApi(
        {
          action: 'analyze',
          imageDataUrl,
          traderId: effectiveTraderId,
          trader_id: effectiveTraderId,
          sellerId: effectiveSellerId,
          productId: selectedProductId || null,
        },
        {
          timeoutMs: IMAGE_SEARCH_REQUEST_TIMEOUT_MS,
          maxRetries: 1,
          onRetry: () => {
            setRetryNotice('جاري إعادة المحاولة لتحليل الصورة...');
          },
        }
      );
      const analyzeDuration = analyzeRes.timingMs ?? analyzeRes.timings?.analyzeMs ?? (Date.now() - analyzeStart);
      setStageTimings({ analyzeMs: analyzeDuration });
      console.info(
        `[image-competitor-search] UI stage=analyze status=${analyzeRes.success ? 'ok' : 'error'} durationMs=${analyzeDuration}${
          analyzeRes.error ? ` reason="${analyzeRes.error}"` : ''
        }`
      );
      setRetryNotice(null);

      if (!analyzeRes.success || !analyzeRes.recognizedProduct) {
        setPhase('error');
        setPhaseError(analyzeRes.error || 'تعذر تحليل الصورة حاليًا. حاول بصورة أوضح.');
        return;
      }

      const recognized = analyzeRes.recognizedProduct;
      const extractedKeywords = analyzeRes.keywords || recognized.keywords || [];
      setRecognizedProduct(recognized);
      setKeywords(extractedKeywords);
      setPhase('recognized');

      // Step 2: Search Amazon, Noon & Jumia in parallel with independent timeouts & errors
      await runParallelPlatformSearches(recognized, extractedKeywords, traderContext);
      setRetryNotice(null);
      setPhase('done');

      if (user?.uid) {
        incrementLocalImageSearchCount(user.uid);
        setUsedSearchesCount((c) => c + 1);
      }
    } finally {
      isRequestInFlightRef.current = false;
      setRetryNotice(null);
    }
  };

  const runSearchByEditedKeywords = async () => {
    if (isRequestInFlightRef.current) {
      console.info('[image-competitor-search] ignored duplicate keyword search click while request is in flight');
      return;
    }
    const cleanKeywords = keywords.map((k) => k.trim()).filter(Boolean);
    if (cleanKeywords.length === 0) {
      setPhaseError('أضف كلمة بحث واحدة على الأقل قبل إعادة البحث.');
      return;
    }
    if (!quota.allowed) {
      setPhaseError(quota.message || 'يرجى الاشتراك للمتابعة.');
      return;
    }

    isRequestInFlightRef.current = true;
    setPhaseError(null);
    setRetryNotice(null);
    setSavedSearchId(null);
    setAddedKeys(new Set());

    try {
      const targetProduct: RecognizedProduct = recognizedProduct || {
        productNameAr: cleanKeywords.join(' '),
        productNameEn: '',
        brand: '',
        category: '',
        type: '',
        color: '',
        sizeOrCapacity: '',
        material: '',
        keywords: cleanKeywords,
      };

      const traderContext = resolveSelectedTraderContext();
      await runParallelPlatformSearches(targetProduct, cleanKeywords, traderContext);
      setRetryNotice(null);
      setPhase('done');

      if (user?.uid) {
        incrementLocalImageSearchCount(user.uid);
        setUsedSearchesCount((c) => c + 1);
      }
    } finally {
      isRequestInFlightRef.current = false;
      setRetryNotice(null);
    }
  };

  const handleAddKeyword = () => {
    const clean = newKeywordInput.trim();
    if (!clean) return;
    if (!keywords.includes(clean)) {
      setKeywords((prev) => [...prev, clean].slice(0, 12));
    }
    setNewKeywordInput('');
  };

  const handleRemoveKeyword = (target: string) => {
    setKeywords((prev) => prev.filter((k) => k !== target));
  };

  const handleSaveCurrentSearch = async () => {
    if (!user?.uid || !recognizedProduct || !platforms) return;
    setIsSavingSearch(true);
    const { savedId, error } = await saveImageSearchToDb({
      userId: user.uid,
      traderId: selectedTraderId || null,
      productId: selectedProductId || null,
      imageDataUrl,
      imageMimeType,
      recognizedProduct,
      keywords,
      platforms,
      overallLowest,
    });
    setIsSavingSearch(false);

    if (error || !savedId) {
      onShowToast?.(`⚠️ ${error || 'تعذر حفظ نتيجة البحث.'}`);
      return;
    }
    setSavedSearchId(savedId);
    onShowToast?.('✅ تم حفظ نتيجة البحث وربطها بنجاح.');
    const refreshed = await fetchMarketerImageSearches(user.uid);
    setHistory(refreshed);
  };

  const handleAddCompetitor = async (item: ImageCompetitorItem) => {
    const key = `${item.platform}:${item.external_id}`;
    const selectedProduct = products.find((p) => p.id === selectedProductId);
    const platformTotal =
      (platforms?.amazon.items.length || 0) +
      (platforms?.noon.items.length || 0) +
      (platforms?.jumia.items.length || 0);

    const res = await addImageResultAsCompetitor({
      item,
      traderId: selectedTraderId || null,
      productId: selectedProductId || null,
      productAsin: selectedProduct?.asin || item.external_id,
      competitorsCount: platformTotal || 1,
      lowestPrice: overallLowest?.price ?? item.price,
    });

    if (!res.success) {
      onShowToast?.(`⚠️ ${res.error || 'تعذر إضافة المنافس.'}`);
      return;
    }
    setAddedKeys((prev) => new Set(prev).add(key));
    onShowToast?.(`✅ تمت إضافة "${item.seller_name || item.title}" كمنافس بنجاح.`);
  };

  const totalResultsCount = useMemo(() => {
    if (!platforms) return 0;
    return (
      platforms.amazon.items.length +
      platforms.noon.items.length +
      platforms.jumia.items.length
    );
  }, [platforms]);

  const platformStatusSummary = useMemo(() => {
    if (!platforms) {
      return {
        okCount: 0,
        emptyCount: 0,
        errorCount: 0,
        notEnabledCount: 0,
        blockedCount: 0,
        unavailableCount: 0,
        allVerifiedEmpty: false,
      };
    }
    const vals = PLATFORM_ORDER.map((k) => platforms[k]);
    const okCount = vals.filter((v) => v.status === 'ok').length;
    const emptyCount = vals.filter((v) => v.status === 'empty').length;
    const errorCount = vals.filter((v) => v.status === 'error').length;
    const notEnabledCount = vals.filter((v) => v.status === 'not_enabled').length;
    const blockedCount = vals.filter((v) => v.status === 'blocked').length;
    const unavailableCount = errorCount + notEnabledCount + blockedCount;
    return {
      okCount,
      emptyCount,
      errorCount,
      notEnabledCount,
      blockedCount,
      unavailableCount,
      allVerifiedEmpty: totalResultsCount === 0 && emptyCount === 3 && unavailableCount === 0,
    };
  }, [platforms, totalResultsCount]);

  const allSucceededEmpty = platformStatusSummary.allVerifiedEmpty;

  const visiblePlatforms: CompetitorPlatform[] = useMemo(() => {
    if (filterMode === 'amazon' || filterMode === 'noon' || filterMode === 'jumia') {
      return [filterMode];
    }
    return PLATFORM_ORDER;
  }, [filterMode]);

  return (
    <div dir="rtl" className="w-full max-w-7xl mx-auto space-y-6 pb-16">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 bg-slate-900/80 border border-slate-800 rounded-3xl p-5 md:p-6">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
              <Camera className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <h1 className="text-xl md:text-2xl font-black text-white">
                البحث بالصورة عن المنافسين
              </h1>
              <p className="text-xs md:text-sm text-slate-400">
                ارفع صورة أي منتج للتحليل الذكي ومقارنة المنافسين الحقيقيين في أمازون ونون وجوميا مصر
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div
            data-testid="image-search-quota-badge"
            className={`px-3.5 py-2 rounded-xl border text-xs font-bold flex items-center gap-2 ${
              quota.isUnlimited
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : quota.allowed
                ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
            }`}
          >
            {quota.isUnlimited ? (
              <>
                <Crown className="w-4 h-4" />
                <span>{isOwner ? 'وصول غير محدود (المؤسس)' : 'مشترك — غير محدود'}</span>
              </>
            ) : (
              <span>
                التجربة المجانية: متبقي {quota.remainingCount} من {quota.limit} بحث ({quota.daysRemaining} يوم)
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowHistory((prev) => !prev)}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-bold text-slate-200 flex items-center gap-1.5 cursor-pointer transition"
          >
            <History className="w-4 h-4 text-amber-400" />
            <span>سجل أبحاثي ({history.length})</span>
          </button>
        </div>
      </div>

      {/* Subscription Lock Banner when trial expired or limit reached */}
      {!quota.allowed && (
        <div
          data-testid="image-search-subscription-wall"
          className="bg-rose-950/40 border border-rose-500/40 rounded-3xl p-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-4"
        >
          <div className="flex items-start gap-3">
            <Lock className="w-6 h-6 text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="text-base font-black text-white">
                خاصية البحث بالصورة تتطلب اشتراكًا فعّالًا
              </h2>
              <p className="text-sm text-rose-200/90 leading-relaxed">
                {quota.message}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => navigate('/subscriptions')}
            className="w-full md:w-auto px-5 py-3 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-sm rounded-2xl transition cursor-pointer whitespace-nowrap"
          >
            اشترك الآن لتفعيل الخاصية
          </button>
        </div>
      )}

      {/* Upload & Preview Section */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-slate-900/70 border border-slate-800 rounded-3xl p-5 md:p-6 space-y-4">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => handleSelectedFile(e.target.files?.[0])}
            className="hidden"
            data-testid="image-upload-input"
          />

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`relative rounded-2xl border-2 border-dashed transition p-6 text-center ${
              isDragging
                ? 'border-amber-400 bg-amber-500/10'
                : 'border-slate-700 bg-slate-950/60 hover:border-amber-500/60'
            }`}
          >
            {imageDataUrl ? (
              <div className="space-y-4">
                <div className="relative mx-auto max-w-sm rounded-2xl overflow-hidden border border-slate-700 bg-slate-900">
                  <img
                    src={imageDataUrl}
                    alt="معاينة صورة المنتج"
                    className="w-full max-h-72 object-contain bg-white/5"
                  />
                  <button
                    type="button"
                    onClick={clearImage}
                    aria-label="إزالة الصورة"
                    className="absolute top-2.5 left-2.5 p-2 rounded-xl bg-slate-950/85 hover:bg-rose-600 text-white transition cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
                {imageStats && (
                  <p className="text-xs text-slate-400">
                    {imageStats.fileName} — الحجم الأصلي: {formatBytes(imageStats.originalBytes)} ← بعد الضغط:{' '}
                    <span className="text-emerald-400 font-bold">
                      {formatBytes(imageStats.compressedBytes)}
                    </span>
                  </p>
                )}
              </div>
            ) : (
              <div className="py-6 space-y-4">
                <div className="w-16 h-16 mx-auto rounded-3xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center">
                  <ImageIcon className="w-8 h-8 text-amber-400" />
                </div>
                <div className="space-y-1">
                  <p className="text-base font-black text-white">
                    اسحب صورة المنتج هنا أو اضغط للرفع
                  </p>
                  <p className="text-xs text-slate-400">
                    يدعم JPG وPNG وWEBP حتى 10MB — يتم ضغط الصورة تلقائيًا قبل الإرسال
                  </p>
                </div>
              </div>
            )}

            <div className="mt-5 flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex-1 sm:flex-none px-6 py-4 rounded-2xl bg-slate-800 hover:bg-slate-700 border border-slate-600 text-white font-black text-sm md:text-base flex items-center justify-center gap-2.5 cursor-pointer transition"
              >
                <Upload className="w-5 h-5 text-amber-400" />
                <span>{imageDataUrl ? 'تغيير صورة المنتج' : 'رفع صورة من الجهاز / الكاميرا'}</span>
              </button>

              <button
                type="button"
                disabled={!imageDataUrl || !quota.allowed || phase === 'analyzing' || phase === 'recognized' || phase === 'searching' || phase === 'compressing'}
                onClick={runSearchByImage}
                className="flex-1 sm:flex-none px-7 py-4 rounded-2xl bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 disabled:text-slate-400 text-slate-950 font-black text-sm md:text-base flex items-center justify-center gap-2.5 cursor-pointer disabled:cursor-not-allowed transition shadow-lg shadow-amber-500/20"
              >
                {phase === 'analyzing' || phase === 'recognized' || phase === 'searching' ? (
                  <RefreshCw className="w-5 h-5 animate-spin" />
                ) : (
                  <Search className="w-5 h-5" />
                )}
                <span>
                  {phase === 'analyzing'
                    ? 'جاري تحليل الصورة...'
                    : phase === 'searching' || phase === 'recognized'
                    ? 'جاري البحث في المنصات...'
                    : 'ابحث عن المنافسين'}
                </span>
              </button>
            </div>
          </div>

          {uploadError && (
            <div
              role="alert"
              className="flex items-center gap-2.5 p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-bold"
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{uploadError}</span>
            </div>
          )}
        </div>

        {/* Optional Trader & Product Linking + Live Status Card */}
        <div className="lg:col-span-5 space-y-4">
          <div className="bg-slate-900/70 border border-slate-800 rounded-3xl p-5 space-y-4">
            <h2 className="text-sm font-black text-white flex items-center gap-2">
              <BookmarkPlus className="w-4 h-4 text-amber-400" />
              <span>ربط البحث بتاجر ومنتج (اختياري)</span>
            </h2>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-400 mb-1.5">
                  التاجر
                </label>
                <select
                  data-testid="image-search-trader-select"
                  value={selectedTraderId}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    selectedTraderIdRef.current = nextVal;
                    setSelectedTraderId(nextVal);
                    setSelectedProductId('');
                  }}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:border-amber-500 outline-none"
                >
                  <option value="">بدون تحديد تاجر</option>
                  {traders.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.seller_name} {t.seller_id ? `(${t.seller_id})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-400 mb-1.5">
                  المنتج من جدول المنتجات
                </label>
                <select
                  value={selectedProductId}
                  onChange={(e) => setSelectedProductId(e.target.value)}
                  disabled={!selectedTraderId || products.length === 0}
                  className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white disabled:opacity-50 focus:border-amber-500 outline-none"
                >
                  <option value="">
                    {!selectedTraderId
                      ? 'اختر تاجرًا أولًا'
                      : products.length === 0
                      ? 'لا توجد منتجات مسجلة لهذا التاجر'
                      : 'اختر منتجًا لربط المنافسين به'}
                  </option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} {p.asin ? `— ${p.asin}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* Progressive Status Indicator */}
          {phase !== 'idle' && (
            <div
              data-testid="image-search-status-box"
              className="bg-slate-900/80 border border-slate-800 rounded-3xl p-5 space-y-3"
            >
              <div className="flex items-center gap-2.5 text-sm font-bold">
                {phase === 'compressing' && (
                  <>
                    <RefreshCw className="w-4 h-4 text-amber-400 animate-spin" />
                    <span className="text-amber-300">جاري ضغط الصورة لتسريع الإرسال...</span>
                  </>
                )}
                {phase === 'analyzing' && (
                  <>
                    <Sparkles className="w-4 h-4 text-amber-400 animate-pulse" />
                    <span className="text-amber-300">جاري تحليل الصورة</span>
                  </>
                )}
                {phase === 'recognized' && (
                  <>
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    <span className="text-emerald-300">تم التعرف على المنتج</span>
                  </>
                )}
                {phase === 'searching' && (
                  <>
                    <RefreshCw className="w-4 h-4 text-sky-400 animate-spin" />
                    <span className="text-sky-300">جاري البحث في أمازون ونون وجوميا</span>
                  </>
                )}
                {phase === 'done' && (
                  <>
                    {platformStatusSummary.unavailableCount > 0 ? (
                      <AlertCircle
                        className={`w-4 h-4 shrink-0 ${
                          totalResultsCount > 0 ? 'text-amber-400' : 'text-rose-400'
                        }`}
                      />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    )}
                    <span
                      className={
                        totalResultsCount > 0
                          ? 'text-emerald-300'
                          : platformStatusSummary.unavailableCount > 0
                          ? 'text-rose-300'
                          : 'text-amber-200'
                      }
                    >
                      {totalResultsCount > 0
                        ? `تم البحث — ${totalResultsCount} نتيجة من ${platformStatusSummary.okCount + platformStatusSummary.emptyCount} من 3 منصات`
                        : platformStatusSummary.unavailableCount > 0
                        ? `تعذر إتمام البحث في ${platformStatusSummary.unavailableCount} من 3 منصات — راجع سبب كل منصة أدناه`
                        : 'تم البحث فعليًا في جميع المنصات — 0 نتائج مطابقة'}
                    </span>
                  </>
                )}
                {phase === 'error' && (
                  <>
                    <AlertCircle className="w-4 h-4 text-rose-400" />
                    <span className="text-rose-300">{phaseError || 'حدث خطأ أثناء البحث.'}</span>
                  </>
                )}
              </div>

              {retryNotice && (
                <div
                  data-testid="image-search-retry-notice"
                  className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/35 text-amber-200 text-xs font-bold"
                >
                  <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                  <span>{retryNotice}</span>
                </div>
              )}

              {(phase === 'analyzing' || phase === 'recognized' || phase === 'searching' || phase === 'done') && (
                <div className="grid grid-cols-3 gap-2 text-[11px] font-bold">
                  <div
                    className={`px-2.5 py-2 rounded-xl border text-center ${
                      phase === 'analyzing'
                        ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                        : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    }`}
                  >
                    1. تحليل الصورة
                    {typeof stageTimings.analyzeMs === 'number' && (
                      <div className="text-[10px] opacity-80 font-mono mt-0.5">
                        {(stageTimings.analyzeMs / 1000).toFixed(1)}s
                      </div>
                    )}
                  </div>
                  <div
                    className={`px-2.5 py-2 rounded-xl border text-center ${
                      phase === 'recognized'
                        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                        : phase === 'analyzing'
                        ? 'bg-slate-950 border-slate-800 text-slate-500'
                        : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                    }`}
                  >
                    2. التعرف على المنتج
                  </div>
                  <div
                    className={`px-2.5 py-2 rounded-xl border text-center ${
                      phase === 'searching'
                        ? 'bg-sky-500/15 border-sky-500/40 text-sky-200'
                        : phase === 'done'
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        : 'bg-slate-950 border-slate-800 text-slate-500'
                    }`}
                  >
                    3. البحث بالمنصات
                  </div>
                </div>
              )}

              {(typeof stageTimings.amazonMs === 'number' ||
                typeof stageTimings.noonMs === 'number' ||
                typeof stageTimings.jumiaMs === 'number' ||
                phase === 'searching') && (
                <div className="grid grid-cols-3 gap-2 text-[10px] font-bold">
                  {PLATFORM_ORDER.map((pk) => {
                    const ms = stageTimings[`${pk}Ms` as const];
                    const loading = platformLoading[pk];
                    const pRes = platforms?.[pk];
                    const status = pRes?.status;
                    return (
                      <div
                        key={pk}
                        className={`px-2 py-1.5 rounded-lg border text-center ${
                          loading
                            ? 'bg-sky-500/10 border-sky-500/30 text-sky-300'
                            : status === 'error'
                            ? 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                            : status === 'blocked'
                            ? 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                            : status === 'not_enabled'
                            ? 'bg-slate-800/80 border-slate-700 text-slate-300'
                            : status === 'ok'
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                            : 'bg-slate-950/70 border-slate-800 text-slate-300'
                        }`}
                      >
                        <div>{PLATFORM_LABELS_AR[pk]}</div>
                        <div className="font-mono opacity-90">
                          {loading
                            ? 'جاري البحث...'
                            : typeof ms === 'number'
                            ? ms < 1000
                              ? `${ms}ms`
                              : `${(ms / 1000).toFixed(2)}s`
                            : '—'}
                          {!loading && status === 'ok' ? ` • ${pRes?.items.length || 0}` : ''}
                          {!loading && status === 'error' ? ' • خطأ' : ''}
                          {!loading && status === 'blocked' ? ' • تمنع الجلب' : ''}
                          {!loading && status === 'not_enabled' ? ' • غير مفعّل' : ''}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* History Drawer */}
      {showHistory && (
        <div className="bg-slate-900/80 border border-slate-800 rounded-3xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-black text-white flex items-center gap-2">
              <History className="w-4 h-4 text-amber-400" />
              <span>سجل عمليات البحث الخاصة بك</span>
            </h2>
            <button
              type="button"
              onClick={() => setShowHistory(false)}
              className="p-1.5 rounded-lg hover:bg-slate-800 text-slate-400 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {history.length === 0 ? (
            <p className="text-xs text-slate-400 py-4 text-center">
              لا توجد عمليات بحث محفوظة بعد.
            </p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {history.map((rec) => (
                <div
                  key={rec.id}
                  className="bg-slate-950/70 border border-slate-800 rounded-2xl p-3 flex items-center gap-3"
                >
                  {rec.image_data_url && (
                    <img
                      src={rec.image_data_url}
                      alt={rec.recognized_name_ar || 'منتج'}
                      className="w-14 h-14 rounded-xl object-cover border border-slate-800 shrink-0"
                    />
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-xs font-bold text-white truncate">
                      {rec.recognized_name_ar || rec.recognized_name_en || 'منتج بدون اسم'}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {rec.results_count} نتيجة •{' '}
                      {rec.lowest_price ? `أقل سعر: ${rec.lowest_price.toLocaleString()} ج.م` : 'بدون أسعار'}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {new Date(rec.created_at).toLocaleString('ar-EG')}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Summary & Editable Keywords Section */}
      {(recognizedProduct || keywords.length > 0) && (
        <div
          data-testid="image-search-summary"
          className="bg-slate-900/80 border border-slate-800 rounded-3xl p-5 md:p-6 space-y-5"
        >
          <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-amber-400 text-xs font-bold">
                <Sparkles className="w-4 h-4" />
                <span>تم التعرف على المنتج</span>
              </div>
              <h2 className="text-lg md:text-xl font-black text-white">
                {recognizedProduct?.productNameAr || 'منتج'}
              </h2>
              {recognizedProduct?.productNameEn && (
                <p className="text-xs text-slate-400" dir="ltr">
                  {recognizedProduct.productNameEn}
                </p>
              )}
              <div className="flex flex-wrap gap-2 pt-1 text-[11px] font-bold">
                {recognizedProduct?.brand && (
                  <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200">
                    البراند: {recognizedProduct.brand}
                  </span>
                )}
                {recognizedProduct?.type && (
                  <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200">
                    النوع: {recognizedProduct.type}
                  </span>
                )}
                {recognizedProduct?.color && (
                  <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200">
                    اللون: {recognizedProduct.color}
                  </span>
                )}
                {recognizedProduct?.sizeOrCapacity && (
                  <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200">
                    المقاس/السعة: {recognizedProduct.sizeOrCapacity}
                  </span>
                )}
                {recognizedProduct?.material && (
                  <span className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-200">
                    الخامة: {recognizedProduct.material}
                  </span>
                )}
              </div>
            </div>

            {platforms && (
              <button
                type="button"
                disabled={isSavingSearch || Boolean(savedSearchId)}
                onClick={handleSaveCurrentSearch}
                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:bg-emerald-900/40 disabled:text-emerald-300 text-white font-black text-xs flex items-center justify-center gap-2 cursor-pointer transition whitespace-nowrap"
              >
                <BookmarkPlus className="w-4 h-4" />
                <span>{savedSearchId ? 'تم حفظ البحث' : isSavingSearch ? 'جاري الحفظ...' : 'حفظ نتيجة البحث'}</span>
              </button>
            )}
          </div>

          {/* Editable Keywords */}
          <div className="space-y-2.5 border-t border-slate-800 pt-4">
            <label className="text-xs font-bold text-slate-300 block">
              كلمات البحث المستخدمة (يمكنك تعديلها وإعادة البحث بدون رفع الصورة مجددًا):
            </label>
            <div className="flex flex-wrap gap-2">
              {keywords.map((kw) => (
                <span
                  key={kw}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-xs font-bold text-amber-200"
                >
                  <span>{kw}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveKeyword(kw)}
                    aria-label={`حذف ${kw}`}
                    className="text-slate-400 hover:text-rose-400 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </span>
              ))}
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={newKeywordInput}
                onChange={(e) => setNewKeywordInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddKeyword();
                  }
                }}
                placeholder="أضف كلمة بحث دقيقة (مثلاً: البراند أو المقاس أو الموديل)..."
                className="flex-1 px-4 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white focus:border-amber-500 outline-none"
              />
              <button
                type="button"
                onClick={handleAddKeyword}
                className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-white cursor-pointer transition"
              >
                إضافة كلمة
              </button>
              <button
                type="button"
                disabled={phase === 'searching' || !quota.allowed}
                onClick={runSearchByEditedKeywords}
                className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:bg-slate-700 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${phase === 'searching' ? 'animate-spin' : ''}`} />
                <span>إعادة البحث بالكلمات المعدّلة</span>
              </button>
            </div>
            {queriesUsed.length > 0 && (
              <div
                data-testid="image-search-queries-used"
                className="flex flex-wrap items-center gap-1.5 pt-2 text-[11px]"
              >
                <span className="font-bold text-slate-400">
                  عبارات البحث الفعلية المُجرّبة في المنصات (من الأضيق للأوسع):
                </span>
                {queriesUsed.map((q) => (
                  <span
                    key={q}
                    className="px-2.5 py-1 rounded-lg bg-slate-950/80 border border-slate-700 text-slate-200 font-medium"
                  >
                    {q}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Lowest Price Summary Cards */}
          {platforms && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
              <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 space-y-1">
                <div className="text-[11px] font-bold text-emerald-300">أقل سعر إجمالًا</div>
                <div className="text-xl font-black text-white font-mono">
                  {overallLowest?.price
                    ? `${overallLowest.price.toLocaleString()} ج.م`
                    : 'غير متوفر'}
                </div>
                {overallLowest && (
                  <div className="text-[11px] text-emerald-200/80 truncate">
                    {PLATFORM_LABELS_AR[overallLowest.platform]} • {overallLowest.seller_name || 'بائع'}
                  </div>
                )}
              </div>

              {PLATFORM_ORDER.map((p) => {
                const res = platforms[p];
                const pMs = stageTimings[`${p}Ms` as const];
                return (
                  <div
                    key={p}
                    className={`p-4 rounded-2xl bg-slate-950/70 border ${PLATFORM_ACCENTS[p].border} space-y-1`}
                  >
                    <div className="text-[11px] font-bold text-slate-400 flex items-center justify-between gap-1.5">
                      <span className="flex items-center gap-1.5">
                        <span className={`w-2 h-2 rounded-full ${PLATFORM_ACCENTS[p].dot}`} />
                        <span>أقل سعر في {PLATFORM_LABELS_AR[p]}</span>
                      </span>
                      {typeof pMs === 'number' && (
                        <span className="font-mono text-[10px] text-slate-500">
                          {pMs < 1000 ? `${pMs}ms` : `${(pMs / 1000).toFixed(2)}s`}
                        </span>
                      )}
                    </div>
                    <div className="text-lg font-black text-white font-mono">
                      {res.lowestPrice
                        ? `${res.lowestPrice.toLocaleString()} ج.م`
                        : res.status === 'blocked'
                        ? 'تمنع الجلب حاليًا'
                        : res.status === 'error'
                        ? 'فشل الاتصال'
                        : res.status === 'not_enabled'
                        ? 'غير مفعّل'
                        : '—'}
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">
                      {res.status === 'blocked'
                        ? res.message || 'جوميا تمنع جلب النتائج حاليًا'
                        : res.status === 'not_enabled'
                        ? 'بحث هذه المنصة غير مفعّل بعد'
                        : res.status === 'error'
                        ? res.errorDetail || res.message || PLATFORM_ERROR_TEXT
                        : `${res.items.length} نتيجة${res.lowestSeller ? ` • ${res.lowestSeller}` : ''}`}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Filter Bar */}
      {platforms && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {(
            [
              { id: 'all', label: 'الكل' },
              { id: 'amazon', label: 'أمازون' },
              { id: 'noon', label: 'نون' },
              { id: 'jumia', label: 'جوميا' },
              { id: 'cheapest', label: 'الأرخص أولًا' },
              { id: 'best_match', label: 'الأعلى تطابقًا' },
            ] as Array<{ id: CompetitorFilterMode; label: string }>
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterMode(tab.id)}
              className={`px-4 py-2 rounded-xl text-xs font-black whitespace-nowrap cursor-pointer transition border ${
                filterMode === tab.id
                  ? 'bg-amber-500 border-amber-400 text-slate-950'
                  : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      )}

      {/* Global Empty State (only after all parallel platform searches finish) */}
      {platforms &&
        allSucceededEmpty &&
        !platformLoading.amazon &&
        !platformLoading.noon &&
        !platformLoading.jumia && (
        <div
          data-testid="image-search-empty-state"
          className="bg-slate-900/70 border border-slate-800 rounded-3xl p-10 text-center space-y-2"
        >
          <Search className="w-10 h-10 text-slate-500 mx-auto" />
          <p className="text-base font-black text-white">{EMPTY_RESULTS_TEXT}</p>
        </div>
      )}

      {/* 3 Separate Platform Sections */}
      {platforms &&
        (!allSucceededEmpty ||
          platformLoading.amazon ||
          platformLoading.noon ||
          platformLoading.jumia) && (
        <div className="space-y-8">
          {visiblePlatforms.map((platformKey) => {
            const section = platforms[platformKey];
            const sectionTitle =
              platformKey === 'amazon'
                ? 'منافسو أمازون'
                : platformKey === 'noon'
                ? 'منافسو نون'
                : 'منافسو جوميا';
            const orderedItems = filterAndSortItems(section.items, filterMode);
            const accent = PLATFORM_ACCENTS[platformKey];

            return (
              <section
                key={platformKey}
                data-testid={`platform-section-${platformKey}`}
                className={`bg-slate-900/70 border ${accent.border} rounded-3xl overflow-hidden`}
              >
                <div
                  className={`px-5 py-4 ${accent.headerBg} border-b ${accent.border} flex items-center justify-between gap-3`}
                >
                  <div className="flex items-center gap-2.5">
                    <span className={`w-3 h-3 rounded-full ${accent.dot}`} />
                    <h2 className="text-base md:text-lg font-black text-white">
                      {sectionTitle}
                    </h2>
                    <span
                      className={`px-2.5 py-0.5 rounded-lg border text-[11px] font-bold ${accent.badge}`}
                    >
                      {section.status === 'blocked'
                        ? 'محجوب من المنصة'
                        : section.status === 'error'
                        ? 'فشل الاتصال'
                        : section.status === 'not_enabled'
                        ? 'غير مفعّل'
                        : `${orderedItems.length} منتج`}
                    </span>
                    {typeof stageTimings[`${platformKey}Ms` as const] === 'number' && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-950/70 border border-slate-700 text-[10px] font-mono text-slate-300">
                        {(stageTimings[`${platformKey}Ms` as const] as number) < 1000
                          ? `${stageTimings[`${platformKey}Ms` as const]}ms`
                          : `${((stageTimings[`${platformKey}Ms` as const] as number) / 1000).toFixed(2)}s`}
                      </span>
                    )}
                  </div>
                  {section.lowestPrice && (
                    <span className="text-xs font-bold text-emerald-300 font-mono">
                      الأقل: {section.lowestPrice.toLocaleString()} ج.م
                    </span>
                  )}
                </div>

                <div className="p-5">
                  {Array.isArray(section.queriesTried) && section.queriesTried.length > 0 && (
                    <div className="mb-4 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                      <span className="font-bold text-slate-300">عبارات البحث المستخدمة فعليًا:</span>
                      {section.queriesTried.map((qt) => (
                        <span
                          key={qt}
                          className="px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-slate-300"
                        >
                          {qt}
                        </span>
                      ))}
                    </div>
                  )}
                  {platformLoading[platformKey] ? (
                    <div className="flex items-center justify-center gap-2 py-8 text-xs font-bold text-sky-300">
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>جاري البحث في {PLATFORM_LABELS_AR[platformKey]}...</span>
                    </div>
                  ) : section.status === 'blocked' ? (
                    <div
                      data-testid={`platform-blocked-${platformKey}`}
                      className="flex flex-col items-center justify-center text-center py-8 gap-2 bg-amber-950/20 border border-amber-500/25 rounded-2xl px-4"
                    >
                      <AlertCircle className="w-7 h-7 text-amber-400" />
                      <p className="text-sm font-black text-amber-200">
                        {section.message || 'جوميا تمنع جلب النتائج حاليًا'}
                      </p>
                      {section.errorDetail && (
                        <p className="text-[11px] text-slate-300 max-w-xl break-words" dir="ltr">
                          {section.errorDetail}
                        </p>
                      )}
                    </div>
                  ) : section.status === 'not_enabled' ? (
                    <div
                      data-testid={`platform-not-enabled-${platformKey}`}
                      className="flex flex-col items-center justify-center text-center py-8 gap-2 bg-slate-950/60 border border-slate-700 rounded-2xl px-4"
                    >
                      <AlertCircle className="w-7 h-7 text-slate-400" />
                      <p className="text-sm font-black text-slate-200">
                        بحث هذه المنصة غير مفعّل بعد
                      </p>
                      {section.errorDetail && (
                        <p className="text-[11px] text-slate-400 max-w-xl" dir="ltr">
                          {section.errorDetail}
                        </p>
                      )}
                    </div>
                  ) : section.status === 'error' ? (
                    <div
                      data-testid={`platform-error-${platformKey}`}
                      className="flex flex-col items-center justify-center text-center py-8 gap-2 bg-rose-950/20 border border-rose-500/20 rounded-2xl px-4"
                    >
                      <AlertCircle className="w-7 h-7 text-rose-400" />
                      <p className="text-sm font-black text-rose-200">
                        {section.message || PLATFORM_DELAYED_TEXT}
                      </p>
                      {section.errorDetail && (
                        <p className="text-[11px] text-slate-300 max-w-xl break-words" dir="ltr">
                          {section.errorDetail}
                        </p>
                      )}
                    </div>
                  ) : orderedItems.length === 0 ? (
                    <div className="text-center py-8 text-xs font-bold text-slate-400">
                      تم البحث فعليًا — 0 نتائج مطابقة. {EMPTY_RESULTS_TEXT}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                      {orderedItems.map((item) => {
                        const safeHref = sanitizeExternalHttpUrl(item.product_url);
                        const safeImg = sanitizeExternalHttpUrl(item.image_url);
                        const itemKey = `${item.platform}:${item.external_id}`;
                        const isAdded = addedKeys.has(itemKey);

                        return (
                          <article
                            key={itemKey}
                            className="bg-slate-950/80 border border-slate-800 hover:border-amber-500/40 rounded-2xl p-4 flex flex-col gap-3 transition"
                          >
                            <div className="relative w-full h-44 rounded-xl bg-white/5 overflow-hidden flex items-center justify-center border border-slate-800">
                              {safeImg ? (
                                <img
                                  src={safeImg}
                                  alt={item.title}
                                  loading="lazy"
                                  className="w-full h-full object-contain p-2"
                                />
                              ) : (
                                <ImageIcon className="w-10 h-10 text-slate-600" />
                              )}
                              <span
                                className={`absolute top-2 right-2 px-2 py-1 rounded-lg text-[10px] font-black border ${
                                  item.match_score >= 70
                                    ? 'bg-emerald-500/90 text-slate-950 border-emerald-400'
                                    : item.match_score >= 40
                                    ? 'bg-amber-500/90 text-slate-950 border-amber-400'
                                    : 'bg-slate-900/90 text-slate-200 border-slate-700'
                                }`}
                              >
                                تطابق {item.match_score}%
                              </span>
                            </div>

                            <div className="flex-1 space-y-1.5">
                              <h3 className="text-xs font-bold text-white leading-relaxed line-clamp-2 min-h-[2.5rem]">
                                {item.title}
                              </h3>
                              <div className="text-[11px] text-slate-400 flex items-center gap-1.5">
                                <Tag className="w-3.5 h-3.5 shrink-0 text-slate-500" />
                                <span className="truncate">
                                  {item.seller_name || PLATFORM_LABELS_AR[item.platform]}
                                </span>
                              </div>
                            </div>

                            <div className="space-y-1.5">
                              <div className="flex items-baseline gap-2 flex-wrap">
                                <span className="text-lg font-black text-amber-400 font-mono">
                                  {item.price
                                    ? `${item.price.toLocaleString()} ج.م`
                                    : 'السعر غير متوفر'}
                                </span>
                                {item.original_price && item.price && item.original_price > item.price && (
                                  <span className="text-xs text-slate-500 line-through font-mono">
                                    {item.original_price.toLocaleString()} ج.م
                                  </span>
                                )}
                              </div>

                              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 min-h-[1.25rem]">
                                <span className="flex items-center gap-1 truncate">
                                  {item.shipping_info && (
                                    <>
                                      <Truck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                      <span className="text-emerald-300 truncate">
                                        {item.shipping_info}
                                      </span>
                                    </>
                                  )}
                                </span>
                                {item.rating !== null && (
                                  <span className="flex items-center gap-1 shrink-0 font-bold text-amber-300">
                                    <Star className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                                    <span>{item.rating.toFixed(1)}</span>
                                    {item.reviews_count !== null && (
                                      <span className="text-slate-500 font-normal">
                                        ({item.reviews_count})
                                      </span>
                                    )}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="grid grid-cols-2 gap-2 pt-1">
                              {safeHref ? (
                                <a
                                  href={safeHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white text-[11px] font-black flex items-center justify-center gap-1.5 transition"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                  <span>فتح المنتج</span>
                                </a>
                              ) : (
                                <span className="px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-500 text-[11px] font-bold text-center">
                                  بدون رابط
                                </span>
                              )}
                              <button
                                type="button"
                                disabled={isAdded || !item.price}
                                onClick={() => handleAddCompetitor(item)}
                                className={`px-3 py-2.5 rounded-xl text-[11px] font-black flex items-center justify-center gap-1.5 transition cursor-pointer disabled:cursor-not-allowed ${
                                  isAdded
                                    ? 'bg-emerald-600/20 border border-emerald-500/40 text-emerald-300'
                                    : 'bg-amber-500 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950'
                                }`}
                              >
                                <PlusCircle className="w-3.5 h-3.5" />
                                <span>{isAdded ? 'تمت الإضافة' : 'إضافة كمنافس'}</span>
                              </button>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
