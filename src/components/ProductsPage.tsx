import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Package,
  Search,
  RefreshCw,
  Store,
  Tag,
  Plus,
  X,
  Globe,
  BarChart3,
  Sliders,
  FileSpreadsheet,
  ExternalLink,
  History,
  Link2,
  Trash2,
  AlertTriangle,
  Sparkles
} from 'lucide-react';
import {
  supabase,
  formatSupabaseError,
  Product,
  Trader,
  isDemoOrOrphanProduct,
  purgeFakeDemoProductsFromStorageAndDb,
} from '../lib/supabase';
import {
  isKhaledMohamedName,
  purgeKhaledMohamedFromLocalStorage,
  reconcileKhaledMahrousTraderRecords,
} from '../utils/traderReconciliation';
import { useAuth } from '../context/AuthContext';
import { navigate } from '../utils/navigation';
import { GlobalEmptyState } from './GlobalEmptyState';
import { SyncReportDisplay } from './SyncReportDisplay';
import { FetchProductsModal } from './FetchProductsModal';
import { AiCompetitorDiscoveryModal } from './AiCompetitorDiscoveryModal';
import { dataCache } from '../utils/dataCache';
import { DraggableHandle } from './DraggableHandle';
import { OptimizedImage } from './OptimizedImage';
import { EmergencyErrorBanner } from './EmergencyLoginButton';
import { RADAR_PULL_TO_REFRESH_EVENT } from './PullToRefresh';
import { ProductPriceHistory30DaysChart } from './ProductPriceHistory30DaysChart';
import { ProductSyncHistory30DaysChart } from './ProductSyncHistory30DaysChart';
import {
  ProductPriceHeatmap,
  ActiveHeatmapSelection,
  getPriceZoneForAmount,
} from './ProductPriceHeatmap';
import { isMaintenanceModeActive, MAINTENANCE_MODE_BLOCK_MESSAGE } from '../utils/maintenanceMode';
import { ErrorBoundary } from './ErrorBoundary';
import { VirtualProductGrid } from './VirtualProductGrid';
import { AutoPricingSettingsModal } from './AutoPricingSettingsModal';
import {
  cacheProductsLocally,
  getLocallySavedProducts,
  queueOfflineAction,
  RADAR_OFFLINE_PRODUCTS_SYNCED_EVENT,
} from '../utils/offlineActionQueue';
import {
  ACCEPTED_IMPORT_EXTENSIONS,
  COMPETITOR_UNAVAILABLE_LINK_SP_API_MESSAGE,
  IMPORT_BUTTON_LABEL,
  NOON_IMPORT_BUTTON_LABEL,
  JUMIA_IMPORT_BUTTON_LABEL,
  MISSING_CATALOG_FIELDS_LINK_SP_API_MESSAGE,
  NO_TRADER_SELECTED_ERROR,
  RADAR_COMPETITOR_PRICES_UPDATED_EVENT,
  SellerCentralImportPreview,
  buildAmazonAsinImageUrl,
  getTraderAmazonConnection,
  getTraderNoonConnection,
  getTraderJumiaConnection,
  isAmazonSpApiConfigured,
  mergeCompetitorPricesOntoProducts,
  previewSellerCentralFile,
  sanitizeProductPullError,
  normalizePlatformKey,
} from '../utils/sellerCentralExcelImporter';

interface ProductsPageProps {
  onShowToast?: (message: string) => void;
}

