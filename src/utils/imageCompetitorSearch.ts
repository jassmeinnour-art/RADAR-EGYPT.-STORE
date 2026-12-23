import {
  supabase,
  supabaseClient,
  isSupabaseConfigured,
  getActiveSupabaseSession,
  getSupabaseSyncConfig,
} from '../lib/supabase';
import { saveCompetitorPricesLocally } from './sellerCentralExcelImporter';
import { getUserTrialStatus } from './userTrial';

export type CompetitorPlatform = 'amazon' | 'noon' | 'jumia';

export type CompetitorFilterMode =
  | 'all'
  | 'amazon'
  | 'noon'
  | 'jumia'
  | 'cheapest'
  | 'best_match';

export interface RecognizedProduct {
  productNameAr: string;
  productNameEn: string;
  brand: string;
  category: string;
  type: string;
  color: string;
  sizeOrCapacity: string;
  material: string;
  keywords: string[];
}

export interface ImageCompetitorItem {
  id?: string;
  platform: CompetitorPlatform;
  external_id: string;
  title: string;
  seller_name: string | null;
  price: number | null;
  original_price: number | null;
  currency: string;
  shipping_info: string | null;
  rating: number | null;
  reviews_count: number | null;
  match_score: number;
  product_url: string;
  image_url: string | null;
  added_as_competitor?: boolean;
}

export interface PlatformSearchResult {
  platform: CompetitorPlatform;
  status: 'ok' | 'empty' | 'error' | 'not_enabled' | 'blocked';
  message?: string;
  errorDetail?: string;
  queriesTried?: string[];
  items: ImageCompetitorItem[];
  lowestPrice: number | null;
  lowestSeller: string | null;
}

export interface ImageCompetitorSearchTimings {
  analyzeMs?: number;
  amazonMs?: number;
  noonMs?: number;
  jumiaMs?: number;
}

export interface ImageCompetitorSearchResponse {
  success: boolean;
  searchId?: string | null;
  step?: 'recognized';
  platform?: CompetitorPlatform;
  result?: PlatformSearchResult;
  recognizedProduct?: RecognizedProduct;
  keywords?: string[];
  queriesUsed?: string[];
  platforms?: Record<CompetitorPlatform, PlatformSearchResult>;
  overallLowest?: {
    price: number | null;
    platform: CompetitorPlatform;
    seller_name: string | null;
    title: string;
    product_url: string;
  } | null;
  totalResults?: number;
  timingMs?: number;
  timings?: ImageCompetitorSearchTimings;
  timestamp?: string;
  error?: string;
  code?: string;
}

export interface SavedImageSearchRecord {
  id: string;
  user_id: string;
  trader_id: string | null;
  product_id: string | null;
  image_data_url: string;
  recognized_name_ar: string;
  recognized_name_en: string;
  brand: string | null;
  product_type: string | null;
  color: string | null;
  size_or_capacity: string | null;
  material: string | null;
  keywords: string[];
  lowest_price: number | null;
  lowest_platform: CompetitorPlatform | null;
  lowest_seller: string | null;
  results_count: number;
  created_at: string;
  results?: ImageCompetitorItem[];
}

export interface ImageSearchQuotaStatus {
  allowed: boolean;
  isUnlimited: boolean;
  isSubscribed: boolean;
  isTrialActive: boolean;
  daysRemaining: number | 'غير محدود';
  usedCount: number;
  limit: number | null;
  remainingCount: number | null;
  reason?: 'TRIAL_EXPIRED' | 'TRIAL_LIMIT_REACHED';
  message?: string;
}

export const TRIAL_IMAGE_SEARCH_LIMIT = 10;
export const MAX_IMAGE_FILE_BYTES = 10 * 1024 * 1024; // 10MB
export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);
export const PLATFORM_LABELS_AR: Record<CompetitorPlatform, string> = {
  amazon: 'أمازون مصر',
  noon: 'نون مصر',
  jumia: 'جوميا مصر',
};
export const PLATFORM_ERROR_TEXT = 'تعذر جلب نتائج من المنصة حاليًا';
export const PLATFORM_DELAYED_TEXT = 'تعذر جلب نتائجها حاليًا';
export const EMPTY_RESULTS_TEXT =
  'لم يتم العثور على منافسين مطابقين، عدّل كلمات البحث وحاول مرة أخرى';
