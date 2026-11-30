import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import {
  supabase,
  setSupabaseActiveEmail,
  setSupabaseActiveUserId,
  getSupabaseActiveUserId,
} from '../lib/supabase';
import {
  getAmazonSpApiSettings,
  saveAmazonSpApiSettings,
  getTraderAmazonConnection,
  saveTraderAmazonConnection,
  invokeAmazonSpApiSyncEdgeFunction,
} from '../utils/sellerCentralExcelImporter';
import {
  getTraderCompetingStores,
  saveTraderCompetingStores,
} from '../utils/competingStoresManager';

const activeAuthMock = {
  user: { uid: 'uid-marketer-a', email: 'marketer.a@radar.eg', isAnonymous: false },
  profile: {
    uid: 'uid-marketer-a',
    displayName: 'سارة المسوقة',
    email: 'marketer.a@radar.eg',
    storeName: 'وكالة النيل للتجارة',
    contactPhone: '201001112223',
    city: 'القاهرة',
    preferredCurrency: 'EGP',
    role: 'marketer',
  },
  isOwner: false,
  isFounderMode: false,
  toggleFounderMode: vi.fn(),
  updateStoreProfile: vi.fn().mockResolvedValue(undefined),
  signInWithEmail: vi.fn().mockResolvedValue(undefined),
  signUpWithEmail: vi.fn().mockResolvedValue({ needsEmailConfirmation: false }),
  sendPasswordReset: vi.fn().mockResolvedValue(undefined),
  signOut: vi.fn().mockResolvedValue(undefined),
  clearLoginError: vi.fn(),
  clearPasswordRecovery: vi.fn(),
  isPasswordRecovery: false,
  loginError: null,
};

vi.mock('../context/AuthContext', () => ({
  OWNER_EMAIL: 'jassmeinnour@gmail.com',
  useAuth: () => activeAuthMock,
}));

vi.mock('../context/ThemeContext', async () => {
  const actual = await vi.importActual<any>('../context/ThemeContext');
  return {
    ...actual,
    useTheme: () => ({
      resolvedColorMode: 'dark',
      themeVariant: 'dark-high-contrast',
      setThemeVariant: vi.fn(),
      isHighContrast: false,
      setHighContrast: vi.fn(),
    }),
  };
});

vi.mock('../context/PerformanceModeContext', () => ({
  usePerformanceMode: () => ({
    isPerformanceMode: false,
    isSlowNetworkDetected: false,
    setPerformanceMode: vi.fn(),
  }),
}));

vi.mock('../utils/accountNotificationChannels', () => ({
  ACCOUNT_NOTIFICATION_CHANNELS_EVENT: 'radar_channels_updated',
  getAccountNotificationChannelPrefs: () => ({ channelMode: 'both', whatsappEnabled: true, browserEnabled: true }),
  getWebNotificationPermission: () => 'granted',
  loadAccountNotificationChannelsFromFirestore: vi.fn().mockResolvedValue({
    channelMode: 'both',
    whatsappEnabled: true,
    browserEnabled: true,
  }),
  requestBrowserPermissionOnFirstAlertActivation: vi.fn().mockResolvedValue({ permission: 'granted' }),
  saveAccountNotificationChannelPrefs: vi.fn((u) => ({
    channelMode: u.channelMode || 'both',
    whatsappEnabled: true,
    browserEnabled: true,
  })),
  syncAccountNotificationChannelsToFirestore: vi.fn().mockResolvedValue(undefined),
}));

import { AccountSettingsPage } from '../components/AccountSettingsPage';
import LoginPage from '../components/LoginPage';