const ProductCard: React.FC<{
  product: Product;
  spApiConfigured: boolean;
  onPlatformChange: (p: string) => void;
  onViewDetails: (product: Product) => void;
  onOpenAiDiscovery: (product: Product) => void;
}> = React.memo(({ product, spApiConfigured, onPlatformChange, onViewDetails, onOpenAiDiscovery }) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const hasPlatform = Boolean(product.platform && product.platform.trim());
  const platLower = (product.platform || '').toLowerCase();
  const isAmazon = platLower === 'amazon';
  const isNoon = platLower === 'noon';

  const platformBadgeStyle = !hasPlatform
    ? 'text-slate-400 bg-slate-800/60 border-slate-700'
    : isAmazon
    ? 'text-amber-300 bg-amber-500/15 border-amber-500/30'
    : isNoon
    ? 'text-yellow-300 bg-yellow-500/15 border-yellow-500/30'
    : 'text-sky-300 bg-sky-500/15 border-sky-500/30';

  const platformDisplayLabel = hasPlatform ? product.platform!.toUpperCase() : 'غير محدد';

  const resolvedImageSrc =
    product.image_url || product.image || buildAmazonAsinImageUrl(product.asin);
  const myPrice = Number(product.price || 0);
  const hasNumericStock =
    product.stock !== null &&
    product.stock !== undefined &&
    Number.isFinite(Number(product.stock));
  const myStock = hasNumericStock ? Number(product.stock) : null;
  const isMissingRealTitle =
    !product.title ||
    (Boolean(product.asin) &&
      product.title.trim().toUpperCase() === product.asin.trim().toUpperCase());
  const hasMissingCatalogFields = !hasNumericStock || isMissingRealTitle;
  const rawStatus = String(product.status || 'active').trim().toLowerCase();
  const isStatusActive = rawStatus === 'active' || rawStatus === 'نشط' || rawStatus === '';
  const statusDisplayLabel = isStatusActive
    ? 'نشط ✓'
    : rawStatus === 'inactive' || rawStatus === 'غير نشط'
    ? 'غير نشط'
    : product.status || 'نشط ✓';

  const rawCompetitor = Number(
    product.competitor_price || product.buy_box_price || product.buybox_price || 0
  );
  const lowestCompetitorPrice =
    Number.isFinite(rawCompetitor) && rawCompetitor > 0 ? rawCompetitor : null;
  const priceDiff =
    myPrice > 0 && lowestCompetitorPrice !== null
      ? Math.round((myPrice - lowestCompetitorPrice) * 100) / 100
      : null;

  return (
    <div
      ref={cardRef}
      className="bg-slate-900 border border-slate-800 hover:border-orange-500/40 transition-colors rounded-3xl p-5 flex flex-col justify-between shadow-lg relative overflow-hidden h-full"
    >
      <DraggableHandle elementId={`product_card_${product.id}`} targetRef={cardRef} position="bottom-right" />

      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span
            onClick={() => {
              if (hasPlatform) onPlatformChange(product.platform!);
            }}
            className={`text-[10px] font-bold uppercase tracking-wider px-2.5 py-1 rounded-xl border ${platformBadgeStyle} ${hasPlatform ? 'cursor-pointer' : ''}`}
            title={hasPlatform ? `تصفية حسب منصة ${product.platform}` : 'منصة غير محددة'}
          >
            {platformDisplayLabel}
          </span>
          <span className="text-[10px] text-slate-500 font-mono">
            {product.created_at ? new Date(product.created_at).toLocaleDateString('ar-EG') : 'محدث'}
          </span>
        </div>

        <div
          onClick={() => onViewDetails(product)}
          className="cursor-pointer group"
          title="اضغط لعرض تفاصيل المنتج والرسم البياني للأسعار"
        >
          <OptimizedImage
            src={resolvedImageSrc}
            alt={product.title}
            asin={product.asin}
            width={320}
            height={180}
            containerClassName="w-full h-[180px] mb-2"
            maxThumbWidth={360}
          />
          <h3 className="text-sm font-black text-white group-hover:text-orange-400 transition-colors whitespace-nowrap overflow-hidden text-ellipsis leading-snug" title={product.title}>
            {product.title}
          </h3>
          {isMissingRealTitle && (
            <p className="text-[10px] font-bold text-amber-300/90 mt-0.5">
              الاسم: يجلب من SP-API
            </p>
          )}
          <div className="flex items-center flex-wrap gap-2 mt-2 text-[11px] font-mono text-slate-400">
            <span className="inline-flex items-center gap-1">
              <Tag className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <span className="font-bold text-amber-300/90">SKU: {product.sku}</span>
            </span>
            {product.asin && (
              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-800/80 text-sky-300 border border-slate-700">
                ASIN: {product.asin}
              </span>
            )}
            {product.product_url && (
              <a
                href={product.product_url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-1 text-emerald-400 hover:text-emerald-300 underline"
              >
                <ExternalLink className="w-3 h-3" />
                <span>رابط</span>
              </a>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2 pt-2 text-xs">
          <div className="bg-slate-950/70 p-2.5 rounded-2xl border border-slate-800/60">
            <div className="text-[10px] text-slate-400 font-bold mb-0.5">سعرك</div>
            <div className="text-sm font-black text-white font-mono">
              {myPrice.toLocaleString()} ج.م
            </div>
          </div>

          <div className="bg-slate-950/70 p-2.5 rounded-2xl border border-slate-800/60">
            <div className="text-[10px] text-slate-400 font-bold mb-0.5">المخزون المتوفر</div>
            {myStock !== null ? (
              <div className="text-sm font-black text-emerald-400 font-mono">
                {myStock.toLocaleString()} قطعة
              </div>
            ) : (
              <div className="text-[10px] font-bold text-amber-300 leading-snug">
                المخزون: غير متوفر في الملف - اجلبه من SP-API
              </div>
            )}
          </div>
        </div>

        {/* Competitor lowest price & comparison */}
        <div className="p-2.5 rounded-2xl bg-slate-950/80 border border-slate-800/80 space-y-1.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400 font-bold">سعر المنافس الأقل:</span>
            <span className="font-mono font-black text-sky-300">
              {lowestCompetitorPrice !== null
                ? `${lowestCompetitorPrice.toLocaleString()} ج.م`
                : '-'}
            </span>
          </div>

          {lowestCompetitorPrice !== null && (product.competitor_seller_id || product.competitor_name) && (
            <div className="flex items-center justify-between gap-2 text-[10px] text-slate-400 pt-1 border-t border-slate-800/60">
              <span className="truncate">{product.competitor_name || 'منافس معتمد'}</span>
              {product.competitor_seller_id && (
                <span className="font-mono text-sky-300 bg-slate-900 px-1.5 py-0.5 rounded border border-slate-800 shrink-0">
                  Seller ID: {product.competitor_seller_id}
                </span>
              )}
            </div>
          )}

          {lowestCompetitorPrice === null && (
            <div className="pt-1.5 border-t border-slate-800/70 text-[10px] text-amber-300/90 font-bold">
              لا يوجد منافسين بعد - الصق رابط المنافس
            </div>
          )}

          {priceDiff !== null ? (
            <div className="flex items-center justify-between gap-2 pt-0.5 border-t border-slate-800/70">
              <span className="text-[11px] text-slate-400 font-bold">الفرق:</span>
              {priceDiff > 0 ? (
                <span className="text-[11px] font-black text-rose-400">
                  أغلى بـ {priceDiff.toLocaleString()} ج.م
                </span>
              ) : priceDiff < 0 ? (
                <span className="text-[11px] font-black text-emerald-400">
                  أرخص بـ {Math.abs(priceDiff).toLocaleString()} ج.م
                </span>
              ) : (
                <span className="text-[11px] font-black text-sky-400">مطابق لأقل منافس</span>
              )}
            </div>
          ) : !spApiConfigured ? (
            <div className="pt-1 border-t border-slate-800/70 flex items-center justify-between gap-2">
              <span className="text-[10px] text-amber-300/90 font-bold leading-snug">
                {hasMissingCatalogFields
                  ? MISSING_CATALOG_FIELDS_LINK_SP_API_MESSAGE
                  : COMPETITOR_UNAVAILABLE_LINK_SP_API_MESSAGE}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  navigate('/settings');
                }}
                className="shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-[10px] font-black cursor-pointer transition-colors"
              >
                <Link2 className="w-3 h-3" />
                <span>ربط</span>
              </button>
            </div>
          ) : null}
        </div>

        {/* AI Competitor Discovery Button */}
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenAiDiscovery(product);
          }}
          className="w-full py-2.5 px-3 rounded-2xl bg-gradient-to-r from-orange-500/20 to-amber-500/20 hover:from-orange-500/30 hover:to-amber-500/30 text-amber-300 border border-orange-500/40 text-xs font-black flex items-center justify-center gap-2 cursor-pointer shadow-md transition-all active:scale-95"
        >
          <Sparkles className="w-4 h-4 text-orange-400" />
          <span>اكتشاف المنافسين بالذكاء الاصطناعي 🤖</span>
        </button>
      </div>

      <div className="pt-3 mt-3 border-t border-slate-800/60 flex items-center justify-between gap-2 text-[10px] text-slate-500">
        <button
          type="button"
          onClick={() => onViewDetails(product)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-orange-500/15 hover:bg-orange-500/25 text-orange-300 border border-orange-500/30 font-bold text-[11px] transition-colors cursor-pointer"
        >
          <BarChart3 className="w-3.5 h-3.5" />
          <span>تحليل السعر (30 يوم)</span>
        </button>
        <span className={isStatusActive ? 'text-sky-400 font-bold' : 'text-amber-400 font-bold'}>
          {statusDisplayLabel}
        </span>
      </div>
    </div>
  );
});
ProductCard.displayName = 'ProductCard';

