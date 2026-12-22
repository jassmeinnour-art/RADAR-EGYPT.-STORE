/**
 * WhatsApp Integration Service
 * خدمة ربط API واتساب لإرسال تنبيهات فورية عند انخفاض أسعار المنافسين عن السعر المستهدف
 */

import { ProductData, MerchantOffer, CustomerOrder } from '../types';

export interface WhatsAppRecipient {
  id: string;
  label: string; // e.g. "مدير المتجر", "مسؤول التسعير"
  phone: string; // e.g. "201012345678"
  isActive: boolean;
  role: 'admin' | 'pricing_manager' | 'inventory_specialist';
  createdAt: string;
}

export interface WhatsAppServiceConfig {
  isEnabled: boolean;
  provider: 'wa_link' | 'cloud_api' | 'ultramsg';
  cloudApiToken?: string;
  cloudApiPhoneId?: string;
  ultramsgInstanceId?: string;
  ultramsgToken?: string;
  recipients: WhatsAppRecipient[];
  autoAlertOnTargetPriceDrop: boolean;
  minDropAmountEGP: number;
  includeAutoRepriceLink: boolean;
}

export interface WhatsAppAlertDispatchResult {
  success: boolean;
  sentCount: number;
  recipientsSent: string[];
  message: string;
  timestamp: string;
  error?: string;
}

const STORAGE_KEY_CONFIG = 'merchant_radar_whatsapp_service_config_v2';
const STORAGE_KEY_DISPATCH_LOGS = 'merchant_radar_whatsapp_dispatch_logs_v1';

export const DEFAULT_WHATSAPP_SERVICE_CONFIG: WhatsAppServiceConfig = {
  isEnabled: true,
  provider: 'wa_link',
  recipients: [
    {
      id: 'rec-default-1',
      label: 'مدير المتجر والمبيعات',
      phone: '201012345678',
      isActive: true,
      role: 'admin',
      createdAt: '2026-10-18',
    },
    {
      id: 'rec-default-2',
      label: 'مسؤول تسعير أمازون ونون',
      phone: '201198765432',
      isActive: true,
      role: 'pricing_manager',
      createdAt: '2026-10-18',
    }
  ],
  autoAlertOnTargetPriceDrop: true,
  minDropAmountEGP: 10,
  includeAutoRepriceLink: true,
};

/**
 * Standardize and clean phone numbers for WhatsApp
 */
export function normalizeWhatsAppNumber(rawPhone: string): string {
  let cleaned = String(rawPhone || '').replace(/[^0-9]/g, '');
  // If Egyptian local format 010..., prefix with 20
  if (cleaned.startsWith('01') && cleaned.length === 11) {
    cleaned = '20' + cleaned.substring(1);
  } else if (cleaned.startsWith('00')) {
    cleaned = cleaned.substring(2);
  }
  return cleaned;
}

/**
 * Ensures WhatsApp deep links only target official WhatsApp HTTPS endpoints.
 */
export function sanitizeWhatsAppDeepLink(rawUrl?: string | null): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  try {
    const parsed = new URL(rawUrl);
    if (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'api.whatsapp.com' || parsed.hostname === 'wa.me')
    ) {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

/**
 * Retrieve WhatsApp Service Config from LocalStorage
 */
export function getWhatsAppServiceConfig(): WhatsAppServiceConfig {
  if (typeof window === 'undefined') return DEFAULT_WHATSAPP_SERVICE_CONFIG;
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CONFIG);
    if (!raw) return DEFAULT_WHATSAPP_SERVICE_CONFIG;
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_WHATSAPP_SERVICE_CONFIG,
      ...parsed,
      recipients: parsed.recipients || DEFAULT_WHATSAPP_SERVICE_CONFIG.recipients,
    };
  } catch {
    return DEFAULT_WHATSAPP_SERVICE_CONFIG;
  }
}

/**
 * Save WhatsApp Service Config to LocalStorage
 */
export function saveWhatsAppServiceConfig(config: WhatsAppServiceConfig): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY_CONFIG, JSON.stringify(config));
  } catch (err) {
    console.error('Failed to save WhatsApp config:', err);
  }
}

/**
 * Add a new recipient to WhatsApp notification list
 */
