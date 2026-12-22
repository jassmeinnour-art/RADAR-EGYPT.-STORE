// Supabase Edge Function: image-competitor-search
// Vision AI product recognition + live competitor search across Amazon Egypt (SP-API Catalog Search),
// Noon Egypt, and Jumia Egypt. Zero mock/demo products or prices.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const FOUNDER_EMAIL = 'jassmeinnour@gmail.com';
const AMAZON_EG_MARKETPLACE_ID = (Deno.env.get('AMAZON_MARKETPLACE_ID') || 'ARBP9OOSHTCHU').trim();
const AMAZON_SP_API_HOST = 'https://sellingpartnerapi-eu.amazon.com';
const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10MB raw limit
const TRIAL_DAYS = 3;
const TRIAL_SEARCH_LIMIT = 10;
const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const PLATFORM_ERROR_MESSAGE = 'تعذر جلب نتائج من المنصة حاليًا';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers':
    'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-api-version, x-requested-with, accept',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
};

type PlatformKey = 'amazon' | 'noon' | 'jumia';

interface RecognizedProduct {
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

interface CompetitorItem {
  platform: PlatformKey;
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
}

interface PlatformResult {
  platform: PlatformKey;
  status: 'ok' | 'empty' | 'error' | 'not_enabled';
  message?: string;
  errorDetail?: string;
  queriesTried?: string[];
  items: CompetitorItem[];
  lowestPrice: number | null;
  lowestSeller: string | null;
}

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

const GEMINI_TIMEOUT_MS = 90_000;
const AMAZON_LWA_TIMEOUT_MS = 20_000;
const AMAZON_CATALOG_TIMEOUT_MS = 25_000;
const AMAZON_PRICING_TIMEOUT_MS = 15_000;
const NOON_TIMEOUT_MS = 20_000;
const JUMIA_TIMEOUT_MS = 20_000;

function formatStageError(err: unknown, stage: string, timeoutMs?: number): string {
  const name = String((err as any)?.name || '');
  const raw = String((err as any)?.message || err || '').trim();
  const isAbort =
    name === 'AbortError' ||
    name === 'TimeoutError' ||
    /signal has been aborted|aborted|timed?\s*out/i.test(raw);
  if (isAbort) {
    const secs = timeoutMs ? Math.round(timeoutMs / 1000) : null;
    return secs
      ? `انتهت مهلة ${stage} (${secs} ثانية): ${raw || 'aborted'}`
      : `تم إلغاء ${stage}: ${raw || 'aborted'}`;
  }
  return raw || `خطأ في ${stage}`;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 20_000,
  stageLabel = 'الطلب'
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    const reason = new Error(`انتهت مهلة ${stageLabel} بعد ${Math.round(timeoutMs / 1000)} ثانية`);
    reason.name = 'TimeoutError';
    console.warn(`[image-competitor-search] timeout stage="${stageLabel}" timeoutMs=${timeoutMs}`);
    controller.abort(reason);
  }, timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err: any) {
    const msg = formatStageError(err, stageLabel, timeoutMs);
    const wrapped: any = new Error(msg);
    wrapped.name = err?.name || 'FetchError';
    if (/signal has been aborted|aborted|timed?\s*out|انتهت مهلة/i.test(msg)) {
      wrapped.code = 'TIMEOUT_OR_ABORTED';
    }
    throw wrapped;
  } finally {
    clearTimeout(timer);
  }
}

function safeHttpUrl(raw: unknown): string {
  const str = String(raw || '').trim();
  if (!str) return '';
  try {
    const u = new URL(str);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : '';
  } catch {
    return '';
  }
}

function parsePriceNumber(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? Math.round(raw * 100) / 100 : null;
  }
  const normalized = String(raw || '')
    .replace(/[,٬\s]/g, '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)));
  const match = normalized.match(/(\d+(?:\.\d{1,2})?)/);
  if (!match) return null;
  const val = parseFloat(match[1]);
  return Number.isFinite(val) && val > 0 ? Math.round(val * 100) / 100 : null;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function computeMatchScore(
  product: Partial<RecognizedProduct>,
  keywords: string[],
  candidateTitle: string,
  candidateBrand?: string | null
): number {
  const haystack = `${candidateTitle || ''} ${candidateBrand || ''}`.toLowerCase();
  if (!haystack.trim()) return 0;

  const tokenize = (s: string) =>
    s
      .toLowerCase()
      .split(/[\s\-_,/|()[\]{}:;.،]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2);

  const uniqueTokens = new Set<string>();
  const addTokens = (val?: string | null) => {
    if (!val) return;
    for (const tok of tokenize(val)) uniqueTokens.add(tok);
  };

  addTokens(product.productNameAr);
  addTokens(product.productNameEn);
  addTokens(product.type);
  addTokens(product.category);
  addTokens(product.color);
  addTokens(product.sizeOrCapacity);
  addTokens(product.material);
  for (const kw of keywords) addTokens(kw);

  const tokens = Array.from(uniqueTokens);
  if (tokens.length === 0) return 0;

  let tokenHits = 0;
  for (const tok of tokens) {
    if (haystack.includes(tok)) tokenHits++;
  }

  let score = Math.round((tokenHits / Math.max(1, Math.min(tokens.length, 10))) * 70);

  const brand = String(product.brand || '').trim().toLowerCase();
  if (brand && brand.length >= 2 && haystack.includes(brand)) {
    score += 18;
  }

  const size = String(product.sizeOrCapacity || '').trim().toLowerCase();
  if (size && haystack.includes(size)) {
    score += 12;
  }

  return Math.max(0, Math.min(100, score));
}

function buildSearchQueries(product: Partial<RecognizedProduct>, manualKeywords?: string[]): string[] {
  const candidates: string[] = [];
  const pushClean = (val?: unknown) => {
    const cleaned = String(val || '').replace(/\s+/g, ' ').trim().slice(0, 65);
    if (cleaned.length >= 2) candidates.push(cleaned);
  };

  if (manualKeywords && manualKeywords.length > 0) {
    for (const kw of manualKeywords) pushClean(kw);
  }
  const brand = String(product.brand || '').trim();
  const arName = String(product.productNameAr || '').trim();
  const enName = String(product.productNameEn || '').trim();
  const pType = String(product.type || '').trim();
  const color = String(product.color || '').trim();

  if (brand && enName) pushClean(`${brand} ${enName}`);
  pushClean(arName);
  pushClean(enName);
  if (Array.isArray(product.keywords)) {
    for (const kw of product.keywords) pushClean(kw);
  }
  if (pType && color) pushClean(`${pType} ${color}`);
  pushClean(pType);

  const seen = new Set<string>();
  const unique: string[] = [];
  for (const q of candidates) {
    const k = q.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      unique.push(q);
    }
  }
  const arWords = arName.split(/\s+/).filter((w) => w.length >= 2);
  if (arWords.length >= 3) {
    const shortAr = arWords.slice(0, 2).join(' ');
    if (!seen.has(shortAr.toLowerCase())) unique.push(shortAr);
  }
  const enWords = enName.split(/\s+/).filter((w) => w.length >= 2);
  if (enWords.length >= 3) {
    const shortEn = enWords.slice(-2).join(' ');
    if (!seen.has(shortEn.toLowerCase())) unique.push(shortEn);
  }
  return unique.slice(0, 5);
}

