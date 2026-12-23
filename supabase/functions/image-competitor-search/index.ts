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
  status: 'ok' | 'empty' | 'error' | 'not_enabled' | 'blocked';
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

function pickFirstNonEmpty(...values: Array<unknown>): string {
  for (const val of values) {
    if (val !== undefined && val !== null) {
      const str = String(val).trim();
      if (str.length > 0 && str !== 'undefined' && str !== 'null') {
        return str;
      }
    }
  }
  return '';
}

function mergeSettingsRows(rows: any[]): Record<string, any> {
  const merged: Record<string, any> = {};
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    if (typeof row.key === 'string' && row.value !== undefined && row.value !== null && String(row.value).trim() !== '') {
      merged[row.key.trim()] = row.value;
    }
    if (typeof row.name === 'string' && row.value !== undefined && row.value !== null && String(row.value).trim() !== '') {
      merged[row.name.trim()] = row.value;
    }
    for (const [k, v] of Object.entries(row)) {
      if (v !== undefined && v !== null && String(v).trim() !== '' && merged[k] === undefined) {
        merged[k] = v;
      }
    }
  }
  return merged;
}

const spTextEncoder = new TextEncoder();

function spToHex(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function spSha256Hex(message: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', spTextEncoder.encode(message));
  return spToHex(digest);
}

async function spHmacSha256(key: ArrayBuffer | Uint8Array | string, message: string): Promise<ArrayBuffer> {
  const keyBytes = typeof key === 'string' ? spTextEncoder.encode(key) : key;
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  return crypto.subtle.sign('HMAC', cryptoKey, spTextEncoder.encode(message));
}

function spEncodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase());
}

function spFormatAmzDate(date: Date = new Date()): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