export function addWhatsAppRecipient(
  label: string,
  phone: string,
  role: 'admin' | 'pricing_manager' | 'inventory_specialist' = 'pricing_manager'
): WhatsAppRecipient {
  const current = getWhatsAppServiceConfig();
  const normalized = normalizeWhatsAppNumber(phone);
  const newRecipient: WhatsAppRecipient = {
    id: `rec-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    label: label.trim() || 'مسؤول المتابعة',
    phone: normalized,
    isActive: true,
    role,
    createdAt: new Date().toISOString().split('T')[0],
  };

  const updatedRecipients = [...current.recipients, newRecipient];
  saveWhatsAppServiceConfig({
    ...current,
    recipients: updatedRecipients,
  });

  return newRecipient;
}

/**
 * Remove a recipient from the list
 */
export function removeWhatsAppRecipient(id: string): void {
  const current = getWhatsAppServiceConfig();
  const updatedRecipients = current.recipients.filter(r => r.id !== id);
  saveWhatsAppServiceConfig({
    ...current,
    recipients: updatedRecipients,
  });
}

/**
 * Toggle recipient active state
 */
export function toggleWhatsAppRecipient(id: string): void {
  const current = getWhatsAppServiceConfig();
  const updatedRecipients = current.recipients.map(r =>
    r.id === id ? { ...r, isActive: !r.isActive } : r
  );
  saveWhatsAppServiceConfig({
    ...current,
    recipients: updatedRecipients,
  });
}

/**
 * Format Arabic WhatsApp Message when a competitor price suddenly drops or spikes
 */
export function generateCompetitorPriceDropMessage(params: {
  productTitle: string;
  sku?: string;
  platformName: string;
  competitorName: string;
  competitorNewPrice: number;
  oldPrice?: number;
  percentChange?: number;
  trend?: 'down' | 'up';
  targetPrice: number;
  currentMerchantPrice: number;
  currency?: string;
  productId?: string;
  recommendedPrice?: number;
  merchantName?: string;
  storeName?: string;
  region?: string;
}): string {
  const {
    productTitle,
    sku,
    platformName,
    competitorName,
    competitorNewPrice,
    oldPrice,
    percentChange,
    trend,
    targetPrice,
    currentMerchantPrice,
    currency = 'ج.م',
    productId,
    recommendedPrice,
    merchantName,
    storeName,
    region
  } = params;

  // Resolve active profile details if not passed explicitly
  let activeMerchant = merchantName;
  let activeStore = storeName;
  let activeRegion = region;

  if (typeof window !== 'undefined' && (!activeMerchant || !activeRegion)) {
    try {
      const activeId = localStorage.getItem('merchant_radar_active_profile_id_v1');
      const profilesRaw = localStorage.getItem('merchant_radar_merchant_profiles_v1');
      if (profilesRaw) {
        const profiles = JSON.parse(profilesRaw);
        const match = (Array.isArray(profiles) && activeId) ? profiles.find((p: any) => p.id === activeId) : null;
        if (match) {
          activeMerchant = activeMerchant || match.merchantName;
          activeStore = activeStore || match.storeName;
          activeRegion = activeRegion || match.region;
        }
      }
    } catch {}
  }

  const resolvedOldPrice = typeof oldPrice === 'number' && oldPrice > 0 ? oldPrice : targetPrice;
  const resolvedTrend: 'down' | 'up' =
    trend || (competitorNewPrice > resolvedOldPrice ? 'up' : 'down');
  const isSpike = resolvedTrend === 'up';
  const absDiff = Math.abs(resolvedOldPrice - competitorNewPrice);
  const resolvedPercent =
    typeof percentChange === 'number' && percentChange > 0
      ? percentChange
      : resolvedOldPrice > 0
        ? Number(((absDiff / resolvedOldPrice) * 100).toFixed(1))
        : 0;
  const effectiveRecommended =
    typeof recommendedPrice === 'number' && recommendedPrice > 0
      ? recommendedPrice
      : isSpike
        ? Math.max(currentMerchantPrice, Math.round(competitorNewPrice - 5))
        : Math.max(1, Math.round(competitorNewPrice - 5));

  const dropBelowTarget = Math.max(0, targetPrice - competitorNewPrice);
  const baseUrl = typeof window !== 'undefined' ? window.location.origin : 'https://merchant-radar.duckdns.org';
  const autoRepriceUrl = `${baseUrl}/?action=autoreprice&productId=${encodeURIComponent(productId || '')}&newPrice=${encodeURIComponent(String(effectiveRecommended))}`;

  return [
    isSpike
      ? `📈 *تنبيه رادار التاجر: ارتفاع مفاجئ في سعر منافس!* 🚨`
      : `📉 *تنبيه رادار التاجر: انخفاض مفاجئ في سعر منافس!* 🚨`,
    activeMerchant ? `👤 *التاجر المعتمد:* ${activeMerchant}${activeRegion ? ` (${activeRegion})` : ''}` : '',
    activeStore ? `🏬 *المتجر:* ${activeStore}` : '',
    `━━━━━━━━━━━━━━━━━━━━`,
    `📦 *المنتج:* ${productTitle}`,
    sku ? `🏷️ *الكود (SKU):* ${sku}` : '',
    `🏬 *المنصة:* ${platformName}`,
    `👤 *المنافس:* ${competitorName}`,
    oldPrice && oldPrice > 0
      ? `🕘 *السعر السابق:* ${oldPrice.toLocaleString('ar-EG')} ${currency}`
      : '',
    `${isSpike ? '📈' : '📉'} *سعر المنافس الجديد:* ${competitorNewPrice.toLocaleString('ar-EG')} ${currency}`,
    resolvedPercent > 0
      ? `⚡ *نسبة التغير:* ${isSpike ? '+' : '-'}${resolvedPercent}% (${absDiff.toLocaleString('ar-EG')} ${currency})`
      : '',
    !isSpike ? `🎯 *السعر المستهدف لمتجرك:* ${targetPrice.toLocaleString('ar-EG')} ${currency}` : '',
    !isSpike && dropBelowTarget > 0
      ? `💥 *مقدار الانخفاض عن المستهدف:* ${dropBelowTarget.toLocaleString('ar-EG')} ${currency}`
      : '',
    `💵 *سعرك الحالي بالمتجر:* ${currentMerchantPrice.toLocaleString('ar-EG')} ${currency}`,
    `━━━━━━━━━━━━━━━━━━━━`,
    `💡 *التوصية الذكية للتسعير (Auto-Repricing):*`,
    isSpike
      ? `فرصة لرفع هامش الربح إلى *${effectiveRecommended.toLocaleString('ar-EG')} ${currency}* مع الحفاظ على الصدارة!`
      : `تعديل سعرك إلى *${effectiveRecommended.toLocaleString('ar-EG')} ${currency}* لاقتناص الصندوق الذهبي (BuyBox)`,
    `━━━━━━━━━━━━━━━━━━━━`,
    `⚡ *مراجعة قائمة المتابعة أو التعديل:*`,
    `${autoRepriceUrl}`,
    `━━━━━━━━━━━━━━━━━━━━`,
    `رادار التاجر الذكي - نظام الإخطار الفوري عبر واتساب 🇪🇬`
  ].filter(Boolean).join('\n');
}

export const generateCompetitorPriceChangeMessage = generateCompetitorPriceDropMessage;

/**
 * Send WhatsApp notification to a single phone
 */
export async function sendWhatsAppMessageToPhone(
  phone: string,
  message: string,
  _config: WhatsAppServiceConfig = getWhatsAppServiceConfig()
): Promise<boolean> {
  const normalizedPhone = normalizeWhatsAppNumber(phone);
  if (!normalizedPhone) return false;

  // All API-based WhatsApp dispatch must occur on the server using optional server/Supabase secrets.
  // Without server secrets configured, fall back only to opening a direct WhatsApp web link on explicit user action.
  if (typeof window !== 'undefined') {
    const encoded = encodeURIComponent(message);
    const url = sanitizeWhatsAppDeepLink(
      `https://api.whatsapp.com/send?phone=${normalizedPhone}&text=${encoded}`
    );
    if (url) {
      window.open(url, '_blank', 'noopener,noreferrer');
      return true;
    }
  }

  return false;
}