function parseDataUrl(dataUrl: string): { mimeType: string; base64: string; approxBytes: number } | null {
  const match = /^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) return null;
  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  const base64 = match[2];
  const approxBytes = Math.floor((base64.length * 3) / 4);
  return { mimeType, base64, approxBytes };
}

function redactSecrets(text: string, secret?: string): string {
  let out = String(text || '');
  if (secret && secret.length >= 6) {
    out = out.split(secret).join('[REDACTED]');
  }
  out = out.replace(/AIza[0-9A-Za-z\-_]{16,}/g, '[REDACTED]');
  return out;
}

async function analyzeImageWithGemini(base64: string, mimeType: string): Promise<RecognizedProduct> {
  const apiKey = (Deno.env.get("GEMINI_API_KEY") || "").trim();
  if (!apiKey) {
    const err: any = new Error('مفتاح GEMINI_API_KEY غير مضبوط في متغيرات بيئة Supabase Edge Functions Secrets.');
    err.code = 'MISSING_GEMINI_API_KEY';
    throw err;
  }

  const prompt = [
    'حلل صورة هذا المنتج بدقة لاستخدامها في البحث عن المنافسين في أمازون مصر ونون مصر وجوميا مصر.',
    'استخرج فقط ما يظهر فعليًا في الصورة ولا تخترع أي مواصفات غير ظاهرة.',
    'أعد كائن JSON فقط بالحقول التالية:',
    '- productNameAr: اسم المنتج بالعربي',
    '- productNameEn: اسم المنتج بالإنجليزي',
    '- brand: البراند إن ظهر بوضوح وإلا نص فارغ',
    '- category: الفئة',
    '- type: نوع المنتج',
    '- color: اللون',
    '- sizeOrCapacity: المقاس أو السعة إن ظهرت وإلا نص فارغ',
    '- material: الخامة إن ظهرت وإلا نص فارغ',
    '- keywords: مصفوفة من 5 إلى 10 كلمات بحث دقيقة (مزيج عربي وإنجليزي مناسب للبحث في المتاجر المصرية)',
  ].join('\n');

  const response = await fetchWithTimeout(
    'https://generativelanguage.googleapis.com/v1beta/interactions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
        'User-Agent': 'aistudio-build',
      },
      body: JSON.stringify({
        model: 'gemini-helium',
        store: false,
        input: [
          {
            type: 'user_input',
            content: [
              { type: 'text', text: prompt },
              {
                type: 'image',
                data: base64,
                mime_type: mimeType,
              },
            ],
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              productNameAr: { type: 'string' },
              productNameEn: { type: 'string' },
              brand: { type: 'string' },
              category: { type: 'string' },
              type: { type: 'string' },
              color: { type: 'string' },
              sizeOrCapacity: { type: 'string' },
              material: { type: 'string' },
              keywords: {
                type: 'array',
                items: { type: 'string' },
              },
            },
            required: ['productNameAr', 'productNameEn', 'keywords'],
          },
        },
      }),
    },
    GEMINI_TIMEOUT_MS,
    'تحليل الصورة بـ Gemini'
  );

  if (!response.ok) {
    const rawErrText = await response.text().catch(() => '');
    let geminiReason = '';
    let geminiStatus = '';
    try {
      const parsedErr = JSON.parse(rawErrText);
      geminiReason = String(parsedErr?.error?.message || parsedErr?.message || '').trim();
      geminiStatus = String(parsedErr?.error?.status || parsedErr?.error?.code || '').trim();
    } catch {
      geminiReason = rawErrText.trim();
    }
    const safeReason = redactSecrets(geminiReason || `HTTP ${response.status}`, apiKey).slice(0, 400);
    const err: any = new Error(
      `خطأ من Gemini API (HTTP ${response.status}${geminiStatus ? ` — ${geminiStatus}` : ''}): ${safeReason}`
    );
    err.code = 'GEMINI_API_ERROR';
    throw err;
  }

  const data = await response.json();
  let rawText = '';
  if (typeof data?.output_text === 'string') {
    rawText = data.output_text;
  } else if (Array.isArray(data?.outputs)) {
    rawText = data.outputs
      .filter((o: any) => o?.type === 'text' && typeof o?.text === 'string')
      .map((o: any) => o.text)
      .join('\n');
  } else if (Array.isArray(data?.steps)) {
    for (const step of data.steps) {
      if (step?.type === 'model_output' && Array.isArray(step.content)) {
        const textPart = step.content.find((c: any) => c?.type === 'text' && c?.text);
        if (textPart?.text) {
          rawText = textPart.text;
          break;
        }
      }
    }
  }

  if (!rawText) {
    throw new Error('لم يُرجع نموذج Vision AI أي بيانات وصفية للصورة.');
  }

  const cleanJson = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
  const parsed = JSON.parse(cleanJson);
  const rawKeywords: string[] = Array.isArray(parsed.keywords)
    ? parsed.keywords.map((k: unknown) => String(k || '').trim()).filter(Boolean)
    : [];

  return {
    productNameAr: String(parsed.productNameAr || '').trim(),
    productNameEn: String(parsed.productNameEn || '').trim(),
    brand: String(parsed.brand || '').trim(),
    category: String(parsed.category || '').trim(),
    type: String(parsed.type || '').trim(),
    color: String(parsed.color || '').trim(),
    sizeOrCapacity: String(parsed.sizeOrCapacity || '').trim(),
    material: String(parsed.material || '').trim(),
    keywords: Array.from(new Set(rawKeywords)).slice(0, 10),
  };
}