export const IMAGE_SEARCH_REQUEST_TIMEOUT_MS = 120_000; // Minimum 120 seconds client timeout

export function isAbortOrTimeoutError(input?: unknown): boolean {
  const str = String(
    typeof input === 'string'
      ? input
      : `${(input as any)?.name || ''} ${(input as any)?.code || ''} ${(input as any)?.message || ''} ${(input as any)?.error || ''}`
  );
  return /signal has been aborted|abort(?:ed|error)?|time[d\s_-]*out|etimedout|انتهت مهلة|تم إلغاء/i.test(str);
}

const LOCAL_QUOTA_PREFIX = 'radar_img_search_count_';

export function sanitizeExternalHttpUrl(raw?: string | null): string {
  const str = String(raw || '').trim();
  if (!str) return '';
  try {
    const parsed = new URL(str);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
      ? parsed.toString()
      : '';
  } catch {
    return '';
  }
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function validateImageUploadFile(file: { type?: string; size: number; name?: string }): {
  valid: boolean;
  error?: string;
} {
  const rawType = String(file.type || '').toLowerCase();
  const ext = String(file.name || '')
    .toLowerCase()
    .split('.')
    .pop();
  const extValid = ext === 'jpg' || ext === 'jpeg' || ext === 'png' || ext === 'webp';

  if (!ALLOWED_IMAGE_MIME_TYPES.has(rawType) && !extValid) {
    return {
      valid: false,
      error: 'صيغة الصورة غير مدعومة. يرجى رفع صورة بصيغة JPG أو PNG أو WEBP فقط.',
    };
  }
  if (file.size > MAX_IMAGE_FILE_BYTES) {
    return {
      valid: false,
      error: `حجم الصورة (${formatBytes(file.size)}) يتجاوز الحد الأقصى المسموح به وهو 10MB.`,
    };
  }
  return { valid: true };
}

export async function compressImageToDataUrl(
  file: File,
  maxDimension = 1280,
  quality = 0.82
): Promise<{
  dataUrl: string;
  mimeType: string;
  originalBytes: number;
  compressedBytes: number;
}> {
  const originalBytes = file.size;

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('تعذر قراءة ملف الصورة.'));
    reader.onload = () => {
      const src = typeof reader.result === 'string' ? reader.result : '';
      if (!src) {
        reject(new Error('تعذر قراءة بيانات الصورة.'));
        return;
      }

      const img = new Image();
      img.onerror = () => reject(new Error('تعذر معالجة الصورة. تأكد من سلامة الملف.'));
      img.onload = () => {
        try {
          let { width, height } = img;
          if (width > maxDimension || height > maxDimension) {
            if (width >= height) {
              height = Math.round((height * maxDimension) / width);
              width = maxDimension;
            } else {
              width = Math.round((width * maxDimension) / height);
              height = maxDimension;
            }
          }

          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, width);
          canvas.height = Math.max(1, height);
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            reject(new Error('المتصفح لا يدعم ضغط الصورة حالياً.'));
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

          let outputMime = 'image/webp';
          let dataUrl = canvas.toDataURL(outputMime, quality);
          if (!dataUrl.startsWith('data:image/webp')) {
            outputMime = 'image/jpeg';
            dataUrl = canvas.toDataURL(outputMime, quality);
          }

          const base64Part = dataUrl.split(',')[1] || '';
          const compressedBytes = Math.floor((base64Part.length * 3) / 4);
          resolve({
            dataUrl,
            mimeType: outputMime,
            originalBytes,
            compressedBytes,
          });
        } catch (err: any) {
          reject(new Error(err?.message || 'حدث خطأ أثناء ضغط الصورة.'));
        }
      };
      img.src = src;
    };
    reader.readAsDataURL(file);
  });
}