/**
 * Dispatch price drop alert to all active registered WhatsApp numbers
 */
export async function dispatchPriceDropAlertToWhatsApp(params: {
  product: ProductData;
  competitorOffer: MerchantOffer;
  targetPrice: number;
  recommendedPrice?: number;
}): Promise<WhatsAppAlertDispatchResult> {
  const config = getWhatsAppServiceConfig();
  if (!config.isEnabled) {
    return {
      success: false,
      sentCount: 0,
      recipientsSent: [],
      message: 'خدمة واتساب معطلة حالياً في الإعدادات',
      timestamp: new Date().toLocaleTimeString('ar-EG'),
    };
  }

  const activeRecipients = config.recipients.filter(r => r.isActive && r.phone);
  if (activeRecipients.length === 0) {
    return {
      success: false,
      sentCount: 0,
      recipientsSent: [],
      message: 'لم يتم العثور على أرقام واتساب مفعلة لاستقبال التنبيهات',
      timestamp: new Date().toLocaleTimeString('ar-EG'),
    };
  }

  const messageText = generateCompetitorPriceDropMessage({
    productTitle: params.product.title,
    sku: params.product.sku,
    platformName: params.competitorOffer.platformName,
    competitorName: params.competitorOffer.merchantName,
    competitorNewPrice: params.competitorOffer.price,
    targetPrice: params.targetPrice,
    currentMerchantPrice: params.product.suggestedRetailPrice,
    currency: params.product.currency || 'ج.م',
    productId: params.product.id,
    recommendedPrice: params.recommendedPrice,
  });

  const sentPhones: string[] = [];
  for (const recipient of activeRecipients) {
    try {
      await sendWhatsAppMessageToPhone(recipient.phone, messageText, config);
      sentPhones.push(recipient.phone);
    } catch (err) {
      console.error(`Failed to send alert to ${recipient.phone}:`, err);
    }
  }

  const result: WhatsAppAlertDispatchResult = {
    success: sentPhones.length > 0,
    sentCount: sentPhones.length,
    recipientsSent: sentPhones,
    message: messageText,
    timestamp: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }),
  };

  // Record log in history
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DISPATCH_LOGS);
    const existing = raw ? JSON.parse(raw) : [];
    const updated = [result, ...existing].slice(0, 30);
    localStorage.setItem(STORAGE_KEY_DISPATCH_LOGS, JSON.stringify(updated));
  } catch {}

  return result;
}