async function getAmazonAccessTokenForUser(
  supabaseAdmin: ReturnType<typeof createClient> | null,
  traderId: string | null,
  userId: string | null
): Promise<string> {
  const clientId = Deno.env.get('AMAZON_LWA_CLIENT_ID') || Deno.env.get('SP_API_CLIENT_ID') || '';
  const clientSecret = Deno.env.get('AMAZON_LWA_CLIENT_SECRET') || Deno.env.get('SP_API_CLIENT_SECRET') || '';
  let refreshToken = Deno.env.get('AMAZON_REFRESH_TOKEN') || Deno.env.get('SP_API_REFRESH_TOKEN') || '';

  if (supabaseAdmin && (traderId || userId)) {
    let query = supabaseAdmin.from('traders').select('refresh_token, seller_id, user_id').not('refresh_token', 'is', null);
    if (traderId) {
      query = query.or(`id.eq.${traderId},seller_id.eq.${traderId}`);
    } else if (userId) {
      query = query.eq('user_id', userId);
    }
    const { data: rows } = await query.limit(1);
    const traderToken = String(rows?.[0]?.refresh_token || '').trim();
    if (traderToken) refreshToken = traderToken;
  }

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('بيانات ربط Amazon SP-API (LWA Client ID/Secret أو Refresh Token) غير مكتملة.');
  }

  const res = await fetchWithTimeout(
    'https://api.amazon.com/auth/o2/token',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
      body: new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
      }).toString(),
    },
    AMAZON_LWA_TIMEOUT_MS,
    'مصادقة Amazon LWA'
  );

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`فشل LWA token (${res.status}): ${errText.slice(0, 200)}`);
  }

  const json = await res.json();
  if (!json?.access_token) {
    throw new Error('استجابة LWA لم تتضمن access_token.');
  }
  return String(json.access_token);
}

