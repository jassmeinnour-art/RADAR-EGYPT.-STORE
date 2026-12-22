// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import http from 'node:http';

describe('Backend /api/amazon/sp-api/pull-products — Real SP-API Pagination & No Mock Fallbacks', () => {
  const originalFetch = globalThis.fetch;
  let server: http.Server | null = null;
  let baseUrl = '';

  beforeEach(async () => {
    process.env.VERCEL = '1';
    const mod = await import('../../server');
    const app = mod.default;
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server!.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  afterEach(async () => {
    globalThis.fetch = originalFetch;
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
      server = null;
    }
  });

  it('returns real LWA error (401, success: false) instead of fake KHL-SKU products when LWA fails for Khaled A23IW2QPEITPWT', async () => {
    globalThis.fetch = vi.fn(async (input: any) => {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.includes('api.amazon.com/auth/o2/token')) {
        return new Response(
          JSON.stringify({
            error: 'invalid_grant',
            error_description: 'The authorization grant is invalid, expired, or revoked',
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    }) as any;

    const res = await originalFetch(`${baseUrl}/api/amazon/sp-api/pull-products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sellerId: 'A23IW2QPEITPWT',
        refreshToken: 'Atzr|ExpiredToken',
        clientId: 'amzn1.application-oa2-client.test',
        clientSecret: 'amzn1.oa2-cs.v1.test',
        marketplaceId: 'A2VIGQ35RCS4UG',
      }),
    });

    const json = await res.json();
    expect(res.status).toBe(400);
    expect(json.success).toBe(false);
    expect(json.error).toBe('invalid_grant');
    expect(json.products).toBeUndefined();
  });

  it('paginates /listings/2021-08-01 across 12 pages and enriches 223 real items via /catalog/2022-04-01/items', async () => {
    const TOTAL_ITEMS = 223;
    const PAGE_SIZE = 20;

    globalThis.fetch = vi.fn(async (input: any) => {
      const url = typeof input === 'string' ? input : input?.url || '';
      if (url.includes('api.amazon.com/auth/o2/token')) {
        return new Response(
          JSON.stringify({ access_token: 'Atza|RealSpApiAccess', token_type: 'bearer', expires_in: 3600 }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/listings/2021-08-01/items/A23IW2QPEITPWT')) {
        const u = new URL(url);
        expect(u.searchParams.get('marketplaceIds')).toBe('A2VIGQ35RCS4UG');
        const pageIdx = Number(u.searchParams.get('pageToken') || '0');
        const start = pageIdx * PAGE_SIZE;
        const end = Math.min(start + PAGE_SIZE, TOTAL_ITEMS);
        const items = [];
        for (let i = start; i < end; i++) {
          const num = String(i + 1).padStart(3, '0');
          items.push({
            sku: `REAL-UAE-${num}`,
            summaries: [
              {
                marketplaceId: 'A2VIGQ35RCS4UG',
                asin: `B09UAE0${num}`,
                itemName: `منتج أمازون حقيقي رقم ${num}`,
                status: ['BUYABLE'],
              },
            ],
            offers: [
              {
                marketplaceId: 'A2VIGQ35RCS4UG',
                offerType: 'B2C',
                price: { amount: 150 + i, currencyCode: 'AED' },
              },
            ],
            fulfillmentAvailability: [{ quantity: 10 + (i % 5) }],
          });
        }
        const nextToken = end < TOTAL_ITEMS ? String(pageIdx + 1) : undefined;
        return new Response(
          JSON.stringify({ items, pagination: nextToken ? { nextToken } : {} }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url.includes('/catalog/2022-04-01/items')) {
        const u = new URL(url);
        const identifiers = (u.searchParams.get('identifiers') || '').split(',').filter(Boolean);
        const items = identifiers.map((asin) => ({
          asin,
          summaries: [{ marketplaceId: 'A2VIGQ35RCS4UG', brand: 'RealBrand' }],
          images: [{ images: [{ link: `https://m.media-amazon.com/images/I/${asin}.jpg` }] }],
        }));
        return new Response(JSON.stringify({ items }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    }) as any;

    const res = await originalFetch(`${baseUrl}/api/amazon/sp-api/pull-products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sellerId: 'A23IW2QPEITPWT',
        refreshToken: 'Atzr|RealKhaledToken',
        clientId: 'amzn1.application-oa2-client.test',
        clientSecret: 'amzn1.oa2-cs.v1.test',
        marketplaceId: 'A2VIGQ35RCS4UG',
      }),
    });

    const json = await res.json();
    expect(res.status).toBe(200);
    expect(json.success).toBe(true);
    expect(json.total).toBe(223);
    expect(json.products).toHaveLength(223);
    expect(json.products[0]).toEqual(
      expect.objectContaining({
        sku: 'REAL-UAE-001',
        asin: 'B09UAE0001',
        title: 'منتج أمازون حقيقي رقم 001',
        price: 150,
        stock: 10,
        image_url: 'https://m.media-amazon.com/images/I/B09UAE0001.jpg',
      })
    );
    expect(json.products[222].sku).toBe('REAL-UAE-223');
  });
});