export function getLocalImageSearchCount(userId?: string | null): number {
  if (!userId || typeof localStorage === 'undefined') return 0;
  try {
    const raw = localStorage.getItem(`${LOCAL_QUOTA_PREFIX}${userId}`);
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

export function incrementLocalImageSearchCount(userId?: string | null): void {
  if (!userId || typeof localStorage === 'undefined') return;
  try {
    const next = getLocalImageSearchCount(userId) + 1;
    localStorage.setItem(`${LOCAL_QUOTA_PREFIX}${userId}`, String(next));
  } catch {
    // ignore storage errors
  }
}

export function getImageSearchQuotaStatus(params: {
  role?: string;
  isOwner?: boolean;
  isSubscribed?: boolean;
  createdAt?: Date | string | number | any;
  usedCount: number;
}): ImageSearchQuotaStatus {
  const isUnlimited =
    Boolean(params.isOwner) ||
    params.role === 'founder' ||
    params.role === 'super_admin' ||
    Boolean(params.isSubscribed);

  if (isUnlimited) {
    return {
      allowed: true,
      isUnlimited: true,
      isSubscribed: Boolean(params.isSubscribed),
      isTrialActive: true,
      daysRemaining: 'غير محدود',
      usedCount: params.usedCount,
      limit: null,
      remainingCount: null,
    };
  }

  const trial = getUserTrialStatus({
    role: params.role,
    createdAt: params.createdAt,
  });

  if (!trial.isTrialActive) {
    return {
      allowed: false,
      isUnlimited: false,
      isSubscribed: false,
      isTrialActive: false,
      daysRemaining: 0,
      usedCount: params.usedCount,
      limit: TRIAL_IMAGE_SEARCH_LIMIT,
      remainingCount: 0,
      reason: 'TRIAL_EXPIRED',
      message:
        'انتهت فترة التجربة المجانية (3 أيام). اشترك الآن في إحدى الباقات لمتابعة استخدام البحث بالصورة عن المنافسين.',
    };
  }

  const remaining = Math.max(0, TRIAL_IMAGE_SEARCH_LIMIT - params.usedCount);
  if (remaining <= 0) {
    return {
      allowed: false,
      isUnlimited: false,
      isSubscribed: false,
      isTrialActive: true,
      daysRemaining: trial.daysRemaining,
      usedCount: params.usedCount,
      limit: TRIAL_IMAGE_SEARCH_LIMIT,
      remainingCount: 0,
      reason: 'TRIAL_LIMIT_REACHED',
      message: `لقد استهلكت الحد الأقصى للفترة التجريبية (${TRIAL_IMAGE_SEARCH_LIMIT} عمليات بحث). اشترك الآن لفتح عمليات بحث غير محدودة.`,
    };
  }

  return {
    allowed: true,
    isUnlimited: false,
    isSubscribed: false,
    isTrialActive: true,
    daysRemaining: trial.daysRemaining,
    usedCount: params.usedCount,
    limit: TRIAL_IMAGE_SEARCH_LIMIT,
    remainingCount: remaining,
  };
}

async function extractEdgeFunctionError(error: any): Promise<{
  status: number | null;
  code?: string;
  message: string;
  shouldFallbackToServerApi: boolean;
}> {
  const errName = String(error?.name || '');
  const rawMsg = String(error?.message || '').trim();
  const ctx = error?.context;
  const status = typeof ctx?.status === 'number' ? ctx.status : null;

  let bodyJson: Record<string, any> | null = null;
  let bodyText = '';

  if (ctx && typeof ctx.clone === 'function') {
    const cloned = ctx.clone();
    try {
      bodyJson = (await cloned.json()) as Record<string, any>;
    } catch {
      try {
        bodyText = (await ctx.clone().text()).trim();
      } catch {
        // ignore body read error
      }
    }
  } else if (ctx && typeof ctx.text === 'function') {
    try {
      bodyText = (await ctx.text()).trim();
      if (bodyText.startsWith('{')) {
        bodyJson = JSON.parse(bodyText);
      }
    } catch {
      // ignore body read error
    }
  }

  const serverError = String(
    bodyJson?.error || bodyJson?.message || bodyJson?.msg || ''
  ).trim();
  const serverCode = bodyJson?.code ? String(bodyJson.code) : undefined;

  // Fallback to Express backend only when the Edge Function is genuinely unavailable
  // (not deployed / 404 / network / CORS / relay error)
  const isNotFound =
    status === 404 ||
    serverCode === 'NOT_FOUND' ||
    /not[_\s-]*found|requested function was not found/i.test(`${serverError} ${bodyText} ${rawMsg}`);
  const isNetworkOrRelay =
    errName === 'FunctionsFetchError' ||
    errName === 'FunctionsRelayError' ||
    /failed to send a request to the edge function|failed to fetch|networkerror/i.test(rawMsg);

  const shouldFallbackToServerApi = isNotFound || isNetworkOrRelay;

  const message =
    serverError ||
    (bodyText && !bodyText.startsWith('<') ? bodyText.slice(0, 260) : '') ||
    rawMsg ||
    (status ? `HTTP ${status}` : 'خطأ غير معروف أثناء الاتصال بـ Edge Function');

  return {
    status,
    code: serverCode,
    message,
    shouldFallbackToServerApi,
  };
}

export interface InvokeImageCompetitorApiOptions {
  timeoutMs?: number;
  maxRetries?: number;
  onRetry?: (info: { attempt: number; stage: string; reason: string }) => void;
}

async function invokeImageCompetitorApiOnce(
  payload: {
    action: 'analyze' | 'search' | 'search_keywords' | 'search_platform';
    platform?: CompetitorPlatform;
    imageDataUrl?: string;
    recognizedProduct?: Partial<RecognizedProduct>;
    keywords?: string[];
    traderId?: string | null;
    trader_id?: string | null;
    sellerId?: string | null;
    productId?: string | null;
    persist?: boolean;
  },
  timeoutMs: number
): Promise<ImageCompetitorSearchResponse> {
  const {
    refreshToken: _ignoredRefreshToken,
    refresh_token: _ignoredSnakeRefreshToken,
    amazon_refresh_token: _ignoredAmazonRefreshToken,
    ...cleanPayload
  } = payload as typeof payload & {
    refreshToken?: unknown;
    refresh_token?: unknown;
    amazon_refresh_token?: unknown;
  };
  const effectiveTraderId = cleanPayload.traderId ?? cleanPayload.trader_id ?? null;
  const normalizedPayload = {
    ...cleanPayload,
    traderId: effectiveTraderId,
    trader_id: cleanPayload.trader_id ?? effectiveTraderId,
    sellerId: cleanPayload.sellerId ?? null,
  };
  const traderIdSelected = Boolean(
    (normalizedPayload.traderId && normalizedPayload.traderId !== 'all') ||
      normalizedPayload.sellerId
  );
  const stageLabel = normalizedPayload.platform ? `${normalizedPayload.action}:${normalizedPayload.platform}` : normalizedPayload.action;
  const startedAt = Date.now();
  let edgeFailureNote = '';

  let edgeFallbackCandidate: ImageCompetitorSearchResponse | null = null;
  console.info(`[image-competitor-search] request stage=${stageLabel} trader_id_selected=${traderIdSelected}`);

  // 1. Primary path: Supabase Edge Function `image-competitor-search` (POST JSON Base64)
  if (isSupabaseConfigured && supabaseClient) {
    let edgeTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      const cfg = typeof getSupabaseSyncConfig === 'function' ? getSupabaseSyncConfig() : { url: '', anonKey: '', accessToken: null };
      const session = await getActiveSupabaseSession(1200).catch(() => null);
      const bearerToken = session?.access_token || cfg.accessToken || cfg.anonKey || '';
      const edgeHeaders: Record<string, string> = {};
      if (cfg.anonKey) {
        edgeHeaders.apikey = cfg.anonKey;
      }
      if (bearerToken) {
        edgeHeaders.Authorization = `Bearer ${bearerToken}`;
      }

      const invokePromise = supabaseClient.functions.invoke(
        'image-competitor-search',
        {
          method: 'POST',
          body: normalizedPayload,
          headers: Object.keys(edgeHeaders).length > 0 ? edgeHeaders : undefined,
        }
      );

      // Independent timeout (>= 120s default); never tied to React render or loading state
      const timeoutPromise = new Promise<never>((_, reject) => {
        edgeTimer = setTimeout(() => {
          const timeoutErr: any = new Error(
            `انتهت مهلة الطلب (${Math.round(timeoutMs / 1000)} ثانية) في مرحلة ${stageLabel}`
          );
          timeoutErr.name = 'TimeoutError';
          timeoutErr.code = 'TIMEOUT_OR_ABORTED';
          reject(timeoutErr);
        }, timeoutMs);
      });

      const { data, error } = (await Promise.race([invokePromise, timeoutPromise])) as {
        data: any;
        error: any;
      };

      if (!error && data && typeof data === 'object') {
        const elapsed = Date.now() - startedAt;
        const edgeRes: ImageCompetitorSearchResponse = {
          ...(data as ImageCompetitorSearchResponse),
          timingMs: (data as any)?.timingMs ?? elapsed,
        };
        const edgePlatformErr =
          payload.action === 'search_platform' &&
          (edgeRes.result?.status === 'error' || edgeRes.result?.status === 'blocked');

        if (!edgePlatformErr) {
          console.info(`[image-competitor-search] stage=${stageLabel} via=edge status=ok durationMs=${elapsed}`);
          return edgeRes;
        }
        console.warn(
          `[image-competitor-search] stage=${stageLabel} via=edge returned platform=${edgeRes.result?.status} ("${
            edgeRes.result?.errorDetail || edgeRes.result?.message || ''
          }") — trying server /api/image-competitor-search`
        );
        edgeFallbackCandidate = edgeRes;
      }

      if (data && (data.code === 'TRIAL_EXPIRED' || data.code === 'TRIAL_LIMIT_REACHED')) {
        return data as ImageCompetitorSearchResponse;
      }

      if (error) {
        const details = await extractEdgeFunctionError(error);
        const elapsed = Date.now() - startedAt;
        console.warn(
          `[image-competitor-search] stage=${stageLabel} via=edge status=${details.status ?? 'err'} durationMs=${elapsed} reason="${details.message}"`
        );
        // If an older deployed Edge Function doesn't support `search_platform` (returns 400 "يرجى رفع صورة منتج صالحة"),
        // fall back transparently to our Express backend `/api/image-competitor-search`!
        const isUnsupportedActionOnOldEdge =
          payload.action === 'search_platform' &&
          (details.status === 400 || details.status === 405 || details.status === 422 || /يرجى رفع صورة|unknown action|invalid action/i.test(details.message));

        // Surface real Edge Function responses (400/401/403/422/429/500) directly unless incompatible action
        if (!details.shouldFallbackToServerApi && !isUnsupportedActionOnOldEdge) {
          return {
            success: false,
            code:
              details.code ||
              (isAbortOrTimeoutError(details.message)
                ? 'TIMEOUT_OR_ABORTED'
                : details.status
                  ? `EDGE_HTTP_${details.status}`
                  : 'EDGE_ERROR'),
            timingMs: elapsed,
            error: `خطأ من دالة البحث بالصورة (image-competitor-search${
              details.status ? ` — HTTP ${details.status}` : ''
            }): ${details.message}`,
          };
        }
        edgeFailureNote = isUnsupportedActionOnOldEdge
          ? `الدالة المنشورة على Supabase بإصدار أقدم لا يدعم البحث المنفصل (${details.message}) — تم التحويل للمسار /api/image-competitor-search`
          : `الدالة image-competitor-search غير متاحة على Supabase (${
              details.status ? `HTTP ${details.status} — ` : ''
            }${details.message})`;
      }
    } catch (err: any) {
      const elapsed = Date.now() - startedAt;
      const errMsg = String(err?.message || 'network error');
      console.warn(
        `[image-competitor-search] stage=${stageLabel} via=edge exception durationMs=${elapsed} reason="${errMsg}"`
      );
      if (isAbortOrTimeoutError(err)) {
        return {
          success: false,
          code: 'TIMEOUT_OR_ABORTED',
          timingMs: elapsed,
          error: `خطأ من دالة البحث بالصورة (image-competitor-search): ${errMsg}`,
        };
      }
      edgeFailureNote = `تعذر الاتصال بـ Supabase Edge Function (${errMsg})`;
    } finally {
      if (edgeTimer) clearTimeout(edgeTimer);
    }
  }

  // 2. Backend fallback route `/api/image-competitor-search`
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  try {
    const session = await getActiveSupabaseSession(1200);
    if (session?.access_token) {
      headers.Authorization = `Bearer ${session.access_token}`;
    }
  } catch {
    // proceed without bearer header when local preview session is active
  }

  // Local request-scoped AbortController with >= 120s timeout (never tied to React lifecycle)
  const controller = new AbortController();
  const apiTimer = setTimeout(() => {
    const reason = new Error(`انتهت مهلة الاتصال بالخادم بعد ${Math.round(timeoutMs / 1000)} ثانية (${stageLabel})`);
    reason.name = 'TimeoutError';
    console.warn(`[image-competitor-search] client-timeout stage=${stageLabel} timeoutMs=${timeoutMs}`);
    controller.abort(reason);
  }, timeoutMs);

  try {
    const resp = await fetch('/api/image-competitor-search', {
      method: 'POST',
      headers,
      body: JSON.stringify(normalizedPayload),
      signal: controller.signal,
    });

    const elapsed = Date.now() - startedAt;
    const contentType = String(resp.headers?.get?.('content-type') || '').toLowerCase();
    const isJson = contentType.includes('application/json');
    const json = (
      isJson ? await resp.json().catch(() => ({})) : await resp.json().catch(() => ({}))
    ) as ImageCompetitorSearchResponse;

    if (!resp.ok && !json.success) {
      if (edgeFallbackCandidate) {
        return edgeFallbackCandidate;
      }
      console.warn(
        `[image-competitor-search] stage=${stageLabel} via=api status=${resp.status} durationMs=${elapsed} reason="${json.error || ''}"`
      );
      if (resp.status === 405) {
        const detail = edgeFailureNote
          ? `${edgeFailureNote}. كما أن المسار البديل /api/image-competitor-search غير مفعّل للاستقبال بطريقة POST على هذا الاستضافة (HTTP 405).`
          : 'المسار /api/image-competitor-search أعاد HTTP 405 (طريقة POST غير مقبولة). يرجى نشر الدالة image-competitor-search على Supabase وتفعيل متغيرات VITE_SUPABASE_URL وVITE_SUPABASE_ANON_KEY أو تشغيل الخادم server.ts.';
        return {
          success: false,
          code: 'HTTP_405',
          timingMs: elapsed,
          error: detail,
        };
      }
      const fallbackError =
        json.error ||
        (edgeFailureNote
          ? `${edgeFailureNote} — كما فشل المسار البديل /api/image-competitor-search (HTTP ${resp.status}).`
          : `فشل الاتصال بخدمة البحث بالصورة (HTTP ${resp.status}).`);
      return {
        success: false,
        code:
          json.code ||
          (isAbortOrTimeoutError(fallbackError) ? 'TIMEOUT_OR_ABORTED' : `HTTP_${resp.status}`),
        timingMs: elapsed,
        error: fallbackError,
      };
    }

    if (
      edgeFallbackCandidate &&
      (json.result?.status === 'error' || json.result?.status === 'blocked') &&
      edgeFallbackCandidate.result?.status !== 'ok'
    ) {
      // If both Edge and Server API failed for this platform, prefer whichever gives clearer detail
      return (edgeFallbackCandidate.result?.errorDetail?.length || 0) >= (json.result?.errorDetail?.length || 0)
        ? edgeFallbackCandidate
        : { ...json, timingMs: json.timingMs ?? elapsed };
    }

    console.info(`[image-competitor-search] stage=${stageLabel} via=api status=ok durationMs=${elapsed}`);
    return {
      ...json,
      timingMs: json.timingMs ?? elapsed,
    };
  } catch (err: any) {
    if (edgeFallbackCandidate) {
      return edgeFallbackCandidate;
    }
    const elapsed = Date.now() - startedAt;
    const isTimeout = isAbortOrTimeoutError(err);
    const reasonText = String(controller.signal.reason?.message || err?.message || 'خطأ شبكة');
    console.warn(
      `[image-competitor-search] stage=${stageLabel} via=api ${isTimeout ? 'aborted/timeout' : 'network-error'} durationMs=${elapsed} reason="${reasonText}"`
    );
    return {
      success: false,
      code: isTimeout ? 'TIMEOUT_OR_ABORTED' : 'NETWORK_ERROR',
      timingMs: elapsed,
      error: edgeFailureNote
        ? `${edgeFailureNote} — وتعذر الاتصال بالمسار البديل /api/image-competitor-search (${reasonText}).`
        : `تعذر الاتصال بخدمة البحث بالصورة: ${reasonText}.`,
    };
  } finally {
    clearTimeout(apiTimer);
  }
}

export async function invokeImageCompetitorApi(
  payload: {
    action: 'analyze' | 'search' | 'search_keywords' | 'search_platform';
    platform?: CompetitorPlatform;
    imageDataUrl?: string;
    recognizedProduct?: Partial<RecognizedProduct>;
    keywords?: string[];
    traderId?: string | null;
    trader_id?: string | null;
    sellerId?: string | null;
    productId?: string | null;
    persist?: boolean;
  },
  options?: InvokeImageCompetitorApiOptions
): Promise<ImageCompetitorSearchResponse> {
  const timeoutMs = Math.max(
    IMAGE_SEARCH_REQUEST_TIMEOUT_MS,
    options?.timeoutMs ?? IMAGE_SEARCH_REQUEST_TIMEOUT_MS
  );
  const maxRetries = options?.maxRetries ?? 1;
  const stageLabel = payload.platform ? `${payload.action}:${payload.platform}` : payload.action;

  let lastResponse: ImageCompetitorSearchResponse = {
    success: false,
    error: 'تعذر الاتصال بخدمة البحث بالصورة.',
  };

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (attempt > 0) {
      const reason = String(lastResponse.error || lastResponse.code || 'aborted/timeout');
      console.info(
        `[image-competitor-search] auto-retry attempt=${attempt}/${maxRetries} stage=${stageLabel} reason="${reason}"`
      );
      options?.onRetry?.({ attempt, stage: stageLabel, reason });
    }

    lastResponse = await invokeImageCompetitorApiOnce(payload, timeoutMs);

    if (lastResponse.success) {
      return lastResponse;
    }

    const shouldRetry =
      attempt < maxRetries &&
      (lastResponse.code === 'TIMEOUT_OR_ABORTED' || isAbortOrTimeoutError(lastResponse.error));

    if (!shouldRetry) {
      return lastResponse;
    }
  }

  return lastResponse;
}

