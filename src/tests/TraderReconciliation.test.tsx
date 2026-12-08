import React from 'react';
import { describe, it, expect, beforeEach } from 'vitest';
import { render, screen, within, waitFor } from '@testing-library/react';
import {
  KHALED_MAHROUS_NAME,
  KHALED_MAHROUS_SELLER_ID,
  purgeKhaledMohamedFromLocalStorage,
  reconcileKhaledMahrousTraderRecords,
  resetTraderReconciliationSessionCache,
} from '../utils/traderReconciliation';
import { SpApiDiagnosticTool } from '../components/SpApiDiagnosticTool';

const FAKE_TEST_NAME = ['خالد', 'محمد'].join(' ');

describe('Khaled Mahrous (A23IW2QPEITPWT) Reconciliation & Fake Trader Cleanup', () => {
  beforeEach(() => {
    resetTraderReconciliationSessionCache();
    localStorage.clear();
  });

  it('renames A23IW2QPEITPWT to خالد محروس in DB, deletes fake trader & linked products, and prevents imposters', async () => {
    const deleteCalls: Array<{ table: string; col: string; val: any }> = [];
    const updateCalls: Array<{ table: string; payload: any; col: string; val: any }> = [];

    const mockDbClient = {
      from: (table: string) => ({
        delete: () => ({
          eq: async (col: string, val: any) => {
            deleteCalls.push({ table, col, val });
            return { data: [], error: null };
          },
        }),
        update: (payload: any) => ({
          eq: async (col: string, val: any) => {
            updateCalls.push({ table, payload, col, val });
            return { data: [], error: null };
          },
        }),
      }),
    };

    localStorage.setItem(
      'radar_multi_tenant_products_fake-khaled-id',
      JSON.stringify([{ id: 'prod-fake-1', trader_id: 'fake-khaled-id', title: 'منتج وهمي' }])
    );

    const inputRows = [
      {
        id: 'real-khaled-id',
        seller_id: KHALED_MAHROUS_SELLER_ID,
        seller_name: FAKE_TEST_NAME,
        refresh_token: 'Atzr|RealKhaledToken',
      },
      {
        id: 'fake-khaled-id',
        seller_id: 'A999FAKE999',
        seller_name: FAKE_TEST_NAME,
      },
      {
        id: 'imposter-id',
        seller_id: 'A888OTHER888',
        seller_name: KHALED_MAHROUS_NAME,
      },
    ];

    const cleaned = reconcileKhaledMahrousTraderRecords(inputRows, mockDbClient);

    // 1. Only real A23IW2QPEITPWT trader and non-imposter other trader remain, fake is removed
    expect(cleaned).toHaveLength(2);
    expect(cleaned[0].id).toBe('real-khaled-id');
    expect(cleaned[0].seller_name).toBe(KHALED_MAHROUS_NAME);
    expect(cleaned[0].seller_id).toBe(KHALED_MAHROUS_SELLER_ID);

    // 2. Other trader cannot appear as خالد محروس or خالد محمد
    expect(cleaned[1].id).toBe('imposter-id');
    expect(cleaned[1].seller_name).not.toBe(KHALED_MAHROUS_NAME);
    expect(cleaned[1].seller_name).not.toContain(FAKE_TEST_NAME);

    // 3 & 4. Wait for async DB update + cascade delete calls (products + traders)
    await waitFor(() => {
      expect(updateCalls).toContainEqual({
        table: 'traders',
        payload: { seller_name: KHALED_MAHROUS_NAME },
        col: 'id',
        val: 'real-khaled-id',
      });
      expect(deleteCalls).toContainEqual({
        table: 'products',
        col: 'trader_id',
        val: 'fake-khaled-id',
      });
      expect(deleteCalls).toContainEqual({
        table: 'traders',
        col: 'id',
        val: 'fake-khaled-id',
      });
    });
    expect(localStorage.getItem('radar_multi_tenant_products_fake-khaled-id')).toBeNull();
  });

  it('purges fake trader & stale cache from localStorage and fixes A23IW2QPEITPWT', () => {
    localStorage.setItem(
      'radar_multi_tenant_traders_user1',
      JSON.stringify([
        { id: 'real-1', seller_id: KHALED_MAHROUS_SELLER_ID, seller_name: FAKE_TEST_NAME },
        { id: 'fake-1', seller_id: 'A_DUMMY_SELLER', seller_name: FAKE_TEST_NAME },
      ])
    );
    localStorage.setItem(
      'radar_multi_tenant_products_fake-1',
      JSON.stringify([{ id: 'p-1', trader_id: 'fake-1' }])
    );
    localStorage.setItem(
      'radar_cache_v1_traders_user1_all',
      JSON.stringify({ data: [{ id: 'fake-1', seller_name: FAKE_TEST_NAME }], timestamp: Date.now() })
    );

    purgeKhaledMohamedFromLocalStorage();

    const stored = JSON.parse(localStorage.getItem('radar_multi_tenant_traders_user1') || '[]');
    expect(stored).toHaveLength(1);
    expect(stored[0].id).toBe('real-1');
    expect(stored[0].seller_name).toBe(KHALED_MAHROUS_NAME);
    expect(localStorage.getItem('radar_multi_tenant_products_fake-1')).toBeNull();
    expect(localStorage.getItem('radar_cache_v1_traders_user1_all')).toBeNull();
  });

  it('renders only خالد محروس (A23IW2QPEITPWT) without duplicates or fake name in SpApiDiagnosticTool selector', () => {
    render(
      <SpApiDiagnosticTool
        traders={[
          {
            id: 'db-khaled-uuid',
            seller_name: FAKE_TEST_NAME,
            seller_id: KHALED_MAHROUS_SELLER_ID,
            refresh_token: 'Atzr|StoredToken',
          },
          {
            id: 'db-fake-uuid',
            seller_name: FAKE_TEST_NAME,
            seller_id: 'A_FAKE_SELLER',
          },
        ]}
      />
    );

    const selectEl = screen.getAllByRole('combobox')[0];
    const options = within(selectEl).getAllByRole('option');
    const optionTexts = options.map((o) => o.textContent || '');

    expect(optionTexts.some((txt) => txt.includes(FAKE_TEST_NAME))).toBe(false);
    const khaledMatches = optionTexts.filter((txt) => txt.includes(KHALED_MAHROUS_SELLER_ID));
    expect(khaledMatches).toHaveLength(1);
    expect(khaledMatches[0]).toContain(KHALED_MAHROUS_NAME);

    const quickBtn = screen.getByTestId('sp-api-diagnose-khaled-button');
    expect(quickBtn).toHaveTextContent(KHALED_MAHROUS_NAME);
    expect(quickBtn).not.toHaveTextContent(FAKE_TEST_NAME);
  });
});