async function searchAmazonEgypt(
  queries: string[],
  product: Partial<RecognizedProduct>,
  keywords: string[],
  supabaseAdmin: ReturnType<typeof createClient> | null,
  traderId: string | null,
  userId: string | null
): Promise<PlatformResult> {
  try {
    const accessToken = await getAmazonAccessTokenForUser(supabaseAdmin, traderId, userId);
    const activeQueries = queries.filter((q) => q && q.trim().length >= 2).slice(0, 4);
    if (activeQueries.length === 0) {
      return { platform: 'amazon', status: 'empty', queriesTried: [], items: [], lowestPrice: null, lowestSeller: null };
    }

    const queriesTried: string[] = [];
    const seenAsin = new Set<string>();
    const rawItems: any[] = [];
    let lastError = '';

    for (const query of activeQueries) {
      queriesTried.push(query);
      const url = new URL(`${AMAZON_SP_API_HOST}/catalog/2022-04-01/items`);
      url.searchParams.set('marketplaceIds', AMAZON_EG_MARKETPLACE_ID);
      url.searchParams.set('keywords', query);
      url.searchParams.set('includedData', 'summaries,images,attributes,salesRanks');
      url.searchParams.set('pageSize', '15');

      const res = await fetchWithTimeout(
        url.toString(),
        {
          method: 'GET',
          headers: {
            'x-amz-access-token': accessToken,
            Accept: 'application/json',
          },
        },
        AMAZON_CATALOG_TIMEOUT_MS,
        'بحث Amazon SP-API Catalog'
      );

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        lastError = `SP-API HTTP ${res.status}: ${errText.slice(0, 200)}`;
        console.warn(
          `[image-competitor-search] amazon query="${query}" marketplace=${AMAZON_EG_MARKETPLACE_ID} status=${res.status}`
        );
        if (res.status === 401 || res.status === 403) {
          return {
            platform: 'amazon',
            status: 'error',
            message: PLATFORM_ERROR_MESSAGE,
            errorDetail: lastError,
            queriesTried,
            items: [],
            lowestPrice: null,
            lowestSeller: null,
          };
        }
        continue;
      }

      const data = await res.json();
      const batch: any[] = Array.isArray(data?.items) ? data.items : [];
      console.log(
        `[image-competitor-search] amazon query="${query}" marketplace=${AMAZON_EG_MARKETPLACE_ID} status=200 count=${batch.length}`
      );
      for (const it of batch) {
        const asin = String(it?.asin || '').trim();
        if (!asin || seenAsin.has(asin)) continue;
        seenAsin.add(asin);
        rawItems.push(it);
      }
      if (rawItems.length >= 8) break;
    }

    if (rawItems.length === 0 && lastError) {
      return {
        platform: 'amazon',
        status: 'error',
        message: PLATFORM_ERROR_MESSAGE,
        errorDetail: lastError,
        queriesTried,
        items: [],
        lowestPrice: null,
        lowestSeller: null,
      };
    }

    const items: CompetitorItem[] = [];

    // Fetch real competitive offers for up to 10 ASINs using SP-API Product Pricing
    const asins = rawItems.map((it) => String(it?.asin || '').trim()).filter(Boolean).slice(0, 10);
    const priceByAsin = new Map<string, { price: number; shipping: string | null; seller: string | null }>();

    if (asins.length > 0) {
      try {
        const pricingUrl = new URL(`${AMAZON_SP_API_HOST}/products/pricing/v0/price`);
        pricingUrl.searchParams.set('MarketplaceId', AMAZON_EG_MARKETPLACE_ID);
        pricingUrl.searchParams.set('ItemType', 'Asin');
        pricingUrl.searchParams.set('Asins', asins.join(','));

        const pRes = await fetchWithTimeout(
          pricingUrl.toString(),
          {
            method: 'GET',
            headers: {
              'x-amz-access-token': accessToken,
              Accept: 'application/json',
            },
          },
          AMAZON_PRICING_TIMEOUT_MS,
          'أسعار Amazon SP-API Pricing'
        );
        if (pRes.ok) {
          const pData = await pRes.json();
          const payloads: any[] = Array.isArray(pData?.payload) ? pData.payload : [];
          for (const pl of payloads) {
            const asin = String(pl?.ASIN || '').trim();
            const offers: any[] = Array.isArray(pl?.Product?.Offers) ? pl.Product.Offers : [];
            const firstOffer = offers[0];
            const amt = parsePriceNumber(
              firstOffer?.BuyingPrice?.LandedPrice?.Amount ??
                firstOffer?.BuyingPrice?.ListingPrice?.Amount
            );
            if (asin && amt !== null) {
              const shipAmt = parsePriceNumber(firstOffer?.BuyingPrice?.Shipping?.Amount);
              priceByAsin.set(asin, {
                price: amt,
                shipping: shipAmt === null ? null : shipAmt === 0 ? 'شحن مجاني' : `${shipAmt} ج.م شحن`,
                seller: firstOffer?.FulfillmentChannel === 'AMAZON' ? 'Amazon Egypt (FBA)' : 'بائع على أمازون',
              });
            }
          }
        }
      } catch {
        // Pricing endpoint optional; still keep real catalog items without fake prices
      }
    }

    for (const raw of rawItems) {
      const asin = String(raw?.asin || '').trim();
      if (!asin) continue;
      const summary = Array.isArray(raw?.summaries) ? raw.summaries[0] : null;
      const title = String(summary?.itemName || raw?.attributes?.item_name?.[0]?.value || '').trim();
      if (!title) continue;

      const brand = String(summary?.brand || raw?.attributes?.brand?.[0]?.value || '').trim();
      const imageUrl = safeHttpUrl(raw?.images?.[0]?.images?.[0]?.link);
      const listPriceAmt = parsePriceNumber(raw?.attributes?.list_price?.[0]?.value);
      const pricing = priceByAsin.get(asin);
      const price = pricing?.price ?? listPriceAmt;

      items.push({
        platform: 'amazon',
        external_id: asin,
        title,
        seller_name: pricing?.seller || brand || 'Amazon Egypt',
        price,
        original_price: pricing?.price && listPriceAmt && listPriceAmt > pricing.price ? listPriceAmt : null,
        currency: 'EGP',
        shipping_info: pricing?.shipping || null,
        rating: null,
        reviews_count: null,
        match_score: computeMatchScore(product, keywords, title, brand),
        product_url: `https://www.amazon.eg/dp/${encodeURIComponent(asin)}`,
        image_url: imageUrl || null,
      });
    }

    items.sort((a, b) => (a.price ?? Number.POSITIVE_INFINITY) - (b.price ?? Number.POSITIVE_INFINITY));
    const priced = items.filter((i) => typeof i.price === 'number' && i.price > 0);
    return {
      platform: 'amazon',
      status: items.length > 0 ? 'ok' : 'empty',
      queriesTried,
      items,
      lowestPrice: priced.length > 0 ? priced[0].price : null,
      lowestSeller: priced.length > 0 ? priced[0].seller_name : null,
    };
  } catch (err: any) {
    return {
      platform: 'amazon',
      status: 'error',
      message: PLATFORM_ERROR_MESSAGE,
      errorDetail: err?.message || String(err),
      queriesTried: queries.filter((q) => q && q.trim().length >= 2).slice(0, 4),
      items: [],
      lowestPrice: null,
      lowestSeller: null,
    };
  }
}