describe('Multi-Marketer Isolation & Account ("حسابي") Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setSupabaseActiveEmail('');
    setSupabaseActiveUserId('');
    (globalThis as any).__RADAR_ACTIVE_UID__ = '';
    activeAuthMock.user = { uid: 'uid-marketer-a', email: 'marketer.a@radar.eg', isAnonymous: false };
    activeAuthMock.profile.uid = 'uid-marketer-a';
    activeAuthMock.profile.email = 'marketer.a@radar.eg';
    activeAuthMock.isOwner = false;
  });

  it('isolates traders, products, and competitor prices strictly between Marketer A and Marketer B', async () => {
    // 1. Marketer A creates a trader and a product
    setSupabaseActiveEmail('marketer.a@radar.eg');
    setSupabaseActiveUserId('uid-marketer-a');

    const { data: insertedA, error: errInsertA } = await supabase
      .from('traders')
      .insert([
        {
          seller_name: 'تاجر المسوقة سارة',
          email: 'merchant.a@amazon.eg',
          phone: '+20100000001',
          seller_id: 'SELLER_A_1',
          platform: 'amazon',
        },
      ])
      .select();

    expect(errInsertA).toBeNull();
    expect(insertedA).toHaveLength(1);
    const traderAId = insertedA[0].id;
    expect(insertedA[0].user_id).toBe('uid-marketer-a');

    await supabase.from('products').insert([
      {
        trader_id: traderAId,
        title: 'منتج سارة الحصري',
        sku: 'SKU-SARA-1',
        price: 550,
        stock: 10,
        platform: 'amazon',
      },
    ]);

    saveTraderCompetingStores(traderAId, [
      {
        id: 'store-comp-a',
        traderId: traderAId,
        merchantSellerId: 'SELLER_A_1',
        storeName: 'منافس سارة',
        storeUrl: 'https://www.amazon.eg/s?me=COMP_A',
        storeSellerId: 'COMP_A',
        harvestedCount: 0,
        matchedCount: 0,
        avgPriceDiffAmount: 0,
        avgPriceDiffPercent: 0,
        pricePosition: 'none',
        lastHarvestedAt: new Date().toISOString(),
        products: [],
      },
    ]);

    // 2. Marketer B signs in and creates their own trader and product
    setSupabaseActiveEmail('marketer.b@radar.eg');
    setSupabaseActiveUserId('uid-marketer-b');

    const { data: insertedB, error: errInsertB } = await supabase
      .from('traders')
      .insert([
        {
          seller_name: 'تاجر المسوق كريم',
          email: 'merchant.b@amazon.eg',
          phone: '+20100000002',
          seller_id: 'SELLER_B_1',
          platform: 'amazon',
        },
      ])
      .select();

    expect(errInsertB).toBeNull();
    expect(insertedB).toHaveLength(1);
    const traderBId = insertedB[0].id;
    expect(insertedB[0].user_id).toBe('uid-marketer-b');

    await supabase.from('products').insert([
      {
        trader_id: traderBId,
        title: 'منتج كريم الحصري',
        sku: 'SKU-KARIM-1',
        price: 750,
        stock: 5,
        platform: 'amazon',
      },
    ]);

    // Marketer B sees ONLY Marketer B's traders, products, and competing stores
    const { data: tradersForB } = await supabase.from('traders').select('*');
    expect(tradersForB).toHaveLength(1);
    expect(tradersForB[0].seller_name).toBe('تاجر المسوق كريم');

    const { data: productsForB } = await supabase.from('products').select('*');
    expect(productsForB).toHaveLength(1);
    expect(productsForB[0].title).toBe('منتج كريم الحصري');

    expect(getTraderCompetingStores(traderAId)).toEqual([]);

    // Attempted delete by Marketer B on Marketer A's trader does NOT remove Marketer A's data
    await supabase.from('traders').delete().eq('id', traderAId);

    // 3. Switch back to Marketer A and confirm Marketer A's data is untouched and Marketer B's data is invisible
    setSupabaseActiveEmail('marketer.a@radar.eg');
    setSupabaseActiveUserId('uid-marketer-a');

    const { data: tradersForA } = await supabase.from('traders').select('*');
    expect(tradersForA).toHaveLength(1);
    expect(tradersForA[0].seller_name).toBe('تاجر المسوقة سارة');

    const { data: productsForA } = await supabase.from('products').select('*');
    expect(productsForA).toHaveLength(1);
    expect(productsForA[0].title).toBe('منتج سارة الحصري');
    expect(getTraderCompetingStores(traderAId)).toHaveLength(1);
    expect(getSupabaseActiveUserId()).toBe('uid-marketer-a');
  });

  it('isolates per-marketer Amazon SP-API settings and trader OAuth tokens per user_id', () => {
    setSupabaseActiveUserId('uid-marketer-a');
    saveAmazonSpApiSettings({
      keyMode: 'custom',
      clientId: 'amzn1.application-oa2-client.marketerA',
      clientSecret: 'secret-a',
      applicationId: 'amzn1.sp.solution.appA',
    });
    saveTraderAmazonConnection({
      traderId: 'trd-shared-id-check',
      sellerId: 'SELLER_A',
      refreshToken: 'Atzr|MarketerARefresh',
    });

    setSupabaseActiveUserId('uid-marketer-b');
    expect(getAmazonSpApiSettings().clientId).toBe('');
    expect(getTraderAmazonConnection('trd-shared-id-check').refreshToken).toBe('');

    saveAmazonSpApiSettings({
      keyMode: 'shared',
      clientId: '',
      clientSecret: '',
      applicationId: '',
    });
    expect(getAmazonSpApiSettings().keyMode).toBe('shared');

    setSupabaseActiveUserId('uid-marketer-a');
    expect(getAmazonSpApiSettings().clientId).toBe('amzn1.application-oa2-client.marketerA');
    expect(getTraderAmazonConnection('trd-shared-id-check').refreshToken).toBe('Atzr|MarketerARefresh');
  });

  it('renders AccountSettingsPage ("حسابي") with marketer email, user_id, and shared vs custom SP-API mode switcher', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/amazon/sp-api/oauth-config')) {
        return new Response(
          JSON.stringify({
            success: true,
            clientId: 'amzn1.application-oa2-client.sharedPlatform',
            applicationId: 'amzn1.sp.solution.sharedApp',
            sharedConfigured: true,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/marketer/sp-api-settings') && (!init?.method || init.method === 'GET')) {
        return new Response(
          JSON.stringify({
            success: true,
            sharedAvailable: true,
            settings: {
              userId: 'uid-marketer-a',
              email: 'marketer.a@radar.eg',
              keyMode: 'shared',
              clientId: '',
              hasClientSecret: false,
              applicationId: '',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/marketer/sp-api-settings') && init?.method === 'PUT') {
        const body = JSON.parse(String(init.body || '{}'));
        return new Response(
          JSON.stringify({
            success: true,
            message: 'تم حفظ مفاتيح تطبيق Amazon SP-API الخاصة بحسابك وتشفيرها بنجاح.',
            settings: {
              userId: 'uid-marketer-a',
              keyMode: body.keyMode,
              clientId: body.clientId,
              hasClientSecret: Boolean(body.clientSecret),
              applicationId: body.applicationId,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 200 });
    });

    vi.stubGlobal('fetch', fetchMock);
    const onShowToast = vi.fn();

    render(<AccountSettingsPage onShowToast={onShowToast} />);

    expect(screen.getByTestId('my-account-card')).toBeInTheDocument();
    expect(screen.getByTestId('my-account-email')).toHaveTextContent('marketer.a@radar.eg');
    expect(screen.getByTestId('my-account-user-id')).toHaveTextContent('uid-marketer-a');

    // Shared vs Custom toggle
    const customBtn = screen.getByTestId('sp-api-mode-custom');
    fireEvent.click(customBtn);

    fireEvent.change(screen.getByLabelText('Client ID'), {
      target: { value: 'amzn1.application-oa2-client.myCustomApp' },
    });
    fireEvent.change(screen.getByLabelText('Client Secret'), {
      target: { value: 'amzn1.oa2-cs.v1.mySecret' },
    });
    fireEvent.change(screen.getByLabelText('Application ID'), {
      target: { value: 'amzn1.sp.solution.myAppId' },
    });

    fireEvent.click(screen.getByRole('button', { name: /حفظ إعدادات SP-API/ }));

    await waitFor(() => {
      const putCall = fetchMock.mock.calls.find(
        ([u, i]) => String(u).includes('/api/marketer/sp-api-settings') && i?.method === 'PUT'
      );
      expect(putCall).toBeTruthy();
      const body = JSON.parse(String(putCall![1]!.body));
      expect(body.keyMode).toBe('custom');
      expect(body.clientId).toBe('amzn1.application-oa2-client.myCustomApp');
      expect(body.clientSecret).toBe('amzn1.oa2-cs.v1.mySecret');
      expect(body.applicationId).toBe('amzn1.sp.solution.myAppId');
    });

    expect(screen.getByTestId('sp-api-bound-user-id')).toHaveTextContent('uid-marketer-a');
    await waitFor(() => {
      expect(screen.getByTestId('sp-api-db-status')).toHaveTextContent(/محفوظة ومشفرة في قاعدة البيانات/);
    });

    vi.unstubAllGlobals();
  });

  it('keeps custom keyMode active on SP-API sync after reload when secret is stored on server (hasClientSecret=true) and supports reset', async () => {
    setSupabaseActiveUserId('uid-marketer-a');
    saveTraderAmazonConnection({
      traderId: 'trd-khalid-1',
      sellerId: 'A_SELLER_A',
      refreshToken: 'Atzr|MarketerATraderToken',
    });

    // Simulate a fresh browser session after reload where plaintext clientSecret is NOT in localStorage,
    // only keyMode='custom', clientId, and hasClientSecret=true from GET /api/marketer/sp-api-settings
    saveAmazonSpApiSettings({
      userId: 'uid-marketer-a',
      keyMode: 'custom',
      clientId: 'amzn1.application-oa2-client.marketerAOnly',
      clientSecret: '',
      hasClientSecret: true,
      applicationId: 'amzn1.sp.solution.appA',
      savedInDatabase: true,
    });

    const syncFetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/api/amazon/sp-api/pull-products')) {
        return new Response(
          JSON.stringify({
            success: true,
            products: [],
            source: 'sp_api_live',
            message: 'OK',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/marketer/sp-api-settings') && init?.method === 'DELETE') {
        return new Response(
          JSON.stringify({
            success: true,
            settings: {
              userId: 'uid-marketer-a',
              keyMode: 'shared',
              clientId: '',
              hasClientSecret: false,
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/marketer/sp-api-settings')) {
        return new Response(
          JSON.stringify({
            success: true,
            savedInDatabase: true,
            settings: {
              userId: 'uid-marketer-a',
              keyMode: 'custom',
              clientId: 'amzn1.application-oa2-client.marketerAOnly',
              hasClientSecret: true,
              maskedClientSecret: '••••retA',
              applicationId: 'amzn1.sp.solution.appA',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/api/amazon/sp-api/oauth-config')) {
        return new Response(JSON.stringify({ success: true, clientId: 'shared-cid' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 200 });
    });

    vi.stubGlobal('fetch', syncFetchMock);

    await invokeAmazonSpApiSyncEdgeFunction('trd-khalid-1');

    const pullCall = syncFetchMock.mock.calls.find(([u]) =>
      String(u).includes('/api/amazon/sp-api/pull-products')
    );
    expect(pullCall).toBeTruthy();
    const pullBody = JSON.parse(String(pullCall![1]!.body));
    const pullHeaders = (pullCall![1]!.headers || {}) as Record<string, string>;
    expect(pullBody.keyMode).toBe('custom');
    expect(pullBody.clientId).toBe('amzn1.application-oa2-client.marketerAOnly');
    expect(pullHeaders['x-user-id']).toBe('uid-marketer-a');

    // Also validate AccountSettingsPage reset button clears back to shared via DELETE
    render(<AccountSettingsPage onShowToast={vi.fn()} />);
    const resetBtn = await screen.findByTestId('sp-api-reset-custom-btn');
    fireEvent.click(resetBtn);

    await waitFor(() => {
      const delCall = syncFetchMock.mock.calls.find(
        ([u, i]) => String(u).includes('/api/marketer/sp-api-settings') && i?.method === 'DELETE'
      );
      expect(delCall).toBeTruthy();
    });

    vi.unstubAllGlobals();
  });

  it('explicitly clarifies on LoginPage that only marketers have login accounts (never traders)', () => {
    render(<LoginPage />);
    expect(screen.getByTestId('auth-tab-login')).toBeInTheDocument();
    expect(screen.getByTestId('auth-tab-signup')).toBeInTheDocument();
    expect(screen.getByText(/التجار لا يسجلون دخول/)).toBeInTheDocument();
  });
});
