import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { resolvePathToTab, resolveTabToPath } from '../utils/navigation';
import {
  validateImageUploadFile,
  sanitizeExternalHttpUrl,
  getImageSearchQuotaStatus,
  filterAndSortItems,
  TRIAL_IMAGE_SEARCH_LIMIT,
  PLATFORM_ERROR_TEXT,
  EMPTY_RESULTS_TEXT,
  type ImageCompetitorItem,
} from '../utils/imageCompetitorSearch';
import * as imgHelper from '../utils/imageCompetitorSearch';
import ImageCompetitorSearchPage from '../components/ImageCompetitorSearchPage';

vi.mock('../context/AuthContext', () => ({
  useAuth: () => ({
    user: {
      uid: 'marketer_1',
      email: 'marketer@example.com',
      isAnonymous: false,
      metadata: { creationTime: new Date().toISOString() },
    },
    profile: {
      uid: 'marketer_1',
      displayName: 'مسوق تجريبي',
      email: 'marketer@example.com',
      role: 'marketer',
      createdAt: new Date().toISOString(),
    },
    isOwner: false,
  }),
}));

vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: false,
  supabaseClient: null,
  supabase: {
    from: () => ({
      insert: vi.fn().mockResolvedValue({ data: null, error: null }),
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      limit: vi.fn().mockResolvedValue({ data: [], error: null }),
      order: vi.fn().mockResolvedValue({ data: [], error: null }),
    }),
  },
  multiTenantDb: {
    getTradersByUser: vi.fn().mockResolvedValue([
      { id: 'A23IW2QPEITPWT', seller_name: 'خالد محروس', seller_id: 'A23IW2QPEITPWT' },
    ]),
  },
  getActiveSupabaseSession: vi.fn().mockResolvedValue(null),
  getSupabaseSyncConfig: vi.fn().mockReturnValue({
    url: '',
    anonKey: '',
    accessToken: null,
  }),
}));

vi.mock('../utils/sellerCentralExcelImporter', () => ({
  saveCompetitorPricesLocally: vi.fn(),
  syncLocalTraderRefreshTokensToSupabase: vi.fn().mockResolvedValue(0),
}));