async function searchNoonEgypt(
  queries: string[],
  product: Partial<RecognizedProduct>,
  keywords: string[]
): Promise<PlatformResult> {
  const activeQueries = queries.filter((q) => q && q.trim().length >= 2).slice(0, 4);
  if (activeQueries.length === 0) {
    return { platform: 'noon', status: 'empty', queriesTried: [], items: [], lowestPrice: null, lowestSeller: null };
  }

  const queriesTried: string[] = [];
  const seenIds = new Set<string>();
  const items: CompetitorItem[] = [];
  let lastError = '';

  try {
    for (const query of activeQueries) {
      queriesTried.push(query);
      const url = `https://www.noon.com/_svc/catalog/api/v3/u/search?q=${encodeURIComponent(query)}&limit=15&page=1`;
      try {
        const res = await fetchWithTimeout(
          url,
          {
            method: 'GET',
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
              Accept: 'application/json',
              'x-locale': 'ar-eg',
              'x-country': 'eg',
              Referer: 'https://www.noon.com/egypt-ar/',
            },
          },
          NOON_TIMEOUT_MS,
          'بحث Noon Egypt'
        );

        if (!res.ok) {
          lastError = `Noon HTTP ${res.status}`;
          console.warn(`[image-competitor-search] noon query="${query}" status=${res.status}`);
          continue;
        }

        const data = await res.json();
        const hits: any[] = Array.isArray(data?.hits) ? data.hits : [];
        console.log(`[image-competitor-search] noon query="${query}" status=200 hits=${hits.length} nbHits=${data?.nbHits ?? 0}`);

        for (const hit of hits.slice(0, 15)) {
          const title = String(hit?.name || '').trim();
          const sku = String(hit?.sku || '').trim();
          const slug = String(hit?.url || '').trim();
          const id = sku || slug;
          if (!title || !id || seenIds.has(id)) continue;
          seenIds.add(id);

          const salePrice = parsePriceNumber(hit?.sale_price);
          const origPrice = parsePriceNumber(hit?.price);
          const currentPrice = salePrice ?? origPrice;
          const imageKey = String(hit?.image_key || '').trim();
          const imageUrl = imageKey
            ? `https://f.nooncdn.com/p/${imageKey}.jpg`
            : safeHttpUrl(hit?.image_url);
          const productUrl = slug
            ? `https://www.noon.com/egypt-ar/${slug.replace(/^\/+/, '')}/${sku}/p/`
            : `https://www.noon.com/egypt-ar/search/?q=${encodeURIComponent(sku)}`;

          items.push({
            platform: 'noon',
            external_id: id,
            title,
            seller_name: String(hit?.seller_name || hit?.brand || 'نون مصر').trim(),
            price: currentPrice,
            original_price: salePrice && origPrice && origPrice > salePrice ? origPrice : null,
            currency: 'EGP',
            shipping_info: hit?.is_express ? 'شحن إكسبرس (نون)' : null,
            rating: typeof hit?.product_rating?.value === 'number' ? hit.product_rating.value : null,
            reviews_count: typeof hit?.product_rating?.count === 'number' ? hit.product_rating.count : null,
            match_score: computeMatchScore(product, keywords, title, hit?.brand),
            product_url: safeHttpUrl(productUrl),
            image_url: safeHttpUrl(imageUrl) || null,
          });
          if (items.length >= 15) break;
        }
        if (items.length >= 8) break;
      } catch (qErr: any) {
        lastError = qErr?.message || String(qErr);
        console.warn(`[image-competitor-search] noon query="${query}" error="${lastError}"`);
      }
    }

    if (items.length === 0 && lastError) {
      return {
        platform: 'noon',
        status: 'error',
        message: PLATFORM_ERROR_MESSAGE,
        errorDetail: lastError,
        queriesTried,
        items: [],
        lowestPrice: null,
        lowestSeller: null,
      };
    }

    items.sort((a, b) => (a.price ?? Number.POSITIVE_INFINITY) - (b.price ?? Number.POSITIVE_INFINITY));
    const priced = items.filter((i) => typeof i.price === 'number' && i.price > 0);
    return {
      platform: 'noon',
      status: items.length > 0 ? 'ok' : 'empty',
      queriesTried,
      items,
      lowestPrice: priced.length > 0 ? priced[0].price : null,
      lowestSeller: priced.length > 0 ? priced[0].seller_name : null,
    };
  } catch (err: any) {
    return {
      platform: 'noon',
      status: 'error',
      message: PLATFORM_ERROR_MESSAGE,
      errorDetail: err?.message || String(err),
      queriesTried,
      items: [],
      lowestPrice: null,
      lowestSeller: null,
    };
  }
}