export interface WhatsAppGatewayStatus {
  configured: boolean;
  provider: 'cloud_api' | 'ultramsg' | 'webhook' | 'none';
  message: string;
}

export type WatchlistWhatsAppDeliveryStatus =
  | 'sent_cloud_api'
  | 'sent_ultramsg'
  | 'webhook_delivered'
  | 'prepared_link_only'
  | 'failed'
  | 'disabled';

export interface BackgroundWhatsAppDispatchResult {
  dispatched: boolean;
  configured: boolean;
  status: WatchlistWhatsAppDeliveryStatus;
  method: 'cloud_api' | 'ultramsg' | 'webhook' | 'prepared_link' | 'disabled';
  messageText: string;
  recipientsCount: number;
  deepLink?: string;
  serverMessage?: string;
  error?: string;
}

/**
 * Checks whether a WhatsApp API gateway is configured on the server.
 * Never reads or returns secrets.
 */
export async function fetchWhatsAppGatewayStatus(): Promise<WhatsAppGatewayStatus> {
  try {
    const res = await fetch('/api/watchlist/whatsapp/status', { method: 'GET' });
    if (!res.ok) {
      return {
        configured: false,
        provider: 'none',
        message: 'واتساب غير مفعّل',
      };
    }
    const data = await res.json();
    return {
      configured: Boolean(data?.configured),
      provider: data?.provider || 'none',
      message: data?.configured ? String(data?.message || '') : 'واتساب غير مفعّل',
    };
  } catch {
    return {
      configured: false,
      provider: 'none',
      message: 'واتساب غير مفعّل',
    };
  }
}

/**
 * Automated background WhatsApp dispatcher for watchlist price alerts.
 * Routes exclusively through the server-side `/api/watchlist/whatsapp/dispatch-alert` endpoint
 * (never exposing API tokens in the browser and never triggering popup blockers).
 * Truthfully reports `dispatched: true` ONLY when the server gateway actually delivered the message.
 */