describe('Image Competitor Search helpers & routing', () => {
  it('resolves /image-competitors route to image_competitors tab', () => {
    expect(resolvePathToTab('/image-competitors')).toBe('image_competitors');
    expect(resolveTabToPath('image_competitors')).toBe('/image-competitors');
  });

  it('validates supported image MIME types and 10MB max limit', () => {
    expect(validateImageUploadFile({ type: 'image/jpeg', size: 1024 * 1024, name: 'a.jpg' }).valid).toBe(true);
    expect(validateImageUploadFile({ type: 'image/png', size: 2 * 1024 * 1024, name: 'b.png' }).valid).toBe(true);
    expect(validateImageUploadFile({ type: 'image/webp', size: 5 * 1024 * 1024, name: 'c.webp' }).valid).toBe(true);
    expect(validateImageUploadFile({ type: 'application/pdf', size: 1000, name: 'doc.pdf' }).valid).toBe(false);
    expect(validateImageUploadFile({ type: 'image/jpeg', size: 11 * 1024 * 1024, name: 'big.jpg' }).valid).toBe(false);
  });

  it('sanitizes external URLs and blocks javascript/data URLs', () => {
    expect(sanitizeExternalHttpUrl('https://www.amazon.eg/dp/B012345678')).toBe('https://www.amazon.eg/dp/B012345678');
    expect(sanitizeExternalHttpUrl('http://www.jumia.com.eg/item')).toBe('http://www.jumia.com.eg/item');
    expect(sanitizeExternalHttpUrl('javascript:alert(1)')).toBe('');
    expect(sanitizeExternalHttpUrl('data:text/html,<script>alert(1)</script>')).toBe('');
  });

  it('enforces 3-day / 10-search trial quota and grants unlimited to founder or subscribers', () => {
    const now = new Date().toISOString();
    const expired = new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString();

    const active = getImageSearchQuotaStatus({ role: 'marketer', createdAt: now, usedCount: 3 });
    expect(active.allowed).toBe(true);
    expect(active.remainingCount).toBe(TRIAL_IMAGE_SEARCH_LIMIT - 3);

    const limitHit = getImageSearchQuotaStatus({ role: 'marketer', createdAt: now, usedCount: 10 });
    expect(limitHit.allowed).toBe(false);
    expect(limitHit.reason).toBe('TRIAL_LIMIT_REACHED');

    const trialExpired = getImageSearchQuotaStatus({ role: 'marketer', createdAt: expired, usedCount: 1 });
    expect(trialExpired.allowed).toBe(false);
    expect(trialExpired.reason).toBe('TRIAL_EXPIRED');

    const founder = getImageSearchQuotaStatus({ role: 'founder', isOwner: true, createdAt: expired, usedCount: 99 });
    expect(founder.allowed).toBe(true);
    expect(founder.isUnlimited).toBe(true);

    const subscriber = getImageSearchQuotaStatus({ role: 'marketer', isSubscribed: true, createdAt: expired, usedCount: 99 });
    expect(subscriber.allowed).toBe(true);
    expect(subscriber.isUnlimited).toBe(true);
  });

  it('sorts cheapest first or best match score accurately', () => {
    const items: ImageCompetitorItem[] = [
      {
        platform: 'noon',
        external_id: 'N1',
        title: 'Item Expensive High Match',
        seller_name: 'Seller A',
        price: 900,
        original_price: null,
        currency: 'EGP',
        shipping_info: null,
        rating: 4.5,
        reviews_count: 12,
        match_score: 95,
        product_url: 'https://www.noon.com/egypt-ar/n1/p/',
        image_url: null,
      },
      {
        platform: 'noon',
        external_id: 'N2',
        title: 'Item Cheap Low Match',
        seller_name: 'Seller B',
        price: 450,
        original_price: 600,
        currency: 'EGP',
        shipping_info: 'شحن إكسبرس (نون)',
        rating: 4.0,
        reviews_count: 5,
        match_score: 50,
        product_url: 'https://www.noon.com/egypt-ar/n2/p/',
        image_url: null,
      },
    ];

    expect(filterAndSortItems(items, 'cheapest')[0].external_id).toBe('N2');
    expect(filterAndSortItems(items, 'best_match')[0].external_id).toBe('N1');
  });
});

