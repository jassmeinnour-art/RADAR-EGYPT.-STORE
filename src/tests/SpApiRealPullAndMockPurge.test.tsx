import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import {
  isFakeDemoProductContent,
  isDemoOrOrphanProduct,
  purgeFakeDemoProductsFromStorageAndDb,
} from '../lib/supabase';
import { purgeDummyProducts, loadStoredLiveProducts } from '../services/livePlatformProductSync';
import { RealTimePriceComparisonCenter } from '../components/RealTimePriceComparisonCenter';
import { AudioNotificationProvider } from '../context/AudioNotificationContext';

describe('Fake/Demo Product Purge & Real Empty-State Safeguards', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('flags all KHL-SKU, DEMO, TEST prefixes and granite/air-fryer titles as fake while preserving legitimate SKUs', () => {
    expect(isFakeDemoProductContent({ id: 'sp-KHL-101', sku: 'KHL-SKU-101', title: 'طقم أول جرايت تركي 10 قطع' })).toBe(true);
    expect(isFakeDemoProductContent({ id: '1', sku: 'KHL-SKU-102', title: 'قلاية هوائية ذكية سعة 5.5 لتر' })).toBe(true);
    expect(isFakeDemoProductContent({ id: '2', sku: 'DEMO-991', title: 'منتج عادي' })).toBe(true);
    expect(isFakeDemoProductContent({ id: '3', sku: 'TEST-001', title: 'منتج عادي' })).toBe(true);
    expect(isFakeDemoProductContent({ id: '4', sku: 'REAL-999', title: 'طقم أواني جرانيت تركي 10 قطع' })).toBe(true);

    // Legitimate SKUs (including suffix-TEST like ANK-65-TEST) must NOT be deleted
    expect(isFakeDemoProductContent({ id: 'real-1', sku: 'ANK-65-TEST', title: 'شاحن أنكر 65 وات' })).toBe(false);
    expect(isFakeDemoProductContent({ id: 'real-2', sku: 'KHL-REAL-B09', title: 'كابل شحن أصلي تايب سي' })).toBe(false);
    expect(isDemoOrOrphanProduct({ id: 'real-2', trader_id: 'A23IW2QPEITPWT', sku: 'KHL-REAL-B09', title: 'كابل شحن أصلي تايب سي' })).toBe(false);
    expect(isDemoOrOrphanProduct({ id: 'real-2', trader_id: '', sku: 'KHL-REAL-B09', title: 'كابل شحن أصلي تايب سي' })).toBe(true);
  });

  it('purges fake demo items from localStorage and invokes Supabase ilike deletes', async () => {
    localStorage.setItem(
      'radar_multi_tenant_products_A23IW2QPEITPWT',
      JSON.stringify([
        { id: 'sp-KHL-101', trader_id: 'A23IW2QPEITPWT', sku: 'KHL-SKU-101', title: 'طقم أول جرايت تركي' },
        { id: 'real-1', trader_id: 'A23IW2QPEITPWT', sku: 'REAL-UAE-001', title: 'مكنسة كهربائية أصلية' },
      ])
    );
    localStorage.setItem(
      'merchant_radar_live_products_v2',
      JSON.stringify([
        { id: 'fake-1', sku: 'DEMO-01', title: 'قلاية هوائية ذكية سعة 5.5 لتر', merchantSynced: true },
        { id: 'real-1', sku: 'REAL-UAE-001', title: 'مكنسة كهربائية أصلية', merchantSynced: true },
      ])
    );

    const ilikeMock = vi.fn().mockResolvedValue({ error: null });
    const mockDb = {
      from: vi.fn(() => ({
        delete: vi.fn(() => ({
          ilike: ilikeMock,
        })),
      })),
    };

    await purgeFakeDemoProductsFromStorageAndDb(mockDb, true);

    const remainingTraderProducts = JSON.parse(
      localStorage.getItem('radar_multi_tenant_products_A23IW2QPEITPWT') || '[]'
    );
    expect(remainingTraderProducts).toHaveLength(1);
    expect(remainingTraderProducts[0].sku).toBe('REAL-UAE-001');

    const remainingLiveProducts = JSON.parse(
      localStorage.getItem('merchant_radar_live_products_v2') || '[]'
    );
    expect(remainingLiveProducts).toHaveLength(1);
    expect(remainingLiveProducts[0].sku).toBe('REAL-UAE-001');

    expect(mockDb.from).toHaveBeenCalledWith('products');
    expect(ilikeMock).toHaveBeenCalledWith('sku', 'KHL-SKU%');
    expect(ilikeMock).toHaveBeenCalledWith('sku', 'DEMO%');
    expect(ilikeMock).toHaveBeenCalledWith('sku', 'TEST%');
    expect(ilikeMock).toHaveBeenCalledWith('title', '%قلاية هوائية ذكية سعة 5.5 لتر%');
  });

  it('returns an empty array from loadStoredLiveProducts & purgeDummyProducts when no real synced items exist', () => {
    expect(loadStoredLiveProducts()).toEqual([]);

    const cleaned = purgeDummyProducts([
      {
        id: 'sp-KHL-101',
        sku: 'KHL-SKU-101',
        title: 'طقم أول جرايت تركي',
        merchantSynced: true,
      } as any,
      {
        id: 'real-b09',
        sku: 'REAL-UAE-55',
        title: 'منتج حقيقي من أمازون الإمارات',
        merchantSynced: true,
      } as any,
    ]);
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0].id).toBe('real-b09');
  });

  it('renders empty state "لا توجد منتجات بعد - اسحب من أمازون" in RealTimePriceComparisonCenter without fallback seed products', () => {
    render(
      <AudioNotificationProvider>
        <RealTimePriceComparisonCenter />
      </AudioNotificationProvider>
    );

    expect(screen.getByText('لا توجد منتجات بعد - اسحب من أمازون')).toBeInTheDocument();
  });
});