export async function dispatchBackgroundWhatsAppAlert(params: {
  productTitle: string;
  sku?: string;
  platformName: string;
  competitorName: string;
  competitorNewPrice: number;
  oldPrice?: number;
  percentChange?: number;
  trend?: 'down' | 'up';
  targetPrice: number;
  currentMerchantPrice: number;
  currency?: string;
  productId?: string;
  recommendedPrice?: number;
  overridePhone?: string;
  isTest?: boolean;
}): Promise<BackgroundWhatsAppDispatchResult> {
  const config = getWhatsAppServiceConfig();
  if (!config.isEnabled && !params.isTest) {
    return {
      dispatched: false,
      configured: false,
      status: 'disabled',
      method: 'disabled',
      messageText: '',
      recipientsCount: 0,
      serverMessage: 'خدمة واتساب معطلة في الإعدادات.',
    };
  }

  const messageText = generateCompetitorPriceDropMessage(params);
  const phones = new Set<string>();
  if (params.overridePhone) {
    const normalized = normalizeWhatsAppNumber(params.overridePhone);
    if (normalized) phones.add(normalized);
  }
  config.recipients
    .filter((r) => r.isActive && r.phone)
    .forEach((r) => {
      const normalized = normalizeWhatsAppNumber(r.phone);
      if (normalized) phones.add(normalized);
    });

  const targetPhones = Array.from(phones);
  if (targetPhones.length === 0) {
    return {
      dispatched: false,
      configured: false,
      status: 'disabled',
      method: 'disabled',
      messageText,
      recipientsCount: 0,
      serverMessage: 'لا يوجد رقم واتساب مفعل لاستقبال التنبيهات.',
    };
  }

  const fallbackDeepLink = sanitizeWhatsAppDeepLink(
    `https://api.whatsapp.com/send?phone=${targetPhones[0]}&text=${encodeURIComponent(messageText)}`
  );

  let dispatched = false;
  let configured = false;
  let status: WatchlistWhatsAppDeliveryStatus = 'disabled';
  let method: BackgroundWhatsAppDispatchResult['method'] = 'disabled';
  let deepLink: string | undefined = undefined;
  let serverMessage = 'واتساب غير مفعّل';
  let errorMsg: string | undefined;

  try {
    const resp = await fetch('/api/watchlist/whatsapp/dispatch-alert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recipients: targetPhones,
        messageText,
        productId: params.productId,
        productTitle: params.productTitle,
        sku: params.sku,
        competitorName: params.competitorName,
        platformName: params.platformName,
        oldPrice: params.oldPrice,
        newPrice: params.competitorNewPrice,
        percentChange: params.percentChange,
        trend: params.trend,
        recommendedPrice: params.recommendedPrice,
        currency: params.currency || 'ج.م',
        isTest: Boolean(params.isTest),
      }),
    });

    if (resp.ok) {
      const data = await resp.json();
      configured = Boolean(data?.configured);
      dispatched = Boolean(data?.dispatched);
      status = (data?.status as WatchlistWhatsAppDeliveryStatus) || (configured ? 'failed' : 'disabled');
      method = (data?.method as BackgroundWhatsAppDispatchResult['method']) || (configured ? 'prepared_link' : 'disabled');
      deepLink = sanitizeWhatsAppDeepLink(data?.deepLink) || (configured ? fallbackDeepLink : undefined);
      if (data?.message) serverMessage = String(data.message);
      else if (!configured) serverMessage = 'واتساب غير مفعّل';
      if (data?.error) errorMsg = String(data.error);
    } else {
      status = 'disabled';
      serverMessage = 'واتساب غير مفعّل';
    }
  } catch (err: any) {
    status = 'disabled';
    serverMessage = 'واتساب غير مفعّل';
    errorMsg = err?.message || 'network_error';
  }

  const logEntry: WhatsAppAlertDispatchResult = {
    success: dispatched,
    sentCount: dispatched ? targetPhones.length : 0,
    recipientsSent: targetPhones,
    message: messageText,
    timestamp: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }),
    ...(errorMsg ? { error: errorMsg } : {}),
  };

  try {
    const raw = localStorage.getItem(STORAGE_KEY_DISPATCH_LOGS);
    const existing = raw ? JSON.parse(raw) : [];
    localStorage.setItem(STORAGE_KEY_DISPATCH_LOGS, JSON.stringify([logEntry, ...existing].slice(0, 30)));
  } catch {}

  return {
    dispatched,
    configured,
    status,
    method,
    messageText,
    recipientsCount: targetPhones.length,
    deepLink,
    serverMessage,
    ...(errorMsg ? { error: errorMsg } : {}),
  };
}

/**
 * Send a quick test alert via the server-side WhatsApp gateway endpoint.
 * Never opens popups in the background and never falsely claims delivery.
 */