export function filterAndSortItems(
  items: ImageCompetitorItem[],
  filter: CompetitorFilterMode
): ImageCompetitorItem[] {
  const list = [...items];
  if (filter === 'best_match') {
    return list.sort((a, b) => (b.match_score || 0) - (a.match_score || 0));
  }
  return list.sort(
    (a, b) => (a.price ?? Number.POSITIVE_INFINITY) - (b.price ?? Number.POSITIVE_INFINITY)
  );
}

export async function fetchUserImageSearchCount(userId: string): Promise<number> {
  if (!userId) return 0;
  if (isSupabaseConfigured && supabaseClient) {
    try {
      const { count, error } = await supabaseClient
        .from('image_searches')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId);
      if (!error && typeof count === 'number') {
        return count;
      }
    } catch {
      // Table may not be migrated yet
    }
  }
  return getLocalImageSearchCount(userId);
}

export async function saveImageSearchToDb(params: {
  userId: string;
  traderId?: string | null;
  productId?: string | null;
  imageDataUrl: string;
  imageMimeType?: string;
  recognizedProduct: RecognizedProduct;
  keywords: string[];
  platforms: Record<CompetitorPlatform, PlatformSearchResult>;
  overallLowest: ImageCompetitorSearchResponse['overallLowest'];
}): Promise<{ savedId: string | null; error?: string }> {
  const allItems = [
    ...(params.platforms.amazon?.items || []),
    ...(params.platforms.noon?.items || []),
    ...(params.platforms.jumia?.items || []),
  ];

  if (!isSupabaseConfigured || !supabaseClient) {
    return { savedId: null, error: 'قاعدة بيانات Supabase غير مهيأة حالياً.' };
  }

  try {
    const { data: inserted, error } = await supabaseClient
      .from('image_searches')
      .insert({
        user_id: params.userId,
        trader_id: params.traderId || null,
        product_id: params.productId || null,
        image_data_url: params.imageDataUrl.slice(0, 500_000),
        image_mime_type: params.imageMimeType || 'image/webp',
        recognized_name_ar: params.recognizedProduct.productNameAr,
        recognized_name_en: params.recognizedProduct.productNameEn,
        brand: params.recognizedProduct.brand || null,
        product_type: params.recognizedProduct.type || null,
        color: params.recognizedProduct.color || null,
        size_or_capacity: params.recognizedProduct.sizeOrCapacity || null,
        material: params.recognizedProduct.material || null,
        keywords: params.keywords,
        lowest_price: params.overallLowest?.price ?? null,
        lowest_platform: params.overallLowest?.platform ?? null,
        lowest_seller: params.overallLowest?.seller_name ?? null,
        results_count: allItems.length,
        platform_summary: {
          amazon: {
            status: params.platforms.amazon.status,
            count: params.platforms.amazon.items.length,
            lowestPrice: params.platforms.amazon.lowestPrice,
          },
          noon: {
            status: params.platforms.noon.status,
            count: params.platforms.noon.items.length,
            lowestPrice: params.platforms.noon.lowestPrice,
          },
          jumia: {
            status: params.platforms.jumia.status,
            count: params.platforms.jumia.items.length,
            lowestPrice: params.platforms.jumia.lowestPrice,
          },
        },
      })
      .select('id')
      .single();

    if (error || !inserted?.id) {
      return {
        savedId: null,
        error: error?.message || 'تعذر حفظ نتيجة البحث. تأكد من تشغيل ملف SQL للجدولين الجديدين.',
      };
    }

    if (allItems.length > 0) {
      await supabaseClient.from('image_search_results').insert(
        allItems.map((item) => ({
          search_id: inserted.id,
          user_id: params.userId,
          platform: item.platform,
          external_id: item.external_id,
          title: item.title,
          seller_name: item.seller_name,
          price: item.price,
          original_price: item.original_price,
          currency: item.currency || 'EGP',
          shipping_info: item.shipping_info,
          rating: item.rating,
          reviews_count: item.reviews_count,
          match_score: item.match_score,
          product_url: item.product_url,
          image_url: item.image_url,
        }))
      );
    }

    return { savedId: inserted.id };
  } catch (err: any) {
    return { savedId: null, error: err?.message || 'تعذر حفظ البحث في قاعدة البيانات.' };
  }
}

