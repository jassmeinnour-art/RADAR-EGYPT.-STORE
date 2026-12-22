import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  generateCompetitorPriceChangeMessage,
  sanitizeWhatsAppDeepLink,
  dispatchBackgroundWhatsAppAlert,
} from '../services/whatsappService';
import {
  addToWatchlist,
  evaluateCompetitorPriceAgainstPricingEngine,
  evaluateWatchlistAgainstCachedCompetitorPrices,
  getStoredWatchlist,
  getWatchlistNotificationLogs,
  toggleWatchlistPriceAlert,
} from '../services/watchlistNotificationService';
import { saveAccountNotificationChannelPrefs } from '../services/notificationChannelPreferences';
import { getCompetitorPricesStorageKey } from '../utils/sellerCentralExcelImporter';
import { ProductData } from '../types';

const { mockAddNotification } = vi.hoisted(() => ({
  mockAddNotification: vi.fn().mockResolvedValue({ id: 'notif-wa-1' }),
}));

vi.mock('../lib/supabase', () => ({
  supabase: {
    from: vi.fn(() => ({
      upsert: vi.fn().mockResolvedValue({ error: null }),
      delete: vi.fn(() => ({ eq: vi.fn().mockResolvedValue({ error: null }) })),
    })),
  },
  multiTenantDb: {
    addNotification: mockAddNotification,
    getNotifications: vi.fn().mockResolvedValue([]),
    markNotificationRead: vi.fn().mockResolvedValue(undefined),
  },
}));

function buildSampleProduct(id = 'prod-wa-1'): ProductData {
  return {
    id,
    title: 'ماكينة قهوة إسبريسو ديلونجي',
    brand: 'DeLonghi',
    model: 'EC685',
    category: 'أجهزة منزلية',
    sku: 'DL-EC685',
    barcode: '8004399331198',
    imageUrl: 'https://example.com/ec685.jpg',
    confidenceScore: 95,
    description: 'ماكينة قهوة إسبريسو',
    estimatedWholesaleCost: 6500,
    suggestedRetailPrice: 8200,
    currentLowestPrice: 8000,
    highestPrice: 9000,
    averagePrice: 8300,
    currency: 'ج.م',
    specs: [],
    merchantOffers: [
      {
        id: 'off-1',
        merchantName: 'أمازون مصر (Amazon.eg)',
        platformName: 'Amazon.eg',
        platform: 'amazon_eg',
        storeType: 'online',
        currency: 'ج.م',
        price: 8000,
        rating: 4.8,
        reviewCount: 40,
        deliveryTime: 'غداً',
        deliveryCost: 'مجاني',
        isVerified: true,
        stockStatus: 'in_stock',
        fulfillmentType: 'fba',
        url: 'https://amazon.eg',
      },
    ],
    tags: ['قهوة'],
    quickHighlights: [],
  };
}