export async function sendTestWatchlistWhatsAppAlert(
  phone: string,
  recipientName: string = 'التاجر'
): Promise<BackgroundWhatsAppDispatchResult> {
  const normalized = normalizeWhatsAppNumber(phone);
  if (!normalized || normalized.length < 8) {
    return {
      dispatched: false,
      configured: false,
      status: 'failed',
      method: 'disabled',
      messageText: '',
      recipientsCount: 0,
      serverMessage: 'يرجى إدخال رقم واتساب صحيح (مثال: 2010XXXXXXXX أو 010XXXXXXXX).',
      error: 'invalid_phone',
    };
  }

  const testMessage = [
    `✅ *اختبار تنبيهات قائمة المتابعة | رادار التاجر الذكي*`,
    `━━━━━━━━━━━━━━━━━━━━`,
    `مرحباً يا ${recipientName}،`,
    `تم اختبار ربط رقمك (${normalized}) مع نظام تنبيهات التغيرات المفاجئة في أسعار المنافسين.`,
    `ستصلك إشعارات فورية عند حدوث هبوط أو ارتفاع مفاجئ في أسعار المنتجات المدرجة في قائمة المتابعة.`,
    `━━━━━━━━━━━━━━━━━━━━`,
    `توقيت الاختبار: ${new Date().toLocaleTimeString('ar-EG')}`,
    `رادار التاجر الذكي 🇪🇬`
  ].join('\n');

  const fallbackDeepLink = sanitizeWhatsAppDeepLink(
    `https://api.whatsapp.com/send?phone=${normalized}&text=${encodeURIComponent(testMessage)}`
  );

  try {
    const resp = await fetch('/api/watchlist/whatsapp/dispatch-alert', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        phone: normalized,
        messageText: testMessage,
        productId: 'watchlist-test',
        productTitle: 'اختبار تنبيهات قائمة المتابعة',
        isTest: true,
      }),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.success) {
      return {
        dispatched: false,
        configured: Boolean(data?.configured),
        status: 'failed',
        method: 'prepared_link',
        messageText: testMessage,
        recipientsCount: 1,
        deepLink: fallbackDeepLink,
        serverMessage: data?.error || 'تعذر إرسال رسالة الاختبار عبر السيرفر.',
        error: data?.error || `HTTP ${resp.status}`,
      };
    }

    return {
      dispatched: Boolean(data.dispatched),
      configured: Boolean(data.configured),
      status: (data.status as WatchlistWhatsAppDeliveryStatus) || (data.configured ? 'failed' : 'disabled'),
      method: (data.method as BackgroundWhatsAppDispatchResult['method']) || 'disabled',
      messageText: testMessage,
      recipientsCount: 1,
      deepLink: sanitizeWhatsAppDeepLink(data.deepLink) || (data.configured ? fallbackDeepLink : undefined),
      serverMessage: data.configured ? String(data.message || '') : 'واتساب غير مفعّل',
      ...(data.error ? { error: String(data.error) } : {}),
    };
  } catch (err: any) {
    return {
      dispatched: false,
      configured: false,
      status: 'disabled',
      method: 'disabled',
      messageText: testMessage,
      recipientsCount: 1,
      serverMessage: 'واتساب غير مفعّل',
      error: err?.message || 'network_error',
    };
  }
}

/**
 * Send a quick test alert to verify an individual number
 */
export async function sendTestWhatsAppAlert(
  phone: string,
  recipientName: string = 'التاجر'
): Promise<boolean> {
  const testMessage = [
    `✅ *اختبار اتصال ناجح | رادار التاجر الذكي*`,
    `━━━━━━━━━━━━━━━━━━━━`,
    `مرحباً بك يا ${recipientName}،`,
    `تم ربط وتفعيل رقمك (${phone}) بنجاح في نظام تنبيهات هبوط أسعار المنافسين.`,
    `ستصلك إشعارات فورية لحظة قيام أي متجر منافس بخفض سعره عن السعر المستهدف.`,
    `━━━━━━━━━━━━━━━━━━━━`,
    `توقيت الاختبار: ${new Date().toLocaleTimeString('ar-EG')}`,
    `رادار التاجر - حماية الأرباح وتصدر المبيعات 🚀`
  ].join('\n');

  return sendWhatsAppMessageToPhone(phone, testMessage);
}

/**
 * Format Arabic WhatsApp Message when a new customer order is received
 */