describe('ImageCompetitorSearchPage UI', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('renders 3 separate platform sections, shows real platform error without fake data, and allows keyword re-search without re-upload', async () => {
    vi.spyOn(imgHelper, 'compressImageToDataUrl').mockResolvedValue({
      dataUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
      mimeType: 'image/webp',
      originalBytes: 204800,
      compressedBytes: 51200,
    });

    const invokeSpy = vi.spyOn(imgHelper, 'invokeImageCompetitorApi');
    invokeSpy.mockImplementation(async (payload) => {
      if (payload.action === 'analyze') {
        return {
          success: true,
          step: 'recognized',
          timingMs: 1200,
          recognizedProduct: {
            productNameAr: 'غلاية كهربائية ستانلس',
            productNameEn: 'Stainless Electric Kettle',
            brand: 'Tornado',
            category: 'أجهزة مطبخ',
            type: 'غلاية مياه',
            color: 'فضي',
            sizeOrCapacity: '1.7 لتر',
            material: 'ستانلس ستيل',
            keywords: ['غلاية كهربائية', 'Tornado kettle', '1.7L kettle'],
          },
          keywords: ['غلاية كهربائية', 'Tornado kettle', '1.7L kettle'],
        };
      }
      if (payload.action === 'search_platform' && payload.platform === 'amazon') {
        if (payload.keywords?.includes('كتل استانلس')) {
          return {
            success: true,
            platform: 'amazon',
            timingMs: 280,
            result: { platform: 'amazon', status: 'empty', items: [], lowestPrice: null, lowestSeller: null },
          };
        }
        return {
          success: true,
          platform: 'amazon',
          timingMs: 450,
          result: {
            platform: 'amazon',
            status: 'error',
            message: PLATFORM_ERROR_TEXT,
            errorDetail: 'SP-API credentials missing',
            items: [],
            lowestPrice: null,
            lowestSeller: null,
          },
        };
      }
      if (payload.action === 'search_platform' && payload.platform === 'noon') {
        const isEdited = payload.keywords?.includes('كتل استانلس');
        if (isEdited) {
          return {
            success: true,
            platform: 'noon',
            timingMs: 320,
            result: { platform: 'noon', status: 'empty', items: [], lowestPrice: null, lowestSeller: null },
          };
        }
        return {
          success: true,
          platform: 'noon',
          timingMs: 680,
          result: {
            platform: 'noon',
            status: 'ok',
            items: [
              {
                platform: 'noon',
                external_id: 'NOON-KETTLE-1',
                title: 'Tornado Electric Kettle 1.7L',
                seller_name: 'تورنيدو الرسمي',
                price: 1199,
                original_price: 1399,
                currency: 'EGP',
                shipping_info: 'شحن إكسبرس (نون)',
                rating: 4.6,
                reviews_count: 84,
                match_score: 92,
                product_url: 'https://www.noon.com/egypt-ar/tornado-kettle/p/',
                image_url: 'https://f.nooncdn.com/p/test.jpg',
              },
            ],
            lowestPrice: 1199,
            lowestSeller: 'تورنيدو الرسمي',
          },
        };
      }
      return {
        success: true,
        platform: 'jumia',
        timingMs: 510,
        result: { platform: 'jumia', status: 'empty', items: [], lowestPrice: null, lowestSeller: null },
      };
    });

    render(<ImageCompetitorSearchPage onShowToast={vi.fn()} />);

    const fileInput = screen.getByTestId('image-upload-input');
    const file = new File(['dummy'], 'kettle.jpg', { type: 'image/jpeg' });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(screen.getByAltText('معاينة صورة المنتج')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /ابحث عن المنافسين/i }));

    await waitFor(() => {
      expect(screen.getByTestId('platform-section-amazon')).toBeInTheDocument();
      expect(screen.getByTestId('platform-section-noon')).toBeInTheDocument();
      expect(screen.getByTestId('platform-section-jumia')).toBeInTheDocument();
    });

    // Amazon error displays exact Arabic message with zero fake items
    await waitFor(() => {
      expect(screen.getByTestId('platform-error-amazon')).toHaveTextContent(PLATFORM_ERROR_TEXT);
      expect(screen.getByText('Tornado Electric Kettle 1.7L')).toBeInTheDocument();
    });

    expect(screen.getByText('تطابق 92%')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /فتح المنتج/i })).toHaveAttribute(
      'href',
      'https://www.noon.com/egypt-ar/tornado-kettle/p/'
    );

    // Add competitor button saves cleanly
    fireEvent.click(screen.getByRole('button', { name: /إضافة كمنافس/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /تمت الإضافة/i })).toBeInTheDocument();
    });

    // Re-search with edited keywords without re-uploading image
    const keywordInput = screen.getByPlaceholderText(/أضف كلمة بحث دقيقة/i);
    fireEvent.change(keywordInput, { target: { value: 'كتل استانلس' } });
    fireEvent.click(screen.getByRole('button', { name: /إضافة كلمة/i }));
    fireEvent.click(screen.getByRole('button', { name: /إعادة البحث بالكلمات المعدّلة/i }));

    await waitFor(() => {
      expect(screen.getByTestId('image-search-empty-state')).toHaveTextContent(EMPTY_RESULTS_TEXT);
    });

    expect(invokeSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'search_platform',
        platform: 'noon',
        keywords: expect.arrayContaining(['كتل استانلس']),
      }),
      expect.objectContaining({
        timeoutMs: 120000,
        maxRetries: 1,
      })
    );
  });

  it('auto-retries once on aborted/timeout error and triggers onRetry callback', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: false, error: 'The signal has been aborted.' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            step: 'recognized',
            recognizedProduct: {
              productNameAr: 'سرير أبيض مودرن',
              productNameEn: 'Modern White Bed',
              brand: '',
              category: 'أثاث',
              type: 'سرير',
              color: 'أبيض',
              sizeOrCapacity: '',
              material: 'خشب',
              keywords: ['سرير أبيض', 'white bed'],
            },
            keywords: ['سرير أبيض', 'white bed'],
            timingMs: 2500,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      );

    const onRetry = vi.fn();
    const res = await imgHelper.invokeImageCompetitorApi(
      {
        action: 'analyze',
        imageDataUrl: 'data:image/jpeg;base64,AAAA',
      },
      { onRetry }
    );

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(res.success).toBe(true);
    expect(res.recognizedProduct?.productNameAr).toBe('سرير أبيض مودرن');
    expect(imgHelper.IMAGE_SEARCH_REQUEST_TIMEOUT_MS).toBeGreaterThanOrEqual(120000);
    fetchSpy.mockRestore();
  });

  it('prevents duplicate analyze calls on rapid double-click and shows retry notice on auto-retry', async () => {
    vi.spyOn(imgHelper, 'compressImageToDataUrl').mockResolvedValue({
      dataUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
      mimeType: 'image/webp',
      originalBytes: 102400,
      compressedBytes: 25600,
    });

    let resolveAnalyze!: (val: imgHelper.ImageCompetitorSearchResponse) => void;
    const analyzePromise = new Promise<imgHelper.ImageCompetitorSearchResponse>((resolve) => {
      resolveAnalyze = resolve;
    });

    let analyzeCalls = 0;
    vi.spyOn(imgHelper, 'invokeImageCompetitorApi').mockImplementation(async (payload, opts) => {
      if (payload.action === 'analyze') {
        analyzeCalls += 1;
        opts?.onRetry?.({ attempt: 1, stage: 'analyze', reason: 'The signal has been aborted.' });
        return analyzePromise;
      }
      return {
        success: true,
        platform: payload.platform,
        timingMs: 120,
        result: {
          platform: payload.platform || 'noon',
          status: 'empty',
          items: [],
          lowestPrice: null,
          lowestSeller: null,
        },
      };
    });

    render(<ImageCompetitorSearchPage onShowToast={vi.fn()} />);

    fireEvent.change(screen.getByTestId('image-upload-input'), {
      target: { files: [new File(['bed'], 'bed.jpg', { type: 'image/jpeg' })] },
    });

    await waitFor(() => {
      expect(screen.getByAltText('معاينة صورة المنتج')).toBeInTheDocument();
    });

    const searchBtn = screen.getByRole('button', { name: /ابحث عن المنافسين/i });
    fireEvent.click(searchBtn);
    fireEvent.click(searchBtn);
    fireEvent.click(searchBtn);

    await waitFor(() => {
      expect(screen.getByTestId('image-search-retry-notice')).toHaveTextContent('جاري إعادة المحاولة');
    });
    expect(analyzeCalls).toBe(1);

    resolveAnalyze({
      success: true,
      step: 'recognized',
      timingMs: 1800,
      recognizedProduct: {
        productNameAr: 'سرير أبيض',
        productNameEn: 'White Bed',
        brand: '',
        category: 'أثاث',
        type: 'سرير',
        color: 'أبيض',
        sizeOrCapacity: '',
        material: 'خشب',
        keywords: ['سرير أبيض'],
      },
      keywords: ['سرير أبيض'],
    });

    await waitFor(() => {
      expect(screen.getByTestId('image-search-empty-state')).toHaveTextContent(EMPTY_RESULTS_TEXT);
    });
  });

  it('returns clear diagnostic Arabic error when backend returns HTTP 405', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('<html>Method Not Allowed</html>', {
        status: 405,
        headers: { 'Content-Type': 'text/html' },
      })
    );

    const res = await imgHelper.invokeImageCompetitorApi({
      action: 'analyze',
      imageDataUrl: 'data:image/jpeg;base64,AAAA',
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      '/api/image-competitor-search',
      expect.objectContaining({ method: 'POST' })
    );
    expect(res.success).toBe(false);
    expect(res.code).toBe('HTTP_405');
    expect(res.error).toContain('405');
    expect(res.error).toContain('image-competitor-search');
    fetchSpy.mockRestore();
  });

  it('shows queriesUsed, queriesTried, not_enabled label, real timings, and never displays fake zero summary when platforms fail or are not enabled', async () => {
    vi.spyOn(imgHelper, 'compressImageToDataUrl').mockResolvedValue({
      dataUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
      mimeType: 'image/webp',
      originalBytes: 102400,
      compressedBytes: 25600,
    });

    vi.spyOn(imgHelper, 'invokeImageCompetitorApi').mockImplementation(async (payload) => {
      if (payload.action === 'analyze') {
        return {
          success: true,
          step: 'recognized',
          timingMs: 4800,
          recognizedProduct: {
            productNameAr: 'إطار سرير فردي خشب أبيض',
            productNameEn: 'White Wooden Single Bed Frame',
            brand: '',
            category: 'أثاث',
            type: 'سرير فردي',
            color: 'أبيض',
            sizeOrCapacity: '',
            material: 'خشب',
            keywords: ['سرير خشب أبيض', 'white wooden bed frame'],
          },
          keywords: ['سرير خشب أبيض', 'white wooden bed frame'],
        };
      }
      if (payload.platform === 'amazon') {
        return {
          success: true,
          platform: 'amazon',
          timingMs: 287,
          queriesUsed: ['سرير خشب أبيض', 'white wooden bed frame'],
          result: {
            platform: 'amazon',
            status: 'error',
            message: PLATFORM_ERROR_TEXT,
            errorDetail: 'LWA 401 invalid_client',
            queriesTried: ['سرير خشب أبيض'],
            items: [],
            lowestPrice: null,
            lowestSeller: null,
          },
        };
      }
      if (payload.platform === 'noon') {
        return {
          success: true,
          platform: 'noon',
          timingMs: 259,
          queriesUsed: ['سرير خشب أبيض', 'white wooden bed frame'],
          result: {
            platform: 'noon',
            status: 'not_enabled',
            queriesTried: ['سرير خشب أبيض'],
            items: [],
            lowestPrice: null,
            lowestSeller: null,
          },
        };
      }
      return {
        success: true,
        platform: 'jumia',
        timingMs: 56,
        queriesUsed: ['سرير خشب أبيض', 'white wooden bed frame'],
        result: {
          platform: 'jumia',
          status: 'error',
          message: PLATFORM_ERROR_TEXT,
          errorDetail: 'Jumia HTTP 403',
          queriesTried: ['سرير خشب أبيض'],
          items: [],
          lowestPrice: null,
          lowestSeller: null,
        },
      };
    });

    render(<ImageCompetitorSearchPage onShowToast={vi.fn()} />);

    fireEvent.change(screen.getByTestId('image-upload-input'), {
      target: { files: [new File(['bed'], 'bed.jpg', { type: 'image/jpeg' })] },
    });

    await waitFor(() => {
      expect(screen.getByAltText('معاينة صورة المنتج')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /ابحث عن المنافسين/i }));

    await waitFor(() => {
      expect(screen.getByTestId('image-search-queries-used')).toHaveTextContent('سرير خشب أبيض');
      expect(screen.getByTestId('image-search-queries-used')).toHaveTextContent('white wooden bed frame');
      expect(screen.getByTestId('platform-not-enabled-noon')).toHaveTextContent('بحث هذه المنصة غير مفعّل بعد');
      expect(screen.getByTestId('platform-error-amazon')).toHaveTextContent('LWA 401 invalid_client');
      expect(screen.getByTestId('platform-error-jumia')).toHaveTextContent('Jumia HTTP 403');
    });

    const statusBox = screen.getByTestId('image-search-status-box');
    expect(statusBox).toHaveTextContent('تعذر إتمام البحث في 3 من 3 منصات');
    expect(statusBox).not.toHaveTextContent('إجمالي النتائج الحقيقية: 0');
    expect(statusBox).toHaveTextContent('287ms');
    expect(statusBox).toHaveTextContent('259ms');
    expect(statusBox).toHaveTextContent('56ms');
    expect(screen.queryByTestId('image-search-empty-state')).not.toBeInTheDocument();
  });

  it('falls back to /api/image-competitor-search when an older deployed Edge Function rejects search_platform with HTTP 400', async () => {
    const supaMod = await import('../lib/supabase');
    const prevConfigured = (supaMod as any).isSupabaseConfigured;
    const prevClient = (supaMod as any).supabaseClient;

    const invokeMock = vi.fn().mockResolvedValue({
      data: null,
      error: {
        message: 'Edge Function returned a non-2xx status code',
        context: new Response(JSON.stringify({ success: false, error: 'يرجى رفع صورة منتج صالحة.' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        }),
      },
    });

    (supaMod as any).isSupabaseConfigured = true;
    (supaMod as any).supabaseClient = { functions: { invoke: invokeMock } };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: true,
          platform: 'noon',
          queriesUsed: ['سرير خشب أبيض'],
          timingMs: 240,
          result: {
            platform: 'noon',
            status: 'ok',
            queriesTried: ['سرير خشب أبيض'],
            items: [
              {
                platform: 'noon',
                external_id: 'Z_TEST_BED',
                title: 'سرير أطفال خشبي أبيض',
                seller_name: 'توياجيتور',
                price: 9509,
                original_price: 11939,
                currency: 'EGP',
                shipping_info: null,
                rating: null,
                reviews_count: null,
                match_score: 70,
                product_url: 'https://www.noon.com/egypt-ar/test/Z_TEST_BED/p/',
                image_url: null,
              },
            ],
            lowestPrice: 9509,
            lowestSeller: 'توياجيتور',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    try {
      const res = await imgHelper.invokeImageCompetitorApi({
        action: 'search_platform',
        platform: 'noon',
        keywords: ['سرير خشب أبيض'],
      });
      expect(invokeMock).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/image-competitor-search',
        expect.objectContaining({ method: 'POST' })
      );
      expect(res.success).toBe(true);
      expect(res.result?.status).toBe('ok');
      expect(res.result?.items).toHaveLength(1);
      expect(res.result?.items[0].price).toBe(9509);
    } finally {
      (supaMod as any).isSupabaseConfigured = prevConfigured;
      (supaMod as any).supabaseClient = prevClient;
      fetchSpy.mockRestore();
    }
  });

  it('displays explicit blocked message for Jumia without hiding Noon results or showing 0 as completed search', async () => {
    vi.spyOn(imgHelper, 'compressImageToDataUrl').mockResolvedValue({
      dataUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
      mimeType: 'image/webp',
      originalBytes: 102400,
      compressedBytes: 25600,
    });

    vi.spyOn(imgHelper, 'invokeImageCompetitorApi').mockImplementation(async (payload) => {
      if (payload.action === 'analyze') {
        return {
          success: true,
          step: 'recognized',
          timingMs: 3200,
          recognizedProduct: {
            productNameAr: 'هيكل سرير مزدوج مودرن باللون الأبيض',
            productNameEn: 'Modern White Double Bed Frame',
            brand: '',
            category: 'أثاث',
            type: 'هيكل سرير',
            color: 'أبيض',
            sizeOrCapacity: 'مزدوج',
            material: 'خشب',
            keywords: ['هيكل سرير مزدوج مودرن باللون الأبيض', 'Modern White Double Bed Frame'],
          },
          keywords: ['هيكل سرير مزدوج مودرن باللون الأبيض', 'Modern White Double Bed Frame'],
        };
      }
      if (payload.platform === 'amazon') {
        return {
          success: true,
          platform: 'amazon',
          timingMs: 310,
          queriesUsed: ['هيكل سرير مزدوج مودرن باللون الأبيض'],
          result: {
            platform: 'amazon',
            status: 'error',
            message: PLATFORM_ERROR_TEXT,
            errorDetail: 'تم الحصول على Access Token، لكن Catalog API أعاد HTTP 403',
            queriesTried: ['هيكل سرير مزدوج مودرن باللون الأبيض'],
            items: [],
            lowestPrice: null,
            lowestSeller: null,
          },
        };
      }
      if (payload.platform === 'noon') {
        return {
          success: true,
          platform: 'noon',
          timingMs: 280,
          queriesUsed: ['هيكل سرير مزدوج مودرن باللون الأبيض'],
          result: {
            platform: 'noon',
            status: 'ok',
            queriesTried: ['هيكل سرير مزدوج مودرن باللون الأبيض'],
            items: [
              {
                platform: 'noon',
                external_id: 'NOON-BED-1',
                title: 'هيكل سرير مزدوج أبيض مودرن',
                seller_name: 'نون مصر',
                price: 5400,
                original_price: 6200,
                currency: 'EGP',
                shipping_info: 'شحن إكسبرس (نون)',
                rating: 4.7,
                reviews_count: 19,
                match_score: 88,
                product_url: 'https://www.noon.com/egypt-ar/modern-white-bed/p/',
                image_url: null,
              },
            ],
            lowestPrice: 5400,
            lowestSeller: 'نون مصر',
          },
        };
      }
      return {
        success: true,
        platform: 'jumia',
        timingMs: 145,
        queriesUsed: ['هيكل سرير مزدوج مودرن باللون الأبيض'],
        result: {
          platform: 'jumia',
          status: 'blocked',
          message: 'جوميا تمنع جلب النتائج حاليًا',
          errorDetail: 'Jumia HTTP 403 — جوميا تمنع جلب نتائج البحث من السيرفر حاليًا',
          queriesTried: ['هيكل سرير مزدوج مودرن باللون الأبيض'],
          items: [],
          lowestPrice: null,
          lowestSeller: null,
        },
      };
    });

    render(<ImageCompetitorSearchPage onShowToast={vi.fn()} />);

    fireEvent.change(screen.getByTestId('image-upload-input'), {
      target: { files: [new File(['bed'], 'bed.jpg', { type: 'image/jpeg' })] },
    });

    await waitFor(() => {
      expect(screen.getByAltText('معاينة صورة المنتج')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /ابحث عن المنافسين/i }));

    await waitFor(() => {
      expect(screen.getByTestId('platform-blocked-jumia')).toHaveTextContent('جوميا تمنع جلب النتائج حاليًا');
      expect(screen.getByTestId('platform-error-amazon')).toHaveTextContent('Access Token');
      expect(screen.getByText('هيكل سرير مزدوج أبيض مودرن')).toBeInTheDocument();
    });

    const jumiaSection = screen.getByTestId('platform-section-jumia');
    expect(jumiaSection).toHaveTextContent('محجوب من المنصة');
    expect(jumiaSection).toHaveTextContent('145ms');
    expect(jumiaSection).not.toHaveTextContent('0 منتج');
  });

  it('falls back to /api/image-competitor-search when Edge Function returns HTTP 200 with result.status === error (e.g. Noon WAF)', async () => {
    const supaMod = await import('../lib/supabase');
    const prevConfigured = (supaMod as any).isSupabaseConfigured;
    const prevClient = (supaMod as any).supabaseClient;

    const invokeMock = vi.fn().mockResolvedValue({
      data: {
        success: true,
        platform: 'noon',
        timingMs: 210,
        result: {
          platform: 'noon',
          status: 'error',
          message: PLATFORM_ERROR_TEXT,
          errorDetail: 'Noon HTTP 500: unexpected internal error encountered',
          items: [],
          lowestPrice: null,
          lowestSeller: null,
        },
      },
      error: null,
    });

    (supaMod as any).isSupabaseConfigured = true;
    (supaMod as any).supabaseClient = { functions: { invoke: invokeMock } };

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: true,
          platform: 'noon',
          queriesUsed: ['Modern White Double Bed Frame'],
          timingMs: 310,
          result: {
            platform: 'noon',
            status: 'ok',
            queriesTried: ['Modern White Double Bed Frame'],
            items: [
              {
                platform: 'noon',
                external_id: 'NOON-OK-FALLBACK',
                title: 'White Double Bed Frame Modern',
                seller_name: 'نون مصر',
                price: 4990,
                original_price: null,
                currency: 'EGP',
                shipping_info: null,
                rating: null,
                reviews_count: null,
                match_score: 76,
                product_url: 'https://www.noon.com/egypt-ar/white-bed/NOON-OK-FALLBACK/p/',
                image_url: null,
              },
            ],
            lowestPrice: 4990,
            lowestSeller: 'نون مصر',
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    try {
      const res = await imgHelper.invokeImageCompetitorApi({
        action: 'search_platform',
        platform: 'noon',
        keywords: ['Modern White Double Bed Frame'],
      });
      expect(invokeMock).toHaveBeenCalledTimes(1);
      expect(fetchSpy).toHaveBeenCalledWith(
        '/api/image-competitor-search',
        expect.objectContaining({ method: 'POST' })
      );
      expect(res.success).toBe(true);
      expect(res.result?.status).toBe('ok');
      expect(res.result?.items[0].external_id).toBe('NOON-OK-FALLBACK');
    } finally {
      (supaMod as any).isSupabaseConfigured = prevConfigured;
      (supaMod as any).supabaseClient = prevClient;
      fetchSpy.mockRestore();
    }
  });

  it('sends selected traderId, trader_id, and sellerId for خالد محروس with no product selected, logs trader_id_selected=true, and never transmits any refresh token', async () => {
    vi.spyOn(imgHelper, 'compressImageToDataUrl').mockResolvedValue({
      dataUrl: 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=',
      mimeType: 'image/webp',
      originalBytes: 102400,
      compressedBytes: 25600,
    });

    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, init) => {
      const parsedBody = JSON.parse(String(init?.body || '{}'));
      if (parsedBody.action === 'analyze') {
        return new Response(
          JSON.stringify({
            success: true,
            step: 'recognized',
            timingMs: 1200,
            recognizedProduct: {
              productNameAr: 'هيكل سرير مزدوج مودرن باللون الأبيض',
              productNameEn: 'Modern White Double Bed Frame',
              brand: '',
              category: 'أثاث',
              type: 'هيكل سرير',
              color: 'أبيض',
              sizeOrCapacity: 'مزدوج',
              material: 'خشب',
              keywords: ['هيكل سرير مزدوج مودرن باللون الأبيض', 'Modern White Double Bed Frame'],
            },
            keywords: ['هيكل سرير مزدوج مودرن باللون الأبيض', 'Modern White Double Bed Frame'],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(
        JSON.stringify({
          success: true,
          platform: parsedBody.platform,
          timingMs: 250,
          queriesUsed: ['Modern White Double Bed Frame'],
          result: {
            platform: parsedBody.platform,
            status: 'empty',
            queriesTried: ['Modern White Double Bed Frame'],
            items: [],
            lowestPrice: null,
            lowestSeller: null,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    try {
      render(<ImageCompetitorSearchPage onShowToast={vi.fn()} />);

      const traderSelect = screen.getByTestId('image-search-trader-select') as HTMLSelectElement;
      await waitFor(() => {
        expect(screen.getByRole('option', { name: /خالد محروس/i })).toBeInTheDocument();
      });

      fireEvent.change(traderSelect, { target: { value: 'A23IW2QPEITPWT' } });
      expect(traderSelect.value).toBe('A23IW2QPEITPWT');

      fireEvent.change(screen.getByTestId('image-upload-input'), {
        target: { files: [new File(['bed'], 'bed.jpg', { type: 'image/jpeg' })] },
      });

      await waitFor(() => {
        expect(screen.getByAltText('معاينة صورة المنتج')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /ابحث عن المنافسين/i }));

      await waitFor(() => {
        expect(fetchSpy).toHaveBeenCalledTimes(4);
      });

      for (const call of fetchSpy.mock.calls) {
        const body = JSON.parse(String(call[1]?.body || '{}'));
        expect(body.traderId).toBe('A23IW2QPEITPWT');
        expect(body.trader_id).toBe('A23IW2QPEITPWT');
        expect(body.sellerId).toBe('A23IW2QPEITPWT');
        expect(body.productId).toBeNull();
        expect(body.refreshToken).toBeUndefined();
        expect(body.refresh_token).toBeUndefined();
        expect(body.amazon_refresh_token).toBeUndefined();
      }

      const loggedLines = infoSpy.mock.calls.map((args) => args.join(' '));
      expect(loggedLines.some((line) => line.includes('trader_id_selected=true'))).toBe(true);
    } finally {
      fetchSpy.mockRestore();
      infoSpy.mockRestore();
    }
  });
});