describe('Watchlist Sudden Price-Change WhatsApp & Platform Alerts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('generates distinct Arabic WhatsApp templates for sudden price drops and spikes', () => {
    const dropMsg = generateCompetitorPriceChangeMessage({
      productTitle: 'ماكينة قهوة إسبريسو',
      platformName: 'Amazon.eg',
      competitorName: 'أمازون مصر',
      oldPrice: 8000,
      competitorNewPrice: 6800,
      percentChange: 15,
      trend: 'down',
      targetPrice: 7500,
      currentMerchantPrice: 8200,
    });
    expect(dropMsg).toContain('انخفاض مفاجئ');
    expect(dropMsg).toContain('-15%');

    const spikeMsg = generateCompetitorPriceChangeMessage({
      productTitle: 'ماكينة قهوة إسبريسو',
      platformName: 'Noon.com',
      competitorName: 'نون مصر',
      oldPrice: 8000,
      competitorNewPrice: 9200,
      percentChange: 15,
      trend: 'up',
      targetPrice: 7500,
      currentMerchantPrice: 8200,
    });
    expect(spikeMsg).toContain('ارتفاع مفاجئ');
    expect(spikeMsg).toContain('+15%');
  });

  it('sanitizes WhatsApp deep links and rejects unsafe URLs', () => {
    expect(sanitizeWhatsAppDeepLink('https://api.whatsapp.com/send?phone=201012345678&text=hi')).toContain(
      'https://api.whatsapp.com/send'
    );
    expect(sanitizeWhatsAppDeepLink('https://wa.me/201012345678?text=hi')).toContain('https://wa.me/');
    expect(sanitizeWhatsAppDeepLink('javascript:alert(1)')).toBeUndefined();
    expect(sanitizeWhatsAppDeepLink('https://evil.example.com/phish')).toBeUndefined();
  });

  it('disables WhatsApp cleanly with status "disabled" and "واتساب غير مفعّل" when server env vars are unset', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        configured: false,
        dispatched: false,
        status: 'disabled',
        method: 'disabled',
        message: 'واتساب غير مفعّل',
      }),
    } as Response);

    const res = await dispatchBackgroundWhatsAppAlert({
      productTitle: 'ماكينة قهوة',
      platformName: 'Amazon.eg',
      competitorName: 'أمازون مصر',
      oldPrice: 8000,
      competitorNewPrice: 6800,
      percentChange: 15,
      trend: 'down',
      targetPrice: 7500,
      currentMerchantPrice: 8200,
      overridePhone: '01012345678',
    });

    expect(res.dispatched).toBe(false);
    expect(res.configured).toBe(false);
    expect(res.status).toBe('disabled');
    expect(res.serverMessage).toBe('واتساب غير مفعّل');
  });

  it('respects per-product notifyChannels.whatsapp = false while keeping in-app notification', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    saveAccountNotificationChannelPrefs({
      channelMode: 'both',
      whatsappPhone: '201012345678',
    });

    const prod = buildSampleProduct('prod-wa-muted');
    addToWatchlist(prod, 7800);
    toggleWatchlistPriceAlert(prod.id, true, {
      targetCompetitorName: 'any',
      linkedRuleId: 'rule-buybox-undercut',
      notifyChannels: { inApp: true, browserPush: false, sound: false, whatsapp: false },
    });

    const item = getStoredWatchlist()[0];
    const evalRes = await evaluateCompetitorPriceAgainstPricingEngine({
      item,
      newPrice: 6800,
      competitorName: 'أمازون مصر (Amazon.eg)',
      platformName: 'Amazon.eg',
    });

    expect(evalRes.triggered).toBe(true);
    expect(evalRes.channelsDispatched?.inApp).toBe(true);
    expect(evalRes.channelsDispatched?.whatsapp).toBe(false);
    expect(evalRes.whatsappStatus).toBe('disabled');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(mockAddNotification).toHaveBeenCalledTimes(1);
  });

  it('auto-evaluates cached competitor prices and dispatches both platform and WhatsApp alerts', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        success: true,
        configured: true,
        dispatched: true,
        status: 'sent_cloud_api',
        method: 'cloud_api',
        deepLink: 'https://api.whatsapp.com/send?phone=201012345678&text=alert',
        message: 'تم الإرسال بنجاح.',
      }),
    } as Response);

    saveAccountNotificationChannelPrefs({
      channelMode: 'whatsapp_only',
      whatsappPhone: '201012345678',
    });

    const prod = buildSampleProduct('prod-wa-auto');
    addToWatchlist(prod, 7500);

    // Simulate Amazon SP-API / Excel import writing a sudden 20% drop into competitor cache
    localStorage.setItem(
      getCompetitorPricesStorageKey(),
      JSON.stringify({
        'prod-wa-auto': {
          product_id: 'prod-wa-auto',
          asin: 'B0TEST123',
          competitor_price: 6400,
          competitor_name: 'متجر إكسبرس مصر',
        },
      })
    );

    const summary = await evaluateWatchlistAgainstCachedCompetitorPrices();
    expect(summary.checkedCount).toBe(1);
    expect(summary.notifiedCount).toBe(1);
    expect(mockAddNotification).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    const logs = getWatchlistNotificationLogs();
    expect(logs[0].whatsappStatus).toBe('sent_cloud_api');
    expect(logs[0].inAppSent).toBe(true);
    expect(logs[0].newPrice).toBe(6400);
  });
});