export async function fetchMarketerImageSearches(
  userId: string
): Promise<SavedImageSearchRecord[]> {
  if (!isSupabaseConfigured || !supabaseClient || !userId) return [];
  try {
    const { data, error } = await supabaseClient
      .from('image_searches')
      .select('*')
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(20);
    if (error || !Array.isArray(data)) return [];
    return data as SavedImageSearchRecord[];
  } catch {
    return [];
  }
}

export async function fetchAllImageSearchesForFounder(): Promise<SavedImageSearchRecord[]> {
  if (!isSupabaseConfigured || !supabaseClient) return [];
  try {
    const { data, error } = await supabaseClient
      .from('image_searches')
      .select('*, image_search_results(*)')
      .order('created_at', { ascending: false })
      .limit(100);
    if (error || !Array.isArray(data)) return [];
    return data.map((row: any) => ({
      ...row,
      results: Array.isArray(row.image_search_results) ? row.image_search_results : [],
    })) as SavedImageSearchRecord[];
  } catch {
    return [];
  }
}

export async function addImageResultAsCompetitor(params: {
  item: ImageCompetitorItem;
  traderId?: string | null;
  productId?: string | null;
  productAsin?: string | null;
  competitorsCount?: number;
  lowestPrice?: number | null;
}): Promise<{ success: boolean; error?: string }> {
  const { item } = params;
  const price = typeof item.price === 'number' && item.price > 0 ? item.price : 0;
  if (price <= 0) {
    return {
      success: false,
      error: 'لا يمكن إضافة منافس بدون سعر حقيقي متاح.',
    };
  }

  const nowIso = new Date().toISOString();
  const safeUrl = sanitizeExternalHttpUrl(item.product_url);
  const record = {
    product_id: params.productId || item.external_id || `img_${Date.now()}`,
    asin: String(params.productAsin || item.external_id || '').trim().toUpperCase(),
    competitor_price: price,
    buy_box_price:
      typeof params.lowestPrice === 'number' && params.lowestPrice > 0
        ? params.lowestPrice
        : price,
    competitors_count: params.competitorsCount || 1,
    competitor_seller_id: item.external_id || null,
    competitor_name:
      item.seller_name || `${PLATFORM_LABELS_AR[item.platform]}`,
    competitor_url: safeUrl,
    owner_seller_id: params.traderId || null,
    image_url: sanitizeExternalHttpUrl(item.image_url) || undefined,
    updated_at: nowIso,
  };

  saveCompetitorPricesLocally([record]);

  try {
    await supabase.from('competitor_prices').insert([
      {
        product_id: record.product_id,
        trader_id: params.traderId || null,
        asin: record.asin,
        competitor_price: record.competitor_price,
        buy_box_price: record.buy_box_price,
        competitors_count: record.competitors_count,
        competitor_name: record.competitor_name,
        competitor_url: record.competitor_url,
        updated_at: record.updated_at,
      },
    ]);
  } catch {
    // Saved locally as fallback when optional columns differ or offline
  }

  return { success: true };
}