async function buildSpApiCatalogHeaders(params: {
  method: 'GET' | 'POST';
  url: string;
  accessToken: string;
  region: string;
  awsAccessKeyId?: string;
  awsSecretAccessKey?: string;
  awsSessionToken?: string;
  applicationId?: string;
}): Promise<Record<string, string>> {
  const parsedUrl = new URL(params.url);
  const { amzDate, dateStamp } = spFormatAmzDate();
  const baseHeaders: Record<string, string> = {
    'x-amz-access-token': params.accessToken,
    'x-amz-date': amzDate,
    Accept: 'application/json',
    'User-Agent': params.applicationId
      ? `MerchantRadarEgypt/2.8.0 (AppId=${params.applicationId}; Language=Deno)`
      : 'MerchantRadarEgypt/2.8.0 (Language=Deno)',
  };
  if (params.awsSessionToken) {
    baseHeaders['x-amz-security-token'] = params.awsSessionToken;
  }
  if (params.awsAccessKeyId && params.awsSecretAccessKey) {
    const signHeadersMap: Record<string, string> = {
      host: parsedUrl.host,
      'x-amz-access-token': params.accessToken,
      'x-amz-date': amzDate,
    };
    if (params.awsSessionToken) {
      signHeadersMap['x-amz-security-token'] = params.awsSessionToken;
    }
    const sortedHeaderKeys = Object.keys(signHeadersMap).sort();
    const canonicalHeaders = sortedHeaderKeys
      .map((k) => `${k}:${signHeadersMap[k].trim().replace(/\s+/g, ' ')}\n`)
      .join('');
    const signedHeaders = sortedHeaderKeys.join(';');
    const canonicalUri =
      parsedUrl.pathname
        .split('/')
        .map((seg) => spEncodeRfc3986(decodeURIComponent(seg)))
        .join('/') || '/';
    const queryPairs: Array<[string, string]> = [];
    parsedUrl.searchParams.forEach((value, key) => {
      queryPairs.push([spEncodeRfc3986(key), spEncodeRfc3986(value)]);
    });
    queryPairs.sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
    const canonicalQueryString = queryPairs.map(([k, v]) => `${k}=${v}`).join('&');
    const payloadHash = await spSha256Hex('');
    const canonicalRequest = [
      params.method,
      canonicalUri,
      canonicalQueryString,
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join('\n');
    const service = 'execute-api';
    const credentialScope = `${dateStamp}/${params.region}/${service}/aws4_request`;
    const hashedCanonicalRequest = await spSha256Hex(canonicalRequest);
    const stringToSign = ['AWS4-HMAC-SHA256', amzDate, credentialScope, hashedCanonicalRequest].join('\n');
    const kDate = await spHmacSha256(`AWS4${params.awsSecretAccessKey}`, dateStamp);
    const kRegion = await spHmacSha256(kDate, params.region);
    const kService = await spHmacSha256(kRegion, service);
    const kSigning = await spHmacSha256(kService, 'aws4_request');
    const signature = spToHex(await spHmacSha256(kSigning, stringToSign));
    baseHeaders['Authorization'] =
      `AWS4-HMAC-SHA256 Credential=${params.awsAccessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  }
  return baseHeaders;
}

interface ResolvedAmazonSpApiContext {
  accessToken: string;
  marketplaceId: string;
  spHost: string;
  awsRegion: string;
  awsAccessKeyId: string;
  awsSecretAccessKey: string;
  awsSessionToken: string;
  applicationId: string;
}

const UUID_PATTERN_IMG = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function extractTraderAmazonRefreshToken(trader: Record<string, any> | null | undefined): {
  token: string;
  source: string;
} {
  if (!trader || typeof trader !== 'object') return { token: '', source: 'none' };
  const amazonRefresh = pickFirstNonEmpty(trader.amazon_refresh_token);
  if (amazonRefresh) return { token: amazonRefresh, source: 'traders.amazon_refresh_token' };
  const refresh = pickFirstNonEmpty(trader.refresh_token);
  if (refresh) return { token: refresh, source: 'traders.refresh_token' };
  const apiKeyCamel = pickFirstNonEmpty(trader.api_keys?.amazon?.refreshToken);
  if (apiKeyCamel) return { token: apiKeyCamel, source: 'traders.api_keys.amazon.refreshToken' };
  const apiKeySnake = pickFirstNonEmpty(trader.api_keys?.amazon?.refresh_token);
  if (apiKeySnake) return { token: apiKeySnake, source: 'traders.api_keys.amazon.refresh_token' };
  return { token: '', source: 'none' };
}

function pickBestTraderCandidate(rows: any[]): Record<string, any> | null {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  const withPlainToken = rows.find((t: any) => {
    const { token } = extractTraderAmazonRefreshToken(t);
    return Boolean(token) && !token.startsWith('ENC_LWA_V1:');
  });
  if (withPlainToken) return withPlainToken;

  const withAnyToken = rows.find((t: any) => Boolean(extractTraderAmazonRefreshToken(t).token));
  if (withAnyToken) return withAnyToken;

  return (
    rows.find((t: any) => String(t?.seller_name || '').trim() === 'خالد محروس') ||
    rows.find((t: any) => !String(t?.seller_name || '').includes('خالد محمد')) ||
    rows[0]
  );
}

async function resolveAndObtainAmazonAccessToken(
  supabaseAdmin: ReturnType<typeof createClient> | null,
  traderId: string | null,
  sellerId: string | null,
  userId: string | null,
  isFounder: boolean = false
): Promise<ResolvedAmazonSpApiContext> {
  // Unified with amazon-sp-api-sync: read trader Refresh Token strictly from Supabase DB (`traders` / `platform_connections`)
  let s: Record<string, any> = {};
  let dbTrader: Record<string, any> | null = null;
  let marketerSettings: Record<string, any> | null = null;
  const traderIdSelected = Boolean(traderId && traderId !== 'all');

  if (supabaseAdmin) {
    try {
      const { data: primaryRow } = await supabaseAdmin
        .from('settings')
        .select('*')
        .eq('id', 'amazon_sp_api_settings')
        .maybeSingle();
      const { data: allRows } = await supabaseAdmin.from('settings').select('*').limit(25);
      const orderedRows = [
        ...(primaryRow ? [primaryRow] : []),
        ...(Array.isArray(allRows) ? allRows : []),
      ];
      s = mergeSettingsRows(orderedRows);
    } catch {
      // non-fatal
    }

    let blockedByOwnership = false;
    const canAccessTraderRow = (row: Record<string, any> | null | undefined): boolean => {
      if (!row || typeof row !== 'object') return false;
      if (!userId || isFounder) return true;
      const rowOwner = String(row.user_id || '').trim();
      const rowFounder = String(row.founder_uid || '').trim();
      const allowed = !rowOwner || rowOwner === userId || rowFounder === userId;
      if (!allowed) blockedByOwnership = true;
      return allowed;
    };

    const lookupCandidates = Array.from(
      new Set([traderId, sellerId].map((v) => String(v || '').trim()).filter((v) => Boolean(v) && v !== 'all'))
    );

    try {
      for (const candidate of lookupCandidates) {
        if (UUID_PATTERN_IMG.test(candidate)) {
          const { data: byId } = await supabaseAdmin
            .from('traders')
            .select('*')
            .eq('id', candidate)
            .maybeSingle();
          if (byId && canAccessTraderRow(byId)) {
            dbTrader = byId;
            if (extractTraderAmazonRefreshToken(byId).token) {
              break;
            }
            const linkedSellerId = String(byId.seller_id || '').trim();
            if (linkedSellerId) {
              const { data: sameSellerRows } = await supabaseAdmin
                .from('traders')
                .select('*')
                .eq('seller_id', linkedSellerId)
                .limit(10);
              const allowedSameSeller = (Array.isArray(sameSellerRows) ? sameSellerRows : []).filter(canAccessTraderRow);
              const betterRow = pickBestTraderCandidate(allowedSameSeller);
              if (betterRow && extractTraderAmazonRefreshToken(betterRow).token) {
                dbTrader = betterRow;
                break;
              }
            }
          }
        }

        const { data: bySellerIdRows } = await supabaseAdmin
          .from('traders')
          .select('*')
          .eq('seller_id', candidate)
          .limit(10);
        const allowedRows = (Array.isArray(bySellerIdRows) ? bySellerIdRows : []).filter(canAccessTraderRow);
        const matched = pickBestTraderCandidate(allowedRows);
        if (matched) {
          dbTrader = matched;
          if (extractTraderAmazonRefreshToken(matched).token) {
            break;
          }
        }
      }

      // Only fall back to user's / connected traders when no explicit trader_id was selected
      if (!traderIdSelected && !dbTrader && userId) {
        const { data: userTraders } = await supabaseAdmin
          .from('traders')
          .select('*')
          .eq('user_id', userId)
          .limit(15);
        if (Array.isArray(userTraders) && userTraders.length > 0) {
          dbTrader = pickBestTraderCandidate(userTraders);
        }
      }
      if (!traderIdSelected && !dbTrader && !userId) {
        const { data: anyTraders } = await supabaseAdmin
          .from('traders')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(15);
        if (Array.isArray(anyTraders) && anyTraders.length > 0) {
          dbTrader = pickBestTraderCandidate(anyTraders);
        }
      }
    } catch {
      // non-fatal
    }

    const resolvedUid = userId || String(dbTrader?.user_id || '').trim();
    if (resolvedUid) {
      try {
        const { data: mRow } = await supabaseAdmin
          .from('marketer_sp_api_settings')
          .select('*')
          .eq('user_id', resolvedUid)
          .maybeSingle();
        if (mRow) marketerSettings = mRow;
      } catch {
        // non-fatal
      }
    }
  }

  const effectiveKeyMode = marketerSettings?.key_mode === 'custom' ? 'custom' : 'shared';
  const mSecretRaw = pickFirstNonEmpty(marketerSettings?.client_secret, marketerSettings?.client_secret_encrypted);
  const usableMarketerSecret = mSecretRaw.startsWith('ENC_LWA_V1:') ? '' : mSecretRaw;

  const clientId =
    effectiveKeyMode === 'custom'
      ? pickFirstNonEmpty(
          marketerSettings?.client_id,
          Deno.env.get('SP_API_CLIENT_ID'),
          Deno.env.get('AMAZON_CLIENT_ID'),
          Deno.env.get('AMAZON_LWA_CLIENT_ID'),
          Deno.env.get('CLIENT_ID'),
          Deno.env.get('LWA_CLIENT_ID'),
          s.sp_api_client_id,
          s.SP_API_CLIENT_ID,
          s.client_id,
          s.clientId,
          s.amazon_client_id,
          s.AMAZON_CLIENT_ID
        )
      : pickFirstNonEmpty(
          Deno.env.get('SP_API_CLIENT_ID'),
          Deno.env.get('AMAZON_CLIENT_ID'),
          Deno.env.get('AMAZON_LWA_CLIENT_ID'),
          Deno.env.get('CLIENT_ID'),
          Deno.env.get('LWA_CLIENT_ID'),
          s.sp_api_client_id,
          s.SP_API_CLIENT_ID,
          s.client_id,
          s.clientId,
          s.CLIENT_ID,
          s.amazon_client_id,
          s.AMAZON_CLIENT_ID,
          s.lwa_client_id,
          s.LWA_CLIENT_ID
        );

  const clientSecret =
    effectiveKeyMode === 'custom'
      ? pickFirstNonEmpty(
          usableMarketerSecret,
          Deno.env.get('SP_API_CLIENT_SECRET'),
          Deno.env.get('AMAZON_CLIENT_SECRET'),
          Deno.env.get('AMAZON_LWA_CLIENT_SECRET'),
          Deno.env.get('CLIENT_SECRET'),
          Deno.env.get('LWA_CLIENT_SECRET'),
          s.sp_api_client_secret,
          s.SP_API_CLIENT_SECRET,
          s.client_secret,
          s.clientSecret,
          s.amazon_client_secret,
          s.AMAZON_CLIENT_SECRET
        )
      : pickFirstNonEmpty(
          Deno.env.get('SP_API_CLIENT_SECRET'),
          Deno.env.get('AMAZON_CLIENT_SECRET'),
          Deno.env.get('AMAZON_LWA_CLIENT_SECRET'),
          Deno.env.get('CLIENT_SECRET'),
          Deno.env.get('LWA_CLIENT_SECRET'),
          s.sp_api_client_secret,
          s.SP_API_CLIENT_SECRET,
          s.client_secret,
          s.clientSecret,
          s.CLIENT_SECRET,
          s.amazon_client_secret,
          s.AMAZON_CLIENT_SECRET,
          s.lwa_client_secret,
          s.LWA_CLIENT_SECRET
        );

  const extractedTraderTok = extractTraderAmazonRefreshToken(dbTrader);
  let refreshToken = extractedTraderTok.token;
  let refreshTokenSource = extractedTraderTok.source;

  // If trader exists in DB without token on traders row, check platform_connections / settings and link securely onto traders row
  if (!refreshToken && supabaseAdmin && dbTrader?.id) {
    try {
      const { data: connRows } = await supabaseAdmin
        .from('platform_connections')
        .select('*')
        .eq('trader_id', dbTrader.id)
        .limit(10);
      if (Array.isArray(connRows)) {
        for (const conn of connRows) {
          const plat = String(conn?.platform || '').toLowerCase();
          if (plat && !plat.includes('amazon')) continue;
          const candidate = pickFirstNonEmpty(
            conn?.amazon_refresh_token,
            conn?.refresh_token,
            conn?.credentials?.refresh_token,
            conn?.credentials?.refreshToken,
            typeof conn?.api_token === 'string' && conn.api_token.trim().startsWith('Atzr|') ? conn.api_token : ''
          );
          if (candidate) {
            refreshToken = candidate;
            refreshTokenSource = 'platform_connections->traders.refresh_token';
            await supabaseAdmin
              .from('traders')
              .update({ refresh_token: candidate })
              .eq('id', dbTrader.id);
            break;
          }
        }
      }
    } catch {
      // platform_connections optional
    }

    if (!refreshToken) {
      const settingsTok = pickFirstNonEmpty(s.amazon_refresh_token, s.refresh_token, s.refreshToken);
      const settingsSeller = pickFirstNonEmpty(s.seller_id, s.sellerId);
      if (
        settingsTok &&
        (!settingsSeller || !dbTrader?.seller_id || settingsSeller === String(dbTrader.seller_id).trim())
      ) {
        refreshToken = settingsTok;
        refreshTokenSource = 'settings->traders.refresh_token';
        try {
          await supabaseAdmin
            .from('traders')
            .update({ refresh_token: settingsTok })
            .eq('id', dbTrader.id);
        } catch {
          // non-fatal
        }
      }
    }
  }

  // Fallback to settings table ONLY when no specific trader_id was selected
  if (!refreshToken && !traderIdSelected) {
    const settingsTok = pickFirstNonEmpty(s.amazon_refresh_token, s.refresh_token, s.refreshToken);
    if (settingsTok) {
      refreshToken = settingsTok;
      refreshTokenSource = 'settings';
    }
  }

  const applicationId = pickFirstNonEmpty(
    marketerSettings?.application_id,
    s.application_id,
    s.applicationId,
    s.AMAZON_APP_ID,
    Deno.env.get('AMAZON_APP_ID'),
    Deno.env.get('AMAZON_APPLICATION_ID'),
    Deno.env.get('SP_API_APP_ID')
  );

  const marketplaceId =
    pickFirstNonEmpty(
      dbTrader?.marketplace_id,
      marketerSettings?.marketplace_id,
      s.marketplace_id,
      s.AMAZON_MARKETPLACE_ID,
      Deno.env.get('AMAZON_MARKETPLACE_ID'),
      Deno.env.get('SP_API_MARKETPLACE_ID')
    ) || AMAZON_EG_MARKETPLACE_ID;

  const regionRaw = pickFirstNonEmpty(s.region, s.aws_region, Deno.env.get('AMAZON_REGION'), Deno.env.get('AWS_REGION'), 'eu-west-1').toLowerCase();
  const awsRegion =
    regionRaw === 'us-east-1' || regionRaw === 'na'
      ? 'us-east-1'
      : regionRaw === 'us-west-2' || regionRaw === 'fe'
        ? 'us-west-2'
        : 'eu-west-1';
  const spHost =
    awsRegion === 'us-east-1'
      ? 'https://sellingpartnerapi-na.amazon.com'
      : awsRegion === 'us-west-2'
        ? 'https://sellingpartnerapi-fe.amazon.com'
        : AMAZON_SP_API_HOST;

  const awsAccessKeyId = pickFirstNonEmpty(
    s.aws_access_key_id,
    s.sp_api_aws_access_key_id,
    Deno.env.get('SP_API_AWS_ACCESS_KEY_ID'),
    Deno.env.get('AWS_ACCESS_KEY_ID'),
    Deno.env.get('AMAZON_AWS_ACCESS_KEY_ID')
  );
  const awsSecretAccessKey = pickFirstNonEmpty(
    s.aws_secret_access_key,
    s.sp_api_aws_secret_key,
    Deno.env.get('SP_API_AWS_SECRET_ACCESS_KEY'),
    Deno.env.get('SP_API_AWS_SECRET_KEY'),
    Deno.env.get('AWS_SECRET_ACCESS_KEY'),
    Deno.env.get('AMAZON_AWS_SECRET_ACCESS_KEY')
  );
  const awsSessionToken = pickFirstNonEmpty(
    s.aws_session_token,
    Deno.env.get('AWS_SESSION_TOKEN'),
    Deno.env.get('SP_API_AWS_SESSION_TOKEN')
  );

  console.log(
    `[image-competitor-search] amazon creds trader_id_selected=${traderIdSelected} traderFound=${Boolean(
      dbTrader?.id
    )} blockedByOwnership=${blockedByOwnership} ClientId=${Boolean(clientId)} Secret=${Boolean(
      clientSecret
    )} RefreshToken=${Boolean(
      refreshToken
    )} tokenSource=${refreshTokenSource} keyMode=${effectiveKeyMode} marketplace=${marketplaceId}`
  );

  if (!clientId || !clientSecret || !refreshToken) {
    console.warn(
      `[image-competitor-search] amazon access_token=failed reason=missing_credentials trader_id_selected=${traderIdSelected} ClientId=${Boolean(
        clientId
      )} Secret=${Boolean(clientSecret)} RefreshToken=${Boolean(refreshToken)}`
    );
    throw new Error(
      `فشل الحصول على Access Token — بيانات ربط Amazon SP-API غير مكتملة (trader_id_selected:${traderIdSelected}, ClientId:${Boolean(
        clientId
      )}, Secret:${Boolean(clientSecret)}, RefreshToken:${Boolean(refreshToken)}).`
    );
  }

  const res = await fetchWithTimeout(
    'https://api.amazon.com/auth/o2/token',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        Accept: 'application/json',
      },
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

  const lwaRaw = await res.text().catch(() => '');
  let json: any = null;
  try {
    json = lwaRaw ? JSON.parse(lwaRaw) : null;
  } catch {
    json = null;
  }

  if (!res.ok || !json?.access_token) {
    const errCode = String(json?.error || `http_${res.status}`);
    const errDesc = String(json?.error_description || json?.message || lwaRaw.slice(0, 180)).trim();
    console.warn(
      `[image-competitor-search] amazon access_token=failed status=${res.status} code=${errCode}`
    );
    throw new Error(`فشل الحصول على Access Token من Amazon LWA (HTTP ${res.status} - ${errCode}): ${errDesc}`);
  }

  console.log(`[image-competitor-search] amazon access_token=obtained status=${res.status} marketplace=${marketplaceId}`);
  return {
    accessToken: String(json.access_token),
    marketplaceId,
    spHost,
    awsRegion,
    awsAccessKeyId,
    awsSecretAccessKey,
    awsSessionToken,
    applicationId,
  };
}

async function searchAmazonEgypt(
  queries: string[],
  product: Partial<RecognizedProduct>,
  keywords: string[],
  supabaseAdmin: ReturnType<typeof createClient> | null,
  traderId: string | null,
  sellerId: string | null,
  userId: string | null,
  isFounder: boolean = false
): Promise<PlatformResult> {
  try {
    const spCtx = await resolveAndObtainAmazonAccessToken(supabaseAdmin, traderId, sellerId, userId, isFounder);
    const accessToken = spCtx.accessToken;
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
      const url = new URL(`${spCtx.spHost}/catalog/2022-04-01/items`);
      url.searchParams.set('marketplaceIds', spCtx.marketplaceId);
      url.searchParams.set('keywords', query);
      url.searchParams.set('includedData', 'summaries,images,attributes,salesRanks');
      url.searchParams.set('pageSize', '15');

      const catHeaders = await buildSpApiCatalogHeaders({
        method: 'GET',
        url: url.toString(),
        accessToken,
        region: spCtx.awsRegion,
        awsAccessKeyId: spCtx.awsAccessKeyId,
        awsSecretAccessKey: spCtx.awsSecretAccessKey,
        awsSessionToken: spCtx.awsSessionToken,
        applicationId: spCtx.applicationId,
      });

      const res = await fetchWithTimeout(
        url.toString(),
        { method: 'GET', headers: catHeaders },
        AMAZON_CATALOG_TIMEOUT_MS,
        'بحث Amazon SP-API Catalog'
      );

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        lastError = `تم الحصول على Access Token، لكن Catalog API أعاد HTTP ${res.status} (${spCtx.marketplaceId}): ${errText.slice(0, 200)}`;
        console.warn(
          `[image-competitor-search] amazon catalog_api query="${query}" marketplace=${spCtx.marketplaceId} httpStatus=${res.status}`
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
        `[image-competitor-search] amazon catalog_api query="${query}" marketplace=${spCtx.marketplaceId} httpStatus=${res.status} count=${batch.length}`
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
        const pricingUrl = new URL(`${spCtx.spHost}/products/pricing/v0/price`);
        pricingUrl.searchParams.set('MarketplaceId', spCtx.marketplaceId);
        pricingUrl.searchParams.set('ItemType', 'Asin');
        pricingUrl.searchParams.set('Asins', asins.join(','));

        const pHeaders = await buildSpApiCatalogHeaders({
          method: 'GET',
          url: pricingUrl.toString(),
          accessToken,
          region: spCtx.awsRegion,
          awsAccessKeyId: spCtx.awsAccessKeyId,
          awsSecretAccessKey: spCtx.awsSecretAccessKey,
          awsSessionToken: spCtx.awsSessionToken,
          applicationId: spCtx.applicationId,
        });

        const pRes = await fetchWithTimeout(
          pricingUrl.toString(),
          { method: 'GET', headers: pHeaders },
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

  const buildNoonEndpoints = (q: string) => {
    const isLatin = /^[\x00-\x7F]+$/.test(q);
    return [
      {
        url: `https://www.noon.com/_svc/catalog/api/v3/u/search?q=${encodeURIComponent(q)}&limit=15&page=1`,
        locale: isLatin ? 'en-eg' : 'ar-eg',
      },
      {
        url: `https://www.noon.com/_svc/catalog/api/v3/u/${isLatin ? 'egypt-en' : 'egypt-ar'}/search/?q=${encodeURIComponent(q)}`,
        locale: isLatin ? 'en-eg' : 'ar-eg',
      },
    ];
  };

  try {
    for (const query of activeQueries) {
      queriesTried.push(query);
      const endpoints = buildNoonEndpoints(query);
      let querySucceeded = false;

      for (const ep of endpoints) {
        try {
          const res = await fetchWithTimeout(
            ep.url,
            {
              method: 'GET',
              headers: {
                'User-Agent':
                  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
                Accept: 'application/json',
                'x-locale': ep.locale,
                'x-country': 'eg',
                Referer: `https://www.noon.com/${ep.locale === 'en-eg' ? 'egypt-en' : 'egypt-ar'}/`,
              },
            },
            NOON_TIMEOUT_MS,
            'بحث Noon Egypt'
          );

          const ct = String(res.headers.get('content-type') || '');
          const rawBody = await res.text().catch(() => '');

          if (!res.ok) {
            const excerpt = rawBody.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 260);
            lastError = `Noon HTTP ${res.status}: ${excerpt || res.statusText || 'خطأ غير محدد'}`;
            console.warn(
              `[image-competitor-search] noon full_error query="${query}" url="${ep.url}" httpStatus=${res.status} contentType="${ct}" body="${excerpt}"`
            );
            continue;
          }

          let data: any = null;
          try {
            data = rawBody ? JSON.parse(rawBody) : null;
          } catch {
            const isChallenge = /Challenge Validation|sec-cpt-if|<html/i.test(rawBody);
            lastError = isChallenge
              ? 'Noon WAF Challenge — بحث Noon العام غير متاح عبر API رسمي من هذه البيئة'
              : `استجابة غير صالحة من Noon (${ct || 'unknown'}): ${rawBody.slice(0, 180)}`;
            console.warn(
              `[image-competitor-search] noon non_json query="${query}" url="${ep.url}" contentType="${ct}" body="${rawBody.slice(0, 300)}"`
            );
            continue;
          }

          if (typeof data?.message === 'string' && /unexpected internal error/i.test(data.message)) {
            lastError = `Noon error: ${data.message}`;
            console.warn(
              `[image-competitor-search] noon internal_error query="${query}" url="${ep.url}" payload="${rawBody.slice(0, 400)}"`
            );
            continue;
          }

          querySucceeded = true;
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
          break;
        } catch (qErr: any) {
          lastError = qErr?.message || String(qErr);
          console.warn(`[image-competitor-search] noon query="${query}" exception="${lastError}"`);
        }
      }

      if (querySucceeded && items.length >= 8) break;
    }

    if (items.length === 0 && lastError) {
      return {
        platform: 'noon',
        status: 'error',
        message: 'بحث Noon العام غير متاح عبر API رسمي حاليًا',
        errorDetail: `${lastError} (بحث نون العام لا يوفر واجهة Search API رسمية ومستقرة لجميع الخوادم)`,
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
      message: 'بحث Noon العام غير متاح عبر API رسمي حاليًا',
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
            'User-Agent': 'MerchantRadarEgypt/2.8.0 (Compatible Catalog Search)',
            Accept: 'text/html',
          },
        },
        JUMIA_TIMEOUT_MS,
        'بحث Jumia Egypt'
      );

      if (res.status === 403) {
        console.warn(`[image-competitor-search] jumia blocked query="${query}" status=403`);
        return {
          platform: 'jumia',
          status: 'blocked',
          message: 'جوميا تمنع جلب النتائج حاليًا',
          errorDetail: 'Jumia HTTP 403 — جوميا تمنع جلب نتائج البحث من السيرفر حاليًا',
          queriesTried,
          items: [],
          lowestPrice: null,
          lowestSeller: null,
        };
      }

      if (!res.ok) {
        lastError = `Jumia HTTP ${res.status}`;
        console.warn(`[image-competitor-search] jumia query="${query}" status=${res.status}`);
        continue;
      }

      const html = await res.text();
      if (/cf-browser-verification|Just a moment\.\.\.|\/cdn-cgi\/challenge-platform|Attention Required/i.test(html)) {
        console.warn(`[image-competitor-search] jumia challenge_page query="${query}"`);
        return {
          platform: 'jumia',
          status: 'blocked',
          message: 'جوميا تمنع جلب النتائج حاليًا',
          errorDetail: 'Jumia HTTP 403/Challenge — جوميا تمنع جلب نتائج البحث من السيرفر حاليًا',
          queriesTried,
          items: [],
          lowestPrice: null,
          lowestSeller: null,
        };
      }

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

    const normalizeOptionalId = (val: unknown): string | null => {
      if (val === null || val === undefined) return null;
      const str = String(val).trim();
      if (!str || str === 'all' || str.toLowerCase() === 'null' || str.toLowerCase() === 'undefined') {
        return null;
      }
      return str;
    };
    const action = String(body?.action || 'search').trim();
    const imageDataUrl = String(body?.imageDataUrl || '').trim();
    const traderId = normalizeOptionalId(body?.traderId ?? body?.trader_id ?? body?.merchantId);
    const sellerId = normalizeOptionalId(body?.sellerId ?? body?.seller_id);
    const trader_id_selected = Boolean(traderId || sellerId);
    const productId = normalizeOptionalId(body?.productId ?? body?.product_id);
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

    const isFounderCaller = Boolean(authUser?.email && authUser.email === FOUNDER_EMAIL);
    console.log(
      `[image-competitor-search] request action=${action} platform=${requestedPlatform || 'all'} trader_id_selected=${trader_id_selected} has_user=${Boolean(
        authUser?.id
      )}`
    );

    if (isSinglePlatform) {
      const runner =
        requestedPlatform === 'amazon'
          ? () => searchAmazonEgypt(queries, recognizedProduct, activeKeywords, supabaseAdmin, traderId, sellerId, authUser?.id || null, isFounderCaller)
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
        searchAmazonEgypt(queries, recognizedProduct, activeKeywords, supabaseAdmin, traderId, sellerId, authUser?.id || null, isFounderCaller)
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