export const ProductsPage: React.FC<ProductsPageProps> = ({ onShowToast }) => {
  const { user, profile } = useAuth();
  const userEmail = (user?.email || profile?.email || '').trim().toLowerCase();
  const activeAccountKey = String(user?.uid || userEmail || '').trim();

  const [products, setProducts] = useState<Product[]>([]);
  const [traderOptions, setTraderOptions] = useState<Trader[]>([]);

  const [urlTraderId, setUrlTraderId] = useState<string | null>(null);
  const [urlPlatform, setUrlPlatform] = useState<string | null>(null);

  const [currentPage, setCurrentPage] = useState<number>(1);
  const [totalCount, setTotalCount] = useState<number>(0);
  const PAGE_SIZE = 200;

  const [searchQuery, setSearchQuery] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [fetchError, setFetchError] = useState<boolean>(false);
  const [fetchErrorMessage, setFetchErrorMessage] = useState<string | null>(null);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const [isAddModalOpen, setIsAddModalOpen] = useState<boolean>(false);
  const [isFetchModalOpen, setIsFetchModalOpen] = useState<boolean>(false);
  const [selectedProductForDetails, setSelectedProductForDetails] = useState<Product | null>(null);
  const [selectedProductForAiDiscovery, setSelectedProductForAiDiscovery] = useState<Product | null>(null);
  const [heatmapFilter, setHeatmapFilter] = useState<ActiveHeatmapSelection | null>(null);
  const [isSyncingInBackground, setIsSyncingInBackground] = useState<boolean>(false);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [syncStats, setSyncStats] = useState<{
    total: number;
    dbTotal?: number;
    dbPricedCount?: number;
    dbFirstSamplePrice?: number | null;
    new: number;
    updated: number;
  } | null>(null);
  const [isAutoPricingSettingsOpen, setIsAutoPricingSettingsOpen] = useState<boolean>(false);
  const [isImportingExcel, setIsImportingExcel] = useState<boolean>(false);
  const [importFeedback, setImportFeedback] = useState<string | null>(null);
  const [pendingImportPreview, setPendingImportPreview] = useState<SellerCentralImportPreview | null>(null);
  const [isDeleteAllConfirmOpen, setIsDeleteAllConfirmOpen] = useState<boolean>(false);
  const [isDeletingAllProducts, setIsDeletingAllProducts] = useState<boolean>(false);
  const excelInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!selectedProductForDetails) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedProductForDetails(null);
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [selectedProductForDetails]);

  // New product form
  const [newTitle, setNewTitle] = useState<string>('');
  const [newSku, setNewSku] = useState<string>('');
  const [newPrice, setNewPrice] = useState<string>('');
  const [newStock, setNewStock] = useState<string>('15');
  const [newPlatform, setNewPlatform] = useState<string>('amazon');
  const [newTraderId, setNewTraderId] = useState<string>('');

  const tradersCacheKey = `traders_dropdown_options_${activeAccountKey || 'anon'}_v2`;

  const ensureTraderOptions = useCallback(async (): Promise<Trader[]> => {
    if (!activeAccountKey) return [];
    purgeKhaledMohamedFromLocalStorage();
    const cachedTraders = dataCache.getStale<Trader[]>(tradersCacheKey);
    const cachedHasFakeKhaled = Boolean(
      cachedTraders?.data?.some((t) => isKhaledMohamedName(t?.seller_name))
    );
    if (cachedTraders && cachedTraders.data.length > 0 && !cachedHasFakeKhaled) {
      const cleanCached = reconcileKhaledMahrousTraderRecords(cachedTraders.data, supabase);
      setTraderOptions(cleanCached);
      if (!newTraderId && cleanCached[0]) setNewTraderId(cleanCached[0].id);
      if (cachedTraders.isFresh) return cleanCached;
    } else if (cachedHasFakeKhaled) {
      dataCache.invalidate('traders');
    }

    try {
      const { data: tradersData } = await supabase
        .from('traders')
        .select('id, seller_name, email, gmail, seller_id, platform, destination_url, seller_link, store_url, storefront_link')
        .order('created_at', { ascending: false });

      if (Array.isArray(tradersData)) {
        const list = reconcileKhaledMahrousTraderRecords(tradersData as Trader[], supabase);
        setTraderOptions(list);
        dataCache.set(tradersCacheKey, list);
        if (list.length > 0 && !newTraderId) {
          setNewTraderId(list[0].id);
        }
        return list;
      }
    } catch {}
    return cachedTraders?.data
      ? reconcileKhaledMahrousTraderRecords(cachedTraders.data, supabase)
      : traderOptions;
  }, [newTraderId, tradersCacheKey, activeAccountKey, traderOptions]);

  const readQueryParams = useCallback(() => {
    if (typeof window === 'undefined') return { trader_id: null, platform: null };
    const searchParams = new URLSearchParams(window.location.search);
    const trader_id = searchParams.get('trader_id');
    const platform = searchParams.get('platform');
    setUrlTraderId(trader_id);
    setUrlPlatform(platform);
    return { trader_id, platform };
  }, []);

  const fetchProductsAndTraders = useCallback(async (
    forcedTraderId?: string | null,
    forcedPlatform?: string | null,
    page = 1,
    forceFresh = false,
    append = false
  ) => {
    if (!activeAccountKey) {
      setProducts([]);
      setTotalCount(0);
      setIsLoading(false);
      return;
    }

    const trader_id = forcedTraderId !== undefined ? forcedTraderId : urlTraderId;
    const platform = forcedPlatform !== undefined ? forcedPlatform : urlPlatform;
    const cacheKey = `products_${activeAccountKey}_${trader_id || 'all'}_${platform || 'all'}_p${page}`;

    const cached = !forceFresh ? dataCache.getStale<{ products: Product[]; total: number }>(cacheKey) : null;
    if (cached && !append) {
      setProducts(cached.data.products.filter((p) => !isDemoOrOrphanProduct(p)));
      setTotalCount(cached.data.total);
      setCurrentPage(page);
      setIsLoading(false);
    } else if (append) {
      setIsLoadingMore(true);
    } else {
      setIsLoading(true);
    }

    const cachedTraders = dataCache.getStale<Trader[]>(tradersCacheKey);
    if (cachedTraders && cachedTraders.data.length > 0) {
      setTraderOptions(reconcileKhaledMahrousTraderRecords(cachedTraders.data, supabase));
    }

    if (cached?.isFresh && !forceFresh && !append) {
      return;
    }

    try {
      const from = (page - 1) * PAGE_SIZE;
      const to = page * PAGE_SIZE - 1;

      const buildProductQuery = (withCreatedAtOrder = true) => {
        let q: any = supabase
          .from('products')
          .select('*', { count: 'exact' });
        if (withCreatedAtOrder) {
          q = q.order('created_at', { ascending: false });
        }
        // Filter Supabase products query strictly by trader_id ONLY (never eq('platform', ...))
        if (trader_id && trader_id !== 'all') {
          q = q.eq('trader_id', trader_id);
        }
        return q.range(from, to);
      };

      let { data: prodsData, error: prodsError, count } = await buildProductQuery(true);

      if (prodsError) {
        const errMsg = String(prodsError?.message || '').toLowerCase();
        if (errMsg.includes('created_at') || errMsg.includes('column')) {
          const fallbackRes = await buildProductQuery(false);
          prodsData = fallbackRes.data;
          prodsError = fallbackRes.error;
          count = fallbackRes.count;
        }
      }

      if (prodsError) {
        console.error('Error fetching products:', prodsError);
        const formattedErr = formatSupabaseError(prodsError);
        setFetchError(true);
        setFetchErrorMessage(formattedErr);
        setSyncStats(null);
      } else {
        setFetchError(false);
        setFetchErrorMessage(null);
      }
      const fetchedProds = Array.isArray(prodsData) ? (prodsData as Product[]) : [];

      const baseCleanedProds = fetchedProds
        .filter((p) => !isDemoOrOrphanProduct(p))
        .map((p) => ({
          ...p,
          platform: (p.platform || '').includes('amazon')
            ? 'amazon'
            : (p.platform || '').includes('noon')
            ? 'noon'
            : p.platform,
        }));

      const cleanedProds = await mergeCompetitorPricesOntoProducts(baseCleanedProds);

      if (cleanedProds.length > 0 && !prodsError) {
        void cacheProductsLocally(cleanedProds);
      }

      if (prodsError && typeof navigator !== 'undefined' && !navigator.onLine) {
        const localSaved = await getLocallySavedProducts();
        const filteredLocal = await mergeCompetitorPricesOntoProducts(
          localSaved.filter((p) => {
            if (isDemoOrOrphanProduct(p)) return false;
            if (trader_id && trader_id !== 'all' && p.trader_id !== trader_id) return false;
            return true;
          })
        );
        setProducts(filteredLocal);
        setTotalCount(filteredLocal.length);
        setFetchError(false);
        setFetchErrorMessage(null);
        return;
      }

      const total = typeof count === 'number' ? count : cleanedProds.length;

      if (!prodsError) {
        if (total === 0) {
          setSyncStats(null);
          try {
            localStorage.removeItem('radar_last_sync_stats');
          } catch {}
        } else {
          setSyncStats((prev) => (prev ? { ...prev, total, dbTotal: total } : prev));
        }
      }

      if (append) {
        setProducts((prev) => {
          const combined = [...prev, ...cleanedProds];
          return Array.from(new Map(combined.map((item) => [item.id, item])).values());
        });
      } else {
        setProducts(cleanedProds);
      }

      setTotalCount((prevTotal) => (typeof count === 'number' ? count : Math.max(prevTotal, total)));
      setCurrentPage(page);

      dataCache.set(cacheKey, { products: cleanedProds, total });
    } catch (err: any) {
      console.error('Failed to load products data:', err);
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const localSaved = await getLocallySavedProducts();
        const filteredLocal = localSaved.filter((p) => {
          if (isDemoOrOrphanProduct(p)) return false;
          if (trader_id && trader_id !== 'all' && p.trader_id !== trader_id) return false;
          return true;
        });
        setProducts(filteredLocal);
        setTotalCount(filteredLocal.length);
        setFetchError(false);
        setFetchErrorMessage(null);
      } else {
        setFetchError(true);
        setFetchErrorMessage(formatSupabaseError(err));
        setSyncStats(null);
        if (!cached && !append) setProducts([]);
      }
    } finally {
      setIsLoading(false);
      setIsLoadingMore(false);
    }
  }, [urlTraderId, urlPlatform, activeAccountKey, tradersCacheKey]);

  useEffect(() => {
    void purgeFakeDemoProductsFromStorageAndDb(supabase);
    try {
      const raw = localStorage.getItem('radar_last_sync_stats');
      if (raw) setSyncStats(JSON.parse(raw));
    } catch {}

    const { trader_id, platform } = readQueryParams();
    ensureTraderOptions();
    fetchProductsAndTraders(trader_id, platform);

    const handlePopState = () => {
      const current = readQueryParams();
      fetchProductsAndTraders(current.trader_id, current.platform);
    };

    const handleRefresh = () => {
      if (isMaintenanceModeActive()) return;
      const current = readQueryParams();
      fetchProductsAndTraders(current.trader_id, current.platform, 1, true);
    };

    const handleOfflineProductsSynced = () => {
      const current = readQueryParams();
      fetchProductsAndTraders(current.trader_id, current.platform, 1, true);
    };

    const handleCompetitorPricesUpdated = () => {
      setProducts((prev) => {
        void mergeCompetitorPricesOntoProducts(prev).then((merged) => {
          setProducts(merged);
        });
        return prev;
      });
    };

    window.addEventListener('popstate', handlePopState);
    window.addEventListener(RADAR_PULL_TO_REFRESH_EVENT, handleRefresh);
    window.addEventListener(RADAR_OFFLINE_PRODUCTS_SYNCED_EVENT as any, handleOfflineProductsSynced);
    window.addEventListener(RADAR_COMPETITOR_PRICES_UPDATED_EVENT as any, handleCompetitorPricesUpdated);
    return () => {
      window.removeEventListener('popstate', handlePopState);
      window.removeEventListener(RADAR_PULL_TO_REFRESH_EVENT, handleRefresh);
      window.removeEventListener(RADAR_OFFLINE_PRODUCTS_SYNCED_EVENT as any, handleOfflineProductsSynced);
      window.removeEventListener(RADAR_COMPETITOR_PRICES_UPDATED_EVENT as any, handleCompetitorPricesUpdated);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeAccountKey]);

  const handleTraderChange = (newTId: string) => {
    const nextTrader = newTId === 'all' ? null : newTId;
    setUrlTraderId(nextTrader);

    const params = new URLSearchParams();
    if (nextTrader) params.set('trader_id', nextTrader);
    if (urlPlatform && urlPlatform !== 'all') params.set('platform', urlPlatform);

    const queryString = params.toString() ? `?${params.toString()}` : '';
    navigate(`/products${queryString}`);
    fetchProductsAndTraders(nextTrader, urlPlatform);
  };

  const handlePlatformChange = (newPlat: string) => {
    const nextPlat = newPlat === 'all' ? null : newPlat;
    setUrlPlatform(nextPlat);

    const params = new URLSearchParams();
    if (urlTraderId && urlTraderId !== 'all') params.set('trader_id', urlTraderId);
    if (nextPlat) params.set('platform', nextPlat);

    const queryString = params.toString() ? `?${params.toString()}` : '';
    navigate(`/products${queryString}`);
    fetchProductsAndTraders(urlTraderId, nextPlat);
  };

  const handleClearAllFilters = () => {
    setUrlTraderId(null);
    setUrlPlatform(null);
    setHeatmapFilter(null);
    setSearchQuery('');
    navigate('/products');
    fetchProductsAndTraders(null, null);
  };

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    const isOfflineNow = typeof navigator !== 'undefined' && !navigator.onLine;
    const targetTrader =
      newTraderId ||
      (urlTraderId && urlTraderId !== 'all'
        ? urlTraderId
        : traderOptions[0]?.id || (isOfflineNow ? 'offline_local_merchant' : ''));
    if (!newTitle.trim() || !newSku.trim() || !newPrice || !targetTrader) {
      onShowToast?.('⚠️ يرجى تعبئة كافة الحقول واختيار التاجر المالك');
      return;
    }

    const prodRecord = {
      title: newTitle.trim(),
      sku: newSku.trim().toUpperCase(),
      price: parseFloat(newPrice) || 0,
      stock: parseInt(newStock, 10) || 0,
      trader_id: targetTrader,
      platform: newPlatform || urlPlatform || 'amazon',
      status: 'active',
    };

    setIsSubmitting(true);
    try {
      if (isOfflineNow) {
        const { action } = await queueOfflineAction({
          type: 'add_product',
          label: `إضافة منتج: ${prodRecord.title}`,
          payload: prodRecord,
        });

        setProducts((prev) => [{ ...prodRecord, id: action.id } as Product, ...prev]);
        setTotalCount((prev) => prev + 1);
        setIsAddModalOpen(false);
        setNewTitle('');
        setNewSku('');
        setNewPrice('');
        setNewStock('15');
        onShowToast?.(
          `📦 تم حفظ المنتج "${prodRecord.title}" محلياً وسيتم مزامنته تلقائياً عند عودة الاتصال`
        );
        return;
      }

      const { error } = await supabase.from('products').insert([prodRecord]);
      if (error) throw error;

      onShowToast?.(`✅ تم إضافة المنتج "${newTitle}" بنجاح!`);
      dataCache.invalidate('products_');
      setIsAddModalOpen(false);
      setNewTitle('');
      setNewSku('');
      setNewPrice('');
      setNewStock('15');
      fetchProductsAndTraders(urlTraderId, urlPlatform, 1, true);
    } catch (err: any) {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const { action } = await queueOfflineAction({
          type: 'add_product',
          label: `إضافة منتج: ${prodRecord.title}`,
          payload: prodRecord,
        });
        setProducts((prev) => [{ ...prodRecord, id: action.id } as Product, ...prev]);
        setTotalCount((prev) => prev + 1);
        setIsAddModalOpen(false);
        setNewTitle('');
        setNewSku('');
        setNewPrice('');
        setNewStock('15');
        onShowToast?.(
          `📦 تم حفظ المنتج "${prodRecord.title}" محلياً وسيتم مزامنته تلقائياً عند عودة الاتصال`
        );
      } else {
        onShowToast?.(`❌ فشل حفظ المنتج: ${err.message || 'حدث خطأ'}`);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredProducts = useMemo(() => {
    let list = products;

    // Optional client-side platform filtering ONLY for products that explicitly store platform
    if (urlPlatform && urlPlatform !== 'all') {
      const targetPlat = urlPlatform.trim().toLowerCase();
      list = list.filter((p) => {
        const plat = String(p.platform || '').trim().toLowerCase();
        if (!plat) return true;
        return plat === targetPlat || plat.includes(targetPlat);
      });
    }

    if (heatmapFilter) {
      list = list.filter((p) => {
        const zone = getPriceZoneForAmount(Number(p.price) || 0);
        if (zone.id !== heatmapFilter.zoneId) return false;
        if (heatmapFilter.platformId) {
          const plat = (p.platform || '').trim().toLowerCase();
          const normPlat = plat.includes('amazon')
            ? 'amazon'
            : plat.includes('noon')
            ? 'noon'
            : plat.includes('jumia')
            ? 'jumia'
            : plat || 'other';
          if (normPlat !== heatmapFilter.platformId) return false;
        }
        return true;
      });
    }

    if (!searchQuery.trim()) return list;
    const q = searchQuery.toLowerCase();
    return list.filter((p) => {
      const titleMatch = p.title && p.title.toLowerCase().includes(q);
      const skuMatch = p.sku && p.sku.toLowerCase().includes(q);
      const platformMatch = p.platform && p.platform.toLowerCase().includes(q);
      const traderMatch = (p as any).traders?.seller_name && (p as any).traders.seller_name.toLowerCase().includes(q);
      return titleMatch || skuMatch || platformMatch || traderMatch;
    });
  }, [products, searchQuery, heatmapFilter, urlPlatform]);

  const availablePlatforms = useMemo(() => {
    const set = new Set<string>();
    products.forEach((p) => {
      if (p.platform && p.platform.trim()) {
        set.add(p.platform.trim().toLowerCase());
      }
    });
    return Array.from(set);
  }, [products]);

  const activeTraderObj = useMemo(() => {
    if (urlTraderId && urlTraderId !== 'all') {
      return traderOptions.find((t) => t.id === urlTraderId) || null;
    }
    return traderOptions.length === 1 ? traderOptions[0] : null;
  }, [urlTraderId, traderOptions]);

  const activeTraderName = urlTraderId && urlTraderId !== 'all'
    ? (activeTraderObj?.seller_name || 'التاجر المحدد')
    : null;
  const activePlatformName = urlPlatform && urlPlatform !== 'all'
    ? (urlPlatform === 'amazon' ? 'Amazon' : urlPlatform === 'noon' ? 'Noon' : urlPlatform.toUpperCase())
    : null;

  const isFiltered = Boolean(activeTraderName || activePlatformName || heatmapFilter);

  const deleteTargetTraderId = useMemo(() => {
    if (urlTraderId && urlTraderId !== 'all') return urlTraderId.trim();
    return activeTraderObj?.id?.trim() || '';
  }, [urlTraderId, activeTraderObj]);

  const handleConfirmDeleteAllTraderProducts = async () => {
    if (!deleteTargetTraderId) {
      onShowToast?.(NO_TRADER_SELECTED_ERROR);
      setIsDeleteAllConfirmOpen(false);
      return;
    }
    if (isMaintenanceModeActive()) {
      onShowToast?.(`⚠️ ${MAINTENANCE_MODE_BLOCK_MESSAGE}`);
      setIsDeleteAllConfirmOpen(false);
      return;
    }

    setIsDeletingAllProducts(true);
    try {
      const { error } = await supabase
        .from('products')
        .delete()
        .eq('trader_id', deleteTargetTraderId);
      if (error) throw error;

      try {
        localStorage.removeItem(`radar_multi_tenant_products_${deleteTargetTraderId}`);
        localStorage.removeItem('radar_last_sync_stats');
      } catch {}

      dataCache.invalidate('products_');
      setProducts([]);
      setTotalCount(0);
      setSyncStats(null);
      setHeatmapFilter(null);
      setIsDeleteAllConfirmOpen(false);

      const msg = '✅ تم حذف كل منتجات هذا التاجر بنجاح — يمكنك الآن إعادة استيراد الملف';
      setImportFeedback(msg);
      onShowToast?.(msg);
    } catch (err) {
      const errMsg = `❌ تعذر حذف منتجات التاجر: ${formatSupabaseError(err)}`;
      setImportFeedback(errMsg);
      onShowToast?.(errMsg);
    } finally {
      setIsDeletingAllProducts(false);
    }
  };

  const modalTargetTrader: Trader = useMemo(() => {
    if (activeTraderObj) return activeTraderObj;
    const resolvedId = urlTraderId && urlTraderId !== 'all' ? urlTraderId.trim() : '';
    return {
      id: resolvedId,
      user_id: 'founder',
      seller_name: resolvedId ? 'التاجر المحدد' : NO_TRADER_SELECTED_ERROR,
      email: '',
      phone: '',
      platform: urlPlatform || 'amazon',
      status: 'active',
      seller_id: resolvedId,
    };
  }, [activeTraderObj, urlTraderId, urlPlatform]);

  const handleOpenFetchAllModal = async () => {
    if (isMaintenanceModeActive()) {
      onShowToast?.(`⚠️ ${MAINTENANCE_MODE_BLOCK_MESSAGE}`);
      return;
    }
    setIsSyncingInBackground(true);
    const loadedTraders = await ensureTraderOptions();
    setIsSyncingInBackground(false);
    const explicitTraderId =
      urlTraderId && urlTraderId !== 'all'
        ? urlTraderId.trim()
        : loadedTraders.length === 1
        ? loadedTraders[0].id
        : '';
    if (!explicitTraderId) {
      setImportFeedback(NO_TRADER_SELECTED_ERROR);
      onShowToast?.(NO_TRADER_SELECTED_ERROR);
      return;
    }
    setIsFetchModalOpen(true);
  };

  const handleDirectExcelImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (isMaintenanceModeActive()) {
      onShowToast?.(`⚠️ ${MAINTENANCE_MODE_BLOCK_MESSAGE}`);
      return;
    }
    setIsImportingExcel(true);
    setImportFeedback(null);
    try {
      let targetId = urlTraderId && urlTraderId !== 'all' ? urlTraderId.trim() : '';
      let matchedTrader = activeTraderObj;
      if (!targetId) {
        const loaded = traderOptions.length > 0 ? traderOptions : await ensureTraderOptions();
        if (loaded.length === 1) {
          targetId = loaded[0].id;
          matchedTrader = loaded[0];
        }
      }
      if (!targetId) {
        throw new Error(NO_TRADER_SELECTED_ERROR);
      }
      const preview = await previewSellerCentralFile(
        file,
        targetId,
        urlPlatform && urlPlatform !== 'all' ? urlPlatform : 'amazon'
      );
      setPendingImportPreview({
        ...preview,
        traderName: matchedTrader?.seller_name || modalTargetTrader.seller_name,
      });
      setIsFetchModalOpen(true);
    } catch (err) {
      const cleanMsg = sanitizeProductPullError(err);
      setImportFeedback(cleanMsg);
      onShowToast?.(cleanMsg);
    } finally {
      setIsImportingExcel(false);
      if (excelInputRef.current) {
        excelInputRef.current.value = '';
      }
    }
  };

  return (
    <div className="w-full space-y-6 font-['Cairo']" dir="rtl">
      <div className="flex flex-col md:flex-row items-center justify-between gap-4 bg-slate-900/60 p-6 rounded-3xl border border-slate-800 shadow-xl">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-2xl bg-sky-500/20 flex items-center justify-center text-sky-400 border border-sky-500/30 shadow-inner">
            <Package className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-black text-white">إدارة المنتجات 📦</h2>
            <p className="text-xs text-slate-400">
              القائمة الرئيسية لمنتجات التجار | إجمالي المنتجات المعروضة:{' '}
              <span className="font-mono font-bold text-amber-400">{totalCount}</span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
          <input
            ref={excelInputRef}
            type="file"
            accept={ACCEPTED_IMPORT_EXTENSIONS}
            data-testid="products-excel-file-input"
            onChange={handleDirectExcelImport}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => excelInputRef.current?.click()}
            disabled={isImportingExcel}
            className="px-4 py-2.5 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs flex items-center gap-2 shadow-lg shadow-emerald-500/20 transition-colors duration-200 cursor-pointer justify-center disabled:opacity-50"
          >
            {isImportingExcel ? (
              <RefreshCw className="w-4 h-4 animate-spin" />
            ) : (
              <FileSpreadsheet className="w-4 h-4" />
            )}
            <span>
              {isImportingExcel
                ? 'جاري قراءة الملف...'
                : normalizePlatformKey(urlPlatform || '') === 'noon'
                ? NOON_IMPORT_BUTTON_LABEL
                : normalizePlatformKey(urlPlatform || '') === 'jumia'
                ? JUMIA_IMPORT_BUTTON_LABEL
                : IMPORT_BUTTON_LABEL}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setIsAutoPricingSettingsOpen(true)}
            className="px-4 py-2.5 rounded-2xl bg-gradient-to-r from-orange-500 to-amber-500 hover:from-orange-400 hover:to-amber-400 text-slate-950 font-black text-xs flex items-center gap-2 shadow-lg shadow-orange-500/20 transition-colors duration-200 cursor-pointer justify-center"
          >
            <Sliders className="w-4 h-4" />
            <span>إعدادات التسعير الآلي ⚙️</span>
          </button>
          <button
            type="button"
            onClick={() => navigate('/import-history')}
            className="px-4 py-2.5 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 font-bold text-xs flex items-center gap-2 transition-colors duration-200 cursor-pointer justify-center whitespace-nowrap"
          >
            <History className="w-4 h-4 text-amber-400" />
            <span>سجل عمليات الاستيراد</span>
          </button>
          <button
            type="button"
            onClick={handleOpenFetchAllModal}
            className="px-4 py-2.5 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs flex items-center gap-2 shadow-lg shadow-amber-500/20 transition-colors duration-200 cursor-pointer justify-center"
          >
            <RefreshCw className={`w-4 h-4 ${isSyncingInBackground ? 'animate-spin' : ''}`} />
            <span>سحب كل منتجات المتجر</span>
          </button>
          {isSyncingInBackground && (
            <span className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-300 bg-amber-500/10 border border-amber-500/30 px-3 py-2 rounded-2xl">
              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              <span>جاري الفتح...</span>
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              ensureTraderOptions();
              setIsAddModalOpen(true);
            }}
            className="px-5 py-2.5 rounded-2xl bg-gradient-to-r from-sky-500 to-blue-600 hover:from-sky-400 hover:to-blue-500 text-white font-black text-xs flex items-center gap-2 shadow-lg shadow-sky-500/20 transition-colors duration-200 cursor-pointer justify-center flex-1 md:flex-initial"
          >
            <Plus className="w-4 h-4" />
            <span>➕ إضافة منتج جديد</span>
          </button>
          <button
            type="button"
            onClick={() => fetchProductsAndTraders(urlTraderId, urlPlatform, 1, true)}
            className="p-2.5 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors duration-200 cursor-pointer"
            title="تحديث البيانات"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className="bg-gradient-to-r from-amber-500/15 via-slate-900 to-sky-500/15 border border-amber-500/40 p-4 rounded-3xl shadow-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-amber-300 flex items-center justify-center shrink-0 border border-amber-500/30">
            <Store className="w-5 h-5" />
          </div>
          <div>
            <div className="text-sm font-black text-white flex items-center gap-2 flex-wrap">
              <span>
                منتجات تاجر: <strong className="text-amber-400">{activeTraderName || 'جميع التجار'}</strong>
              </span>
              {activePlatformName && (
                <>
                  <span className="text-slate-500">-</span>
                  <span>
                    منصة: <strong className="text-sky-400">{activePlatformName}</strong>
                  </span>
                </>
              )}
              <span className="bg-amber-500/20 text-amber-300 text-xs px-2.5 py-0.5 rounded-full font-mono font-bold border border-amber-500/30">
                ({filteredProducts.length} منتج)
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5">
              عرض تفاصيل الكتالوج الخاص بالتاجر المحدد من قاعدة البيانات
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
          {deleteTargetTraderId && (
            <button
              type="button"
              data-testid="delete-all-trader-products-btn"
              onClick={() => setIsDeleteAllConfirmOpen(true)}
              disabled={isDeletingAllProducts}
              className="px-4 py-2 rounded-2xl bg-rose-950/70 hover:bg-rose-900/90 text-rose-200 border border-rose-500/40 font-black text-xs transition flex items-center gap-1.5 cursor-pointer shadow-sm w-full sm:w-auto justify-center disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4 text-rose-400" />
              <span>حذف كل منتجات هذا التاجر</span>
            </button>
          )}

          {isFiltered && (
            <button
              type="button"
              onClick={handleClearAllFilters}
              className="px-4 py-2 rounded-2xl bg-slate-800 hover:bg-slate-700 text-amber-400 hover:text-amber-300 font-bold text-xs border border-amber-500/30 transition flex items-center gap-1.5 cursor-pointer shadow-sm w-full sm:w-auto justify-center"
            >
              <X className="w-4 h-4" />
              <span>عرض الكل (مسح الفلتر)</span>
            </button>
          )}
        </div>
      </div>

      {importFeedback && (
        <div
          role="status"
          className="p-4 rounded-2xl bg-emerald-950/50 border border-emerald-500/40 text-emerald-200 text-xs font-bold flex items-center justify-between gap-3"
        >
          <span>{importFeedback}</span>
          <button
            type="button"
            onClick={() => setImportFeedback(null)}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {syncStats && <SyncReportDisplay stats={syncStats} />}

      <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
        <div className="md:col-span-6 relative">
          <Search className="w-4 h-4 text-slate-500 absolute right-4 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="بحث عن منتج بالاسم أو رمز SKU أو المنصة..."
            className="w-full bg-slate-900 border border-slate-800 rounded-2xl pr-11 pl-4 py-3 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-sky-500/50 shadow-inner"
          />
        </div>

        <div className="md:col-span-3">
          <label htmlFor="trader-filter-select" className="sr-only">فلتر حسب التاجر</label>
          <div className="relative">
            <Store className="w-4 h-4 text-amber-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              id="trader-filter-select"
              value={urlTraderId || 'all'}
              onFocus={() => ensureTraderOptions()}
              onChange={(e) => handleTraderChange(e.target.value)}
              className="w-full bg-slate-900 border border-slate-800 rounded-2xl pr-10 pl-4 py-3 text-xs font-bold text-white focus:outline-none focus:border-amber-500/50 appearance-none shadow-inner cursor-pointer"
            >
              <option value="all">🏢 جميع التجار ({traderOptions.length})</option>
              {traderOptions.map((trader) => (
                <option key={trader.id} value={trader.id}>
                  {trader.seller_name} ({trader.platform || 'عام'})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="md:col-span-3">
          <label htmlFor="platform-filter-select" className="sr-only">فلتر حسب المنصة</label>
          <div className="relative">
            <Globe className="w-4 h-4 text-sky-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              id="platform-filter-select"
              value={urlPlatform || 'all'}
              onChange={(e) => handlePlatformChange(e.target.value)}
              className="w-full bg-slate-900 border border-slate-800 rounded-2xl pr-10 pl-4 py-3 text-xs font-bold text-white focus:outline-none focus:border-sky-500/50 appearance-none shadow-inner cursor-pointer"
            >
              <option value="all">🌐 كل المنتجات ({products.length})</option>
              {availablePlatforms.length > 0 && availablePlatforms.map((plat) => {
                const label = plat === 'amazon' ? 'أمازون (Amazon) 🛒' : plat === 'noon' ? 'نون (Noon) 🟡' : plat === 'jumia' ? 'جوميا (Jumia) 🟠' : plat.toUpperCase();
                return (
                  <option key={plat} value={plat}>
                    {label}
                  </option>
                );
              })}
            </select>
          </div>
        </div>
      </div>

      {products.length > 0 && (
        <ErrorBoundary
          sectionName="products-price-heatmap"
          sectionTitle="خريطة النطاقات السعرية الأكثر منافسة"
          sectionDescription="تعذر معالجة وتصنيف النطاقات السعرية حالياً. باقي منتجات الكتالوج معروضة بالكامل أدناه."
        >
          <ProductPriceHeatmap
            products={products}
            activeFilter={heatmapFilter}
            onSelectFilter={setHeatmapFilter}
          />
        </ErrorBoundary>
      )}

      {fetchError && (
        <EmergencyErrorBanner
          message={
            fetchErrorMessage
              ? `تعذر جلب المنتجات من Supabase: ${fetchErrorMessage}`
              : 'تعذر جلب المنتجات من قاعدة البيانات — لا توجد بيانات.'
          }
          onRetry={() => fetchProductsAndTraders(urlTraderId, urlPlatform, 1, true)}
        />
      )}

      <ErrorBoundary
        sectionName="products-grid"
        sectionTitle="قائمة وشبكة كروت المنتجات"
        sectionDescription="حدث خطأ غير متوقع أثناء معالجة كروت المنتجات. بياناتك محفوظة بأمان في قاعدة البيانات."
      >
        {filteredProducts.length === 0 ? (
          <GlobalEmptyState
            icon={<Package className="w-10 h-10 text-amber-400" />}
            message={
              fetchError
                ? fetchErrorMessage
                  ? `تعذر جلب المنتجات: ${fetchErrorMessage}`
                  : 'لا توجد بيانات'
                : 'لا توجد منتجات بعد - اسحب من أمازون'
            }
            description="يتم عرض المنتجات الحقيقية المسحوبة من Amazon SP-API أو المستوردة من ملفات المتجر فقط."
            actionLabel={isFiltered ? 'مسح الفلتر وعرض الكل' : 'إضافة منتج جديد'}
            onActionClick={isFiltered ? handleClearAllFilters : () => { ensureTraderOptions(); setIsAddModalOpen(true); }}
          />
        ) : (
          <VirtualProductGrid
            items={filteredProducts}
            keyExtractor={(product) => product.id}
            estimatedRowHeight={500}
            rowGap={20}
            overscanRows={2}
            maxViewportHeight={780}
            renderItem={(product) => (
              <ProductCard
                product={product}
                spApiConfigured={isAmazonSpApiConfigured()}
                onPlatformChange={handlePlatformChange}
                onViewDetails={(p) => setSelectedProductForDetails(p)}
                onOpenAiDiscovery={(p) => setSelectedProductForAiDiscovery(p)}
              />
            )}
          />
        )}
      </ErrorBoundary>

      {selectedProductForAiDiscovery && (
        <AiCompetitorDiscoveryModal
          product={selectedProductForAiDiscovery}
          merchantSellerId={
            traderOptions.find((t) => t.id === selectedProductForAiDiscovery.trader_id)?.seller_id ||
            selectedProductForAiDiscovery.trader_id
          }
          isOpen={Boolean(selectedProductForAiDiscovery)}
          onClose={() => setSelectedProductForAiDiscovery(null)}
          onShowToast={onShowToast}
          onCompetitorSaved={() => {
            fetchProductsAndTraders(urlTraderId, urlPlatform, 1, true);
          }}
        />
      )}

      {products.length > 0 && products.length < totalCount && (
        <div className="flex flex-col items-center justify-center gap-3 pt-6">
          <p className="text-xs text-slate-400 font-bold">
            تم عرض <span className="text-amber-400 font-mono">{products.length}</span> من أصل <span className="text-white font-mono">{totalCount}</span> منتج
          </p>
          <button
            type="button"
            onClick={() => fetchProductsAndTraders(urlTraderId, urlPlatform, currentPage + 1, true, true)}
            disabled={isLoadingMore}
            className="px-8 py-3 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs transition-colors duration-200 shadow-lg inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {isLoadingMore ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            <span>{isLoadingMore ? 'جاري التحميل...' : 'عرض المزيد (200 منتج إضافي)'}</span>
          </button>
        </div>
      )}

      {isFetchModalOpen && (
        <FetchProductsModal
          trader={modalTargetTrader}
          isOpen={isFetchModalOpen}
          platformOverride={urlPlatform || undefined}
          initialPreview={pendingImportPreview}
          autoStartSpApi={Boolean(
            normalizePlatformKey(urlPlatform || modalTargetTrader.platform || 'amazon') === 'noon'
              ? getTraderNoonConnection(modalTargetTrader).noonApiToken
              : normalizePlatformKey(urlPlatform || modalTargetTrader.platform || 'amazon') === 'jumia'
              ? getTraderJumiaConnection(modalTargetTrader).jumiaApiKey
              : getTraderAmazonConnection(modalTargetTrader).refreshToken
          )}
          onClose={() => {
            setIsFetchModalOpen(false);
            setPendingImportPreview(null);
          }}
          onShowToast={onShowToast}
          onSyncCompleted={(stats) => {
            setSyncStats(stats);
            setPendingImportPreview(null);
            fetchProductsAndTraders(urlTraderId, urlPlatform, 1, true);
          }}
        />
      )}

      {isAutoPricingSettingsOpen && (
        <AutoPricingSettingsModal
          isOpen={isAutoPricingSettingsOpen}
          onClose={() => setIsAutoPricingSettingsOpen(false)}
          onShowToast={onShowToast}
        />
      )}

      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-md w-full p-6 text-right shadow-2xl">
            <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-800">
              <button type="button" onClick={() => setIsAddModalOpen(false)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="w-5 h-5" />
              </button>
              <h3 className="text-base font-black text-white">إضافة منتج جديد</h3>
            </div>
            <form onSubmit={handleAddProduct} className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">التاجر المالك *</label>
                <select
                  value={newTraderId}
                  onChange={(e) => setNewTraderId(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-500"
                >
                  {traderOptions.map((trader) => (
                    <option key={trader.id} value={trader.id}>
                      {trader.seller_name} ({trader.platform})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">عنوان المنتج *</label>
                <input
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="مثال: اسم المنتج الحقيقي"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-sky-500"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">رمز التخزين التعريفي (SKU) *</label>
                <input
                  type="text"
                  required
                  value={newSku}
                  onChange={(e) => setNewSku(e.target.value)}
                  placeholder="مثال: 8D-X6ON-F44R"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-sky-500 font-mono"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1">السعر (ج.م) *</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={newPrice}
                    onChange={(e) => setNewPrice(e.target.value)}
                    placeholder="950"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-sky-500 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-300 mb-1">الكمية بالمخزن</label>
                  <input
                    type="number"
                    value={newStock}
                    onChange={(e) => setNewStock(e.target.value)}
                    placeholder="15"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white placeholder-slate-600 focus:outline-none focus:border-sky-500 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-300 mb-1">المنصة</label>
                <select
                  value={newPlatform}
                  onChange={(e) => setNewPlatform(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-sm text-white focus:outline-none focus:border-sky-500"
                >
                  <option value="amazon">أمازون (Amazon)</option>
                  <option value="noon">نون (Noon)</option>
                  <option value="jumia">جوميا (Jumia)</option>
                  <option value="raneen">رنين (Raneen)</option>
                </select>
              </div>

              <div className="pt-2 flex gap-2">
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="flex-1 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-white font-black text-xs transition disabled:opacity-50 cursor-pointer"
                >
                  {isSubmitting ? 'جاري الحفظ...' : 'حفظ المنتج'}
                </button>
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs cursor-pointer"
                >
                  إلغاء
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {selectedProductForDetails && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm overflow-y-auto"
          onClick={() => setSelectedProductForDetails(null)}
          dir="rtl"
        >
          <div
            className="bg-slate-950 border border-slate-800 rounded-3xl max-w-3xl w-full p-5 sm:p-6 text-right shadow-2xl space-y-5 my-auto max-h-[92vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-800">
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-16 h-16 rounded-2xl bg-slate-900 border border-slate-800 p-1.5 shrink-0 overflow-hidden">
                  <OptimizedImage
                    src={
                      selectedProductForDetails.image_url ||
                      selectedProductForDetails.image ||
                      buildAmazonAsinImageUrl(selectedProductForDetails.asin)
                    }
                    alt={selectedProductForDetails.title}
                    asin={selectedProductForDetails.asin}
                    width={64}
                    height={64}
                    containerClassName="w-full h-full"
                    maxThumbWidth={128}
                  />
                </div>
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30">
                      {selectedProductForDetails.platform || 'عام'}
                    </span>
                    <span className="text-[11px] font-mono text-slate-400">
                      SKU: <strong className="text-sky-300">{selectedProductForDetails.sku}</strong>
                    </span>
                    {selectedProductForDetails.asin && (
                      <span className="text-[11px] font-mono text-sky-300">
                        ASIN: {selectedProductForDetails.asin}
                      </span>
                    )}
                    <span className="text-[11px] font-mono text-emerald-400 font-bold">
                      {selectedProductForDetails.stock !== null &&
                      selectedProductForDetails.stock !== undefined
                        ? `المخزون: ${selectedProductForDetails.stock} قطعة`
                        : 'المخزون: غير متوفر في الملف'}
                    </span>
                  </div>
                  <h3 className="text-base font-black text-white leading-snug">
                    {selectedProductForDetails.title}
                  </h3>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedProductForDetails(null)}
                className="p-2 rounded-xl bg-slate-900 hover:bg-rose-600 text-slate-300 hover:text-white border border-slate-800 transition-colors cursor-pointer shrink-0"
                title="إغلاق"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <ErrorBoundary
              sectionName="product-price-chart"
              sectionTitle="مخطط تغيرات السعر التاريخي (30 يوماً)"
              sectionDescription="تعذر رسم الأعمدة التاريخية للسعر مؤقتاً. بيانات المنتج والتاجر تظل متاحة بشكل كامل."
            >
              <ProductPriceHistory30DaysChart
                traderId={selectedProductForDetails.trader_id}
                productId={selectedProductForDetails.id}
                sku={selectedProductForDetails.sku}
                asin={selectedProductForDetails.asin}
                title={selectedProductForDetails.title}
                currentPrice={Number(selectedProductForDetails.price || 0)}
                competitorPrice={selectedProductForDetails.competitor_price ?? null}
                buyBoxPrice={
                  selectedProductForDetails.buy_box_price ??
                  selectedProductForDetails.buybox_price ??
                  null
                }
                competitorsCount={selectedProductForDetails.competitors_count ?? null}
                platform={selectedProductForDetails.platform}
              />
            </ErrorBoundary>

            <ErrorBoundary
              sectionName="product-sync-chart"
              sectionTitle="سجل مزامنة بيانات المنتج"
              sectionDescription="تعذر تحميل أوقات وتكرار المزامنة التلقائية لهذا المنتج."
            >
              <ProductSyncHistory30DaysChart
                traderId={selectedProductForDetails.trader_id}
                productId={selectedProductForDetails.id}
                sku={selectedProductForDetails.sku}
                title={selectedProductForDetails.title}
              />
            </ErrorBoundary>

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setSelectedProductForDetails(null)}
                className="px-5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs cursor-pointer transition-colors"
              >
                إغلاق النافذة
              </button>
            </div>
          </div>
        </div>
      )}

      {isDeleteAllConfirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="تأكيد حذف كل منتجات التاجر"
          dir="rtl"
        >
          <div className="bg-slate-900 border border-rose-500/40 rounded-3xl max-w-md w-full p-6 text-right shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-rose-500/20 text-rose-400 flex items-center justify-center shrink-0 border border-rose-500/30">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="text-base font-black text-white">تأكيد حذف كل منتجات التاجر</h3>
                <p className="text-xs text-slate-300 leading-relaxed">
                  هل أنت متأكد من حذف جميع منتجات التاجر{' '}
                  <strong className="text-amber-300">{activeTraderName || deleteTargetTraderId}</strong>{' '}
                  من قاعدة البيانات ({totalCount} منتج) تمهيداً لإعادة استيراد الملف بالأسعار والصور الصحيحة؟
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setIsDeleteAllConfirmOpen(false)}
                disabled={isDeletingAllProducts}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs cursor-pointer disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                data-testid="confirm-delete-all-products-btn"
                onClick={handleConfirmDeleteAllTraderProducts}
                disabled={isDeletingAllProducts}
                className="px-5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-black text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {isDeletingAllProducts ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" />
                )}
                <span>{isDeletingAllProducts ? 'جاري الحذف...' : 'تأكيد حذف الكل'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ProductsPage;