async function searchJumiaEgypt(
  queries: string[],
  product: Partial<RecognizedProduct>,
  keywords: string[]
): Promise<PlatformResult> {
  const activeQueries = queries.filter((q) => q && q.trim().length >= 2).slice(0, 3);
  if (activeQueries.length === 0) {
    return { platform: 'jumia', status: 'empty', queriesTried: [], items: [], lowestPrice: null, lowestSeller: null };
  }

  const queriesTried: string[] = [];
  const seenIds = new Set<string>();
  const items: CompetitorItem[] = [];
  let lastError = '';

  try {
    for (const query of activeQueries) {
      queriesTried.push(query);
      const url = `https://www.jumia.com.eg/catalog/?q=${encodeURIComponent(query)}`;
      const res = await fetchWithTimeout(
        url,
        {
          method: 'GET',
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            Accept: 'text/html',
          },
        },
        JUMIA_TIMEOUT_MS,
        'بحث Jumia Egypt'
      );

      if (!res.ok) {
        lastError =
          res.status === 403
            ? 'Jumia HTTP 403 (حماية ضد الطلبات الآلية تمنع الجلب من السيرفر حاليًا)'
            : `Jumia HTTP ${res.status}`;
        console.warn(`[image-competitor-search] jumia query="${query}" status=${res.status}`);
        if (res.status === 403) {
          return {
            platform: 'jumia',
            status: 'error',
            message: PLATFORM_ERROR_MESSAGE,
            errorDetail: lastError,
            queriesTried,
            items: [],
            lowestPrice: null,
            lowestSeller: null,
          };
        }
        continue;
      }

      const html = await res.text();
      const articleRegex = /<article[^>]*class="[^"]*prd[^"]*"[^>]*>([\s\S]*?)<\/article>/gi;
      let match: RegExpExecArray | null;
      let foundThisQuery = 0;

      while ((match = articleRegex.exec(html)) !== null && items.length < 15) {
        const block = match[1];
        const hrefMatch = /<a[^>]*class="[^"]*core[^"]*"[^>]*href="([^"]+)"/i.exec(block);
        const nameMatch = /<h3[^>]*class="[^"]*name[^"]*"[^>]*>([\s\S]*?)<\/h3>/i.exec(block);
        const priceMatch = /<div[^>]*class="[^"]*prc[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(block);
        const oldPriceMatch = /<div[^>]*class="[^"]*old[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(block);
        const imgMatch = /<img[^>]*data-src="([^"]+)"/i.exec(block) || /<img[^>]*src="([^"]+)"/i.exec(block);
        const skuMatch = /data-id="([^"]+)"/i.exec(block);
        const ratingMatch = /<div[^>]*class="[^"]*stars[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(block);
        const revMatch = /\((\d+)\)\s*<\/div>/i.exec(block);
        const expressMatch = /bdg\s+_xpr|Jumia Express|جوميـا إكسبرس/i.test(block);
        const brandMatch = /data-brand="([^"]+)"/i.exec(block);

        const title = nameMatch ? decodeHtmlEntities(nameMatch[1].replace(/<[^>]+>/g, '')) : '';
        const rawHref = hrefMatch ? hrefMatch[1].trim() : '';
        if (!title || !rawHref) continue;

        const fullUrl = rawHref.startsWith('http') ? rawHref : `https://www.jumia.com.eg${rawHref.startsWith('/') ? '' : '/'}${rawHref}`;
        const extId = skuMatch ? skuMatch[1] : fullUrl.slice(-30);
        if (seenIds.has(extId)) continue;
        seenIds.add(extId);

        const price = priceMatch ? parsePriceNumber(priceMatch[1].replace(/<[^>]+>/g, '')) : null;
        const originalPrice = oldPriceMatch ? parsePriceNumber(oldPriceMatch[1].replace(/<[^>]+>/g, '')) : null;
        const ratingText = ratingMatch ? decodeHtmlEntities(ratingMatch[1].replace(/<[^>]+>/g, '')) : '';
        const ratingVal = ratingText ? parseFloat(ratingText) : NaN;
        const reviewsCount = revMatch ? parseInt(revMatch[1], 10) : NaN;
        const brand = brandMatch ? decodeHtmlEntities(brandMatch[1]) : '';

        items.push({
          platform: 'jumia',
          external_id: extId,
          title,
          seller_name: brand || 'جوميا مصر',
          price,
          original_price: originalPrice && price && originalPrice > price ? originalPrice : null,
          currency: 'EGP',
          shipping_info: expressMatch ? 'جوميا إكسبرس' : null,
          rating: Number.isFinite(ratingVal) && ratingVal > 0 && ratingVal <= 5 ? ratingVal : null,
          reviews_count: Number.isFinite(reviewsCount) && reviewsCount >= 0 ? reviewsCount : null,
          match_score: computeMatchScore(product, keywords, title, brand),
          product_url: safeHttpUrl(fullUrl),
          image_url: safeHttpUrl(imgMatch ? imgMatch[1] : '') || null,
        });
        foundThisQuery++;
      }
      console.log(`[image-competitor-search] jumia query="${query}" status=200 count=${foundThisQuery}`);
      if (items.length >= 8) break;
    }

    if (items.length === 0 && lastError) {
      return {
        platform: 'jumia',
        status: 'error',
        message: PLATFORM_ERROR_MESSAGE,
        errorDetail: lastError,
        queriesTried,
        items: [],
        lowestPrice: null,
        lowestSeller: null,
      };
    }

    items.sort((a, b) => (a.price ?? Number.POSITIVE_INFINITY) - (b.price ?? Number.POSITIVE_INFINITY));
    const priced = items.filter((i) => typeof i.price === 'number' && i.price > 0);
    return {
      platform: 'jumia',
      status: items.length > 0 ? 'ok' : 'empty',
      queriesTried,
      items,
      lowestPrice: priced.length > 0 ? priced[0].price : null,
      lowestSeller: priced.length > 0 ? priced[0].seller_name : null,
    };
  } catch (err: any) {
    return {
      platform: 'jumia',
      status: 'error',
      message: PLATFORM_ERROR_MESSAGE,
      errorDetail: err?.message || String(err),
      queriesTried,
      items: [],
      lowestPrice: null,
      lowestSeller: null,
    };
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse(
      {
        success: false,
        code: 'METHOD_NOT_ALLOWED',
        error: `طريقة الطلب غير مدعومة (${req.method}). استخدم POST أو OPTIONS فقط.`,
      },
      405
    );
  }

  try {
    const contentType = String(req.headers.get('content-type') || '').toLowerCase();
    let body: Record<string, any> = {};
    let uploadedFormMime = '';

    if (contentType.includes('multipart/form-data')) {
      const formData = await req.formData();
      body = {
        action: String(formData.get('action') || 'search').trim(),
        traderId: formData.get('traderId') ? String(formData.get('traderId')).trim() : null,
        productId: formData.get('productId') ? String(formData.get('productId')).trim() : null,
        persist: formData.get('persist') === 'false' ? false : true,
      };
      const rawKeywords = formData.get('keywords');
      if (typeof rawKeywords === 'string' && rawKeywords.trim()) {
        try {
          const parsedKw = JSON.parse(rawKeywords);
          if (Array.isArray(parsedKw)) body.keywords = parsedKw;
        } catch {
          body.keywords = rawKeywords.split(',').map((k) => k.trim()).filter(Boolean);
        }
      }
      const rawRecognized = formData.get('recognizedProduct');
      if (typeof rawRecognized === 'string' && rawRecognized.trim()) {
        try {
          body.recognizedProduct = JSON.parse(rawRecognized);
        } catch {
          // ignore malformed optional JSON
        }
      }
      const rawImageDataUrl = formData.get('imageDataUrl');
      const fileField = formData.get('image') || formData.get('file');
      if (typeof rawImageDataUrl === 'string' && rawImageDataUrl.trim()) {
        body.imageDataUrl = rawImageDataUrl.trim();
      } else if (fileField instanceof File) {
        if (fileField.size > MAX_IMAGE_BYTES) {
          return jsonResponse(
            { success: false, error: 'حجم الصورة يتجاوز الحد المسموح (10MB).' },
            400
          );
        }
        const rawMime = String(fileField.type || 'image/jpeg').toLowerCase();
        uploadedFormMime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
        if (!ALLOWED_MIME_TYPES.has(uploadedFormMime)) {
          return jsonResponse(
            { success: false, error: 'صيغة الصورة غير مدعومة. الصيغ المسموحة: JPG, PNG, WEBP.' },
            400
          );
        }
        const buf = new Uint8Array(await fileField.arrayBuffer());
        body.imageDataUrl = `data:${uploadedFormMime};base64,${bytesToBase64(buf)}`;
      }
    } else {
      body = await req.json().catch(() => ({}));
    }

    const action = String(body?.action || 'search').trim();
    const imageDataUrl = String(body?.imageDataUrl || '').trim();
    const traderId = body?.traderId ? String(body.traderId).trim() : null;
    const productId = body?.productId ? String(body.productId).trim() : null;
    const incomingKeywords: string[] = Array.isArray(body?.keywords)
      ? body.keywords.map((k: unknown) => String(k || '').trim()).filter(Boolean).slice(0, 12)
      : [];
    const incomingRecognized: Partial<RecognizedProduct> =
      body?.recognizedProduct && typeof body.recognizedProduct === 'object'
        ? body.recognizedProduct
        : {};

    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') || '';
    const supabaseAdmin =
      supabaseUrl && serviceRoleKey ? createClient(supabaseUrl, serviceRoleKey) : null;

    // Resolve authenticated user from Bearer JWT when provided
    let authUser: { id: string; email: string; created_at?: string; user_metadata?: any } | null = null;
    const authHeader = req.headers.get('Authorization') || '';
    if (authHeader.startsWith('Bearer ') && supabaseUrl && (anonKey || serviceRoleKey)) {
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();
      const userClient = createClient(supabaseUrl, anonKey || serviceRoleKey, {
        global: { headers: { Authorization: `Bearer ${token}` } },
      });
      const { data } = await userClient.auth.getUser(token);
      if (data?.user?.id) {
        authUser = {
          id: data.user.id,
          email: String(data.user.email || '').trim().toLowerCase(),
          created_at: data.user.created_at,
          user_metadata: data.user.user_metadata,
        };
      }
    }

    // Trial / Subscription enforcement on server when user is resolved and not founder
    if (authUser && authUser.email !== FOUNDER_EMAIL && supabaseAdmin) {
      const isSubscribed = Boolean(
        authUser.user_metadata?.subscription_active ||
          authUser.user_metadata?.plan_status === 'active'
      );
      const createdAtMs = authUser.created_at ? new Date(authUser.created_at).getTime() : Date.now();
      const trialExpiresMs = createdAtMs + TRIAL_DAYS * 24 * 60 * 60 * 1000;
      const isTrialActive = Date.now() <= trialExpiresMs;

      if (!isSubscribed) {
        if (!isTrialActive) {
          return jsonResponse(
            {
              success: false,
              code: 'TRIAL_EXPIRED',
              error: 'انتهت فترة التجربة المجانية (3 أيام). يرجى الاشتراك لتفعيل خاصية البحث بالصورة عن المنافسين.',
            },
            403
          );
        }

        const { count } = await supabaseAdmin
          .from('image_searches')
          .select('id', { count: 'exact', head: true })
          .eq('user_id', authUser.id);

        if (typeof count === 'number' && count >= TRIAL_SEARCH_LIMIT) {
          return jsonResponse(
            {
              success: false,
              code: 'TRIAL_LIMIT_REACHED',
              error: `وصلت إلى الحد الأقصى للتجربة المجانية (${TRIAL_SEARCH_LIMIT} عمليات بحث). يرجى الاشتراك للاستمرار.`,
            },
            403
          );
        }
      }
    }

    let recognizedProduct: RecognizedProduct = {
      productNameAr: String(incomingRecognized.productNameAr || '').trim(),
      productNameEn: String(incomingRecognized.productNameEn || '').trim(),
      brand: String(incomingRecognized.brand || '').trim(),
      category: String(incomingRecognized.category || '').trim(),
      type: String(incomingRecognized.type || '').trim(),
      color: String(incomingRecognized.color || '').trim(),
      sizeOrCapacity: String(incomingRecognized.sizeOrCapacity || '').trim(),
      material: String(incomingRecognized.material || '').trim(),
      keywords: incomingKeywords.length > 0
        ? incomingKeywords
        : Array.isArray(incomingRecognized.keywords)
          ? incomingRecognized.keywords.map(String).filter(Boolean)
          : [],
    };
    let parsedMimeType = 'image/jpeg';

    const requestedPlatform = String(body?.platform || '').trim().toLowerCase() as PlatformKey;
    const isSinglePlatform =
      (action === 'search_platform' || action === 'search_keywords') &&
      (requestedPlatform === 'amazon' || requestedPlatform === 'noon' || requestedPlatform === 'jumia');

    // Analyze image when action is 'analyze' or 'search' (and image is provided without skip)
    let analyzeMs: number | undefined;
    if (action !== 'search_keywords' && action !== 'search_platform') {
      if (!imageDataUrl) {
        return jsonResponse({ success: false, error: 'يرجى رفع صورة منتج صالحة.' }, 400);
      }
      const parsed = parseDataUrl(imageDataUrl);
      if (!parsed || !ALLOWED_MIME_TYPES.has(parsed.mimeType)) {
        return jsonResponse({ success: false, error: 'صيغة الصورة غير مدعومة. الصيغ المسموحة: JPG, PNG, WEBP.' }, 400);
      }
      if (parsed.approxBytes > MAX_IMAGE_BYTES) {
        return jsonResponse({ success: false, error: 'حجم الصورة يتجاوز الحد المسموح (10MB).' }, 400);
      }
      parsedMimeType = parsed.mimeType;

      const analyzeStart = Date.now();
      recognizedProduct = await analyzeImageWithGemini(parsed.base64, parsed.mimeType);
      analyzeMs = Date.now() - analyzeStart;
      console.log(`[image-competitor-search] stage=analyze status=ok durationMs=${analyzeMs} keywords=${recognizedProduct.keywords.length}`);

      if (incomingKeywords.length > 0) {
        recognizedProduct.keywords = incomingKeywords;
      }

      if (action === 'analyze') {
        return jsonResponse({
          success: true,
          step: 'recognized',
          recognizedProduct,
          keywords: recognizedProduct.keywords,
          timingMs: analyzeMs,
          timings: { analyzeMs },
        });
      }
    }

    const activeKeywords =
      incomingKeywords.length > 0 ? incomingKeywords : recognizedProduct.keywords;
    const queries = buildSearchQueries(recognizedProduct, activeKeywords);

    if (queries.length === 0) {
      return jsonResponse({
        success: false,
        error: 'لم يتم العثور على كلمات بحث صالحة. عدّل كلمات البحث وحاول مرة أخرى.',
      }, 400);
    }

    const runTimedPlatform = async (
      key: PlatformKey,
      fn: () => Promise<PlatformResult>
    ): Promise<{ result: PlatformResult; durationMs: number }> => {
      const start = Date.now();
      try {
        const res = await fn();
        const durationMs = Date.now() - start;
        console.log(
          `[image-competitor-search] stage=${key} status=${res.status} count=${res.items.length} durationMs=${durationMs}${
            res.errorDetail ? ` error="${res.errorDetail}"` : ''
          }`
        );
        return { result: res, durationMs };
      } catch (err: any) {
        const durationMs = Date.now() - start;
        const detail = formatStageError(err, key);
        console.warn(`[image-competitor-search] stage=${key} status=error durationMs=${durationMs} error="${detail}"`);
        return {
          durationMs,
          result: {
            platform: key,
            status: 'error',
            message: PLATFORM_ERROR_MESSAGE,
            errorDetail: detail,
            items: [],
            lowestPrice: null,
            lowestSeller: null,
          },
        };
      }
    };

    if (isSinglePlatform) {
      const runner =
        requestedPlatform === 'amazon'
          ? () => searchAmazonEgypt(queries, recognizedProduct, activeKeywords, supabaseAdmin, traderId, authUser?.id || null)
          : requestedPlatform === 'noon'
            ? () => searchNoonEgypt(queries, recognizedProduct, activeKeywords)
            : () => searchJumiaEgypt(queries, recognizedProduct, activeKeywords);
      const { result, durationMs } = await runTimedPlatform(requestedPlatform, runner);
      return jsonResponse({
        success: true,
        platform: requestedPlatform,
        result,
        queriesUsed: queries,
        timingMs: durationMs,
        timings: { [`${requestedPlatform}Ms`]: durationMs },
        timestamp: new Date().toISOString(),
      });
    }

    const [amazonTimed, noonTimed, jumiaTimed] = await Promise.all([
      runTimedPlatform('amazon', () =>
        searchAmazonEgypt(queries, recognizedProduct, activeKeywords, supabaseAdmin, traderId, authUser?.id || null)
      ),
      runTimedPlatform('noon', () => searchNoonEgypt(queries, recognizedProduct, activeKeywords)),
      runTimedPlatform('jumia', () => searchJumiaEgypt(queries, recognizedProduct, activeKeywords)),
    ]);

    const amazonRes = amazonTimed.result;
    const noonRes = noonTimed.result;
    const jumiaRes = jumiaTimed.result;
    const stageTimings = {
      ...(typeof analyzeMs === 'number' ? { analyzeMs } : {}),
      amazonMs: amazonTimed.durationMs,
      noonMs: noonTimed.durationMs,
      jumiaMs: jumiaTimed.durationMs,
    };

    const platforms: Record<PlatformKey, PlatformResult> = {
      amazon: amazonRes,
      noon: noonRes,
      jumia: jumiaRes,
    };

    const allItems = [...amazonRes.items, ...noonRes.items, ...jumiaRes.items];
    const pricedItems = allItems
      .filter((it) => typeof it.price === 'number' && it.price > 0)
      .sort((a, b) => (a.price as number) - (b.price as number));

    const overallLowest =
      pricedItems.length > 0
        ? {
            price: pricedItems[0].price,
            platform: pricedItems[0].platform,
            seller_name: pricedItems[0].seller_name,
            title: pricedItems[0].title,
            product_url: pricedItems[0].product_url,
          }
        : null;

    let savedSearchId: string | null = null;
    if (supabaseAdmin && authUser && imageDataUrl && body?.persist !== false) {
      const { data: insertedSearch, error: insertErr } = await supabaseAdmin
        .from('image_searches')
        .insert({
          user_id: authUser.id,
          trader_id: traderId,
          product_id: productId,
          image_data_url: imageDataUrl.slice(0, 500_000),
          image_mime_type: parsedMimeType,
          recognized_name_ar: recognizedProduct.productNameAr,
          recognized_name_en: recognizedProduct.productNameEn,
          brand: recognizedProduct.brand || null,
          product_type: recognizedProduct.type || null,
          color: recognizedProduct.color || null,
          size_or_capacity: recognizedProduct.sizeOrCapacity || null,
          material: recognizedProduct.material || null,
          keywords: activeKeywords,
          lowest_price: overallLowest?.price ?? null,
          lowest_platform: overallLowest?.platform ?? null,
          lowest_seller: overallLowest?.seller_name ?? null,
          results_count: allItems.length,
          platform_summary: {
            amazon: { status: amazonRes.status, count: amazonRes.items.length, lowestPrice: amazonRes.lowestPrice },
            noon: { status: noonRes.status, count: noonRes.items.length, lowestPrice: noonRes.lowestPrice },
            jumia: { status: jumiaRes.status, count: jumiaRes.items.length, lowestPrice: jumiaRes.lowestPrice },
          },
        })
        .select('id')
        .single();

      if (!insertErr && insertedSearch?.id) {
        savedSearchId = insertedSearch.id;
        if (allItems.length > 0) {
          await supabaseAdmin.from('image_search_results').insert(
            allItems.map((item) => ({
              search_id: savedSearchId,
              user_id: authUser!.id,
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
      }
    }

    return jsonResponse({
      success: true,
      searchId: savedSearchId,
      recognizedProduct,
      keywords: activeKeywords,
      queriesUsed: queries,
      platforms,
      overallLowest,
      totalResults: allItems.length,
      timings: stageTimings,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    const rawMsg = err?.message || 'حدث خطأ أثناء تحليل الصورة والبحث عن المنافسين.';
    return jsonResponse(
      {
        success: false,
        ...(err?.code ? { code: String(err.code) } : {}),
        error: redactSecrets(rawMsg, (Deno.env.get("GEMINI_API_KEY") || "").trim()),
      },
      500
    );
  }
});