export function generateNewOrderWhatsAppMessage(order: CustomerOrder): string {
  const {
    orderNumber,
    customerName,
    customerPhone,
    governorate,
    fullAddress,
    platformSourceName,
    platformSource,
    grandTotalEGP,
    paymentMethod,
    isPaid,
    items,
  } = order;

  const itemsListText = (items || []).map((item, idx) => 
    `   ${idx + 1}. ${item.productTitle} (${item.quantity} قطعتين/قطعة) - ${(item.totalPrice || item.unitPrice * item.quantity).toLocaleString('ar-EG')} ج.م`
  ).join('\n');

  return [
    `🎉 *طلب جديد تم استلامه وتأكيده!* 🎉`,
    `━━━━━━━━━━━━━━━━━━━━`,
    `📦 *رقم الطلب:* ${orderNumber || order.id}`,
    `🏬 *المنصة:* ${platformSourceName || platformSource || 'رادار التاجر'}`,
    `👤 *اسم العميل:* ${customerName}`,
    `📞 *رقم الهاتف:* ${customerPhone}`,
    `📍 *المحافظة والعنوان:* ${governorate} - ${fullAddress}`,
    `💰 *إجمالي المبلغ:* ${grandTotalEGP.toLocaleString('ar-EG')} ج.م`,
    `💳 *طريقة الدفع:* ${paymentMethod} (${isPaid ? 'مدفوع إلكترونياً ✓' : 'الدفع عند الاستلام COD'})`,
    `📋 *المنتجات المطلوبة:*`,
    itemsListText || '   - منتج غير محدد',
    `━━━━━━━━━━━━━━━━━━━━`,
    `⚡ تم تسطيل الطلب وإضافته لجدول الشحن والبوالص في رادار التاجر الذكي 🇪🇬`
  ].filter(Boolean).join('\n');
}

/**
 * Dispatch new order WhatsApp alert to all active registered WhatsApp numbers
 */
export async function dispatchNewOrderWhatsAppAlert(order: CustomerOrder): Promise<WhatsAppAlertDispatchResult> {
  const config = getWhatsAppServiceConfig();
  if (!config.isEnabled) {
    return {
      success: false,
      sentCount: 0,
      recipientsSent: [],
      message: 'خدمة واتساب معطلة حالياً في الإعدادات',
      timestamp: new Date().toLocaleTimeString('ar-EG'),
    };
  }

  const activeRecipients = config.recipients.filter(r => r.isActive && r.phone);
  if (activeRecipients.length === 0) {
    return {
      success: false,
      sentCount: 0,
      recipientsSent: [],
      message: 'لم يتم العثور على أرقام واتساب مفعلة لاستقبال التنبيهات',
      timestamp: new Date().toLocaleTimeString('ar-EG'),
    };
  }

  const messageText = generateNewOrderWhatsAppMessage(order);

  const sentPhones: string[] = [];
  for (const recipient of activeRecipients) {
    try {
      await sendWhatsAppMessageToPhone(recipient.phone, messageText, config);
      sentPhones.push(recipient.phone);
    } catch (err) {
      console.error(`Failed to send new order alert to ${recipient.phone}:`, err);
    }
  }

  const result: WhatsAppAlertDispatchResult = {
    success: sentPhones.length > 0,
    sentCount: sentPhones.length,
    recipientsSent: sentPhones,
    message: messageText,
    timestamp: new Date().toLocaleTimeString('ar-EG', { hour: '2-digit', minute: '2-digit' }),
  };

  // Record log in history
  try {
    const raw = localStorage.getItem(STORAGE_KEY_DISPATCH_LOGS);
    const existing = raw ? JSON.parse(raw) : [];
    const updated = [result, ...existing].slice(0, 30);
    localStorage.setItem(STORAGE_KEY_DISPATCH_LOGS, JSON.stringify(updated));
  } catch {}

  return result;
}

/**
 * Schedule automated WhatsApp notification for a new order with optional delay (in minutes)
 */
export function scheduleNewOrderWhatsAppNotification(
  order: CustomerOrder,
  delayMinutes: number = 0
): NodeJS.Timeout {
  const delayMs = Math.max(0, delayMinutes * 60 * 1000);
  return setTimeout(() => {
    dispatchNewOrderWhatsAppAlert(order).catch(err => {
      console.error('Failed to dispatch scheduled WhatsApp order notification:', err);
    });
  }, delayMs);
}

