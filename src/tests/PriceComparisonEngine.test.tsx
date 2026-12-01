import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import PriceComparisonEngine, {
  buildMonthlyPriceTrendSeries,
  buildPriceTrendProjection,
  buildDirectComparisonChartData,
} from '../components/PriceComparisonEngine';
import { analyze30DayPricingPatterns } from '../components/D3PriceTrendChart';
import { AUTO_PRICING_PRODUCTS_STORAGE_KEY } from '../data/autoPricingEngineData';
import type { AutoPricingProductItem } from '../types/autoPricing';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactElement }) => (
      <div data-testid="recharts-responsive-wrapper" style={{ width: 800, height: 300 }}>
        {React.isValidElement(children)
          ? React.cloneElement(children as React.ReactElement<any>, { width: 800, height: 300 })
          : children}
      </div>
    ),
  };
});

const TEST_REAL_PRODUCTS: AutoPricingProductItem[] = [
  {
    productId: 'real-test-1',
    title: 'منتج اختبار فعلي أول',
    category: 'إلكترونيات',
    sku: 'REAL-SKU-101',
    imageUrl: '',
    costPrice: 450,
    currentPrice: 699,
    lowestCompetitorPrice: 675,
    lowestCompetitorName: 'بائع حقيقي أ',
    lowestCompetitorPlatform: 'amazon_eg',
    competitorInStock: true,
    assignedRuleId: null,
    autoPricingEnabled: false,
    customFloorPrice: 500,
    customCeilingPrice: 900,
    lastRepricedAt: '2026-11-21T10:00:00Z',
    lastRepriceStatus: 'optimal',
    todayRepriceCount: 0,
  },
  {
    productId: 'real-test-2',
    title: 'منتج اختبار فعلي ثاني',
    category: 'ملحقات',
    sku: 'REAL-SKU-202',
    imageUrl: '',
    costPrice: 280,
    currentPrice: 420,
    lowestCompetitorPrice: 460,
    lowestCompetitorName: 'بائع حقيقي ب',
    lowestCompetitorPlatform: 'noon_eg',
    competitorInStock: true,
    assignedRuleId: null,
    autoPricingEnabled: false,
    customFloorPrice: 310,
    customCeilingPrice: 550,
    lastRepricedAt: '2026-11-21T10:00:00Z',
    lastRepriceStatus: 'optimal',
    todayRepriceCount: 0,
  },
  {
    productId: 'real-test-3',
    title: 'منتج اختبار فعلي ثالث',
    category: 'أجهزة',
    sku: 'REAL-SKU-303',
    imageUrl: '',
    costPrice: 700,
    currentPrice: 1150,
    lowestCompetitorPrice: 1150,
    lowestCompetitorName: 'بائع حقيقي ج',
    lowestCompetitorPlatform: 'amazon_eg',
    competitorInStock: true,
    assignedRuleId: null,
    autoPricingEnabled: false,
    customFloorPrice: 770,
    customCeilingPrice: 1400,
    lastRepricedAt: '2026-11-21T10:00:00Z',
    lastRepriceStatus: 'optimal',
    todayRepriceCount: 0,
  },
];

function seedUserCsvProducts(items: AutoPricingProductItem[] = TEST_REAL_PRODUCTS) {
  localStorage.setItem(AUTO_PRICING_PRODUCTS_STORAGE_KEY, JSON.stringify(items));
}

describe('PriceComparisonEngine interactive Recharts monthly trend chart and dummy-data removal', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('shows empty state with no dummy products, no fake competitor prices, and no 0 KPIs when no real products exist', async () => {
    render(<PriceComparisonEngine />);

    const emptyState = await screen.findByTestId('competitors-empty-state');
    expect(emptyState.textContent).toContain('لا توجد منتجات حقيقية حالياً');
    expect(emptyState.textContent).toContain('ارفع ملف أو اسحب من SP-API');

    const bodyText = document.body.textContent || '';
    expect(bodyText).not.toContain('EAR-PRO-01');
    expect(bodyText).not.toContain('CHG-65W-BLK');
    expect(bodyText).not.toContain('CHE-83W-BLK');
    expect(bodyText).not.toContain('SWT-FIT-PRO');
    expect(bodyText).not.toContain('BAG-USB-NVY');
    expect(bodyText).not.toContain('إجمالي المنتجات المقارنة');
  });

  it('strips legacy dummy SKUs even if previously cached in localStorage', async () => {
    localStorage.setItem(
      AUTO_PRICING_PRODUCTS_STORAGE_KEY,
      JSON.stringify([
        { productId: 'prod-001', sku: 'EAR-PRO-01', title: 'وهمي 1', currentPrice: 550, lowestCompetitorPrice: 500, costPrice: 320 },
        { productId: 'prod-002', sku: 'CHG-65W-BLK', title: 'وهمي 2', currentPrice: 320, lowestCompetitorPrice: 340, costPrice: 180 },
        { productId: 'prod-003', sku: 'SWT-FIT-PRO', title: 'وهمي 3', currentPrice: 980, lowestCompetitorPrice: 920, costPrice: 600 },
        { productId: 'prod-004', sku: 'BAG-USB-NVY', title: 'وهمي 4', currentPrice: 410, lowestCompetitorPrice: 410, costPrice: 220 },
      ])
    );

    render(<PriceComparisonEngine />);

    const emptyState = await screen.findByTestId('competitors-empty-state');
    expect(emptyState.textContent).toContain('لا توجد منتجات حقيقية حالياً');
    expect(localStorage.getItem(AUTO_PRICING_PRODUCTS_STORAGE_KEY)).toBeNull();
  });

  it('parses uploaded CSV without fabricating random competitor prices or displaying 0 as competitor price', async () => {
    const { container } = render(<PriceComparisonEngine />);
    await screen.findByTestId('competitors-empty-state');

    const csvText = [
      'sku,title,merchant_price',
      'USER-CSV-99,منتج مستورد بدون منافس,780',
    ].join('\n');

    const fileInput = container.querySelector('input[type="file"]') as HTMLInputElement;
    expect(fileInput).toBeTruthy();

    const csvFile = new File([csvText], 'my_products.csv', { type: 'text/csv' });
    fireEvent.change(fileInput, { target: { files: [csvFile] } });

    await waitFor(() => {
      expect(screen.getAllByText('منتج مستورد بدون منافس').length).toBeGreaterThan(0);
    });

    expect(screen.getAllByText(/لم يُرصد منافس بعد/).length).toBeGreaterThan(0);
    expect(screen.getByText('بانتظار سعر المنافس')).toBeTruthy();
  });

  it('builds a 30-day deterministic series anchored to live prices and saved history overrides', () => {
    const refDate = new Date('2026-11-21T12:00:00Z');
    const savedHistory = {
      'rec-1': {
        key: 'rec-1',
        traderId: 't1',
        productId: 'real-test-1',
        sku: 'REAL-SKU-101',
        title: 'منتج اختبار',
        platform: 'noon_eg',
        lastPrice: 550,
        minHistoricalPrice: 510,
        maxHistoricalPrice: 590,
        updatedAt: '2026-11-20T10:00:00Z',
        history: [{ price: 525, recordedAt: '2026-11-19T09:00:00Z' }],
      },
    };

    const series30 = buildMonthlyPriceTrendSeries(
      {
        id: 'real-test-1',
        sku: 'REAL-SKU-101',
        merchantPrice: 550,
        competitorPrice: 510,
        costPrice: 320,
      },
      30,
      savedHistory,
      refDate
    );

    expect(series30).toHaveLength(30);
    const lastPoint = series30[series30.length - 1];
    expect(lastPoint.dateKey).toBe('2026-11-21');
    expect(lastPoint.merchantPrice).toBe(550);
    expect(lastPoint.competitorPrice).toBe(510);
    expect(lastPoint.priceGap).toBe(40);

    const overridePoint = series30.find((p) => p.dateKey === '2026-11-19');
    expect(overridePoint?.merchantPrice).toBe(525);

    const series7 = buildMonthlyPriceTrendSeries(
      {
        id: 'real-test-1',
        sku: 'REAL-SKU-101',
        merchantPrice: 550,
        competitorPrice: 510,
        costPrice: 320,
      },
      7,
      savedHistory,
      refDate
    );
    expect(series7).toHaveLength(7);
  });

  it('computes statistical linear regression trend projections anchored at the latest actual price', () => {
    const mockHistory = [
      { dateKey: '2026-11-15', dateLabel: '15/11', fullDate: '15 نوف 2026', merchantPrice: 100, competitorPrice: 110, costPrice: 70, priceGap: -10 },
      { dateKey: '2026-11-16', dateLabel: '16/11', fullDate: '16 نوف 2026', merchantPrice: 110, competitorPrice: 112, costPrice: 70, priceGap: -2 },
      { dateKey: '2026-11-17', dateLabel: '17/11', fullDate: '17 نوف 2026', merchantPrice: 120, competitorPrice: 114, costPrice: 70, priceGap: 6 },
      { dateKey: '2026-11-18', dateLabel: '18/11', fullDate: '18 نوف 2026', merchantPrice: 130, competitorPrice: 116, costPrice: 70, priceGap: 14 },
    ];

    const projection = buildPriceTrendProjection(mockHistory, 7, 70);
    expect(projection.series).toHaveLength(11);
    expect(projection.slopePerDay).toBe(10);
    expect(projection.trendDirection).toBe('up');
    expect(projection.projectedEndMerchantPrice).toBe(200);
    expect(projection.rSquared).toBe(1);

    const anchor = projection.series[3];
    expect(anchor.isProjected).toBe(false);
    expect(anchor.merchantPrice).toBe(130);
    expect(anchor.projectedMerchantPrice).toBe(130);

    const futureFirst = projection.series[4];
    expect(futureFirst.isProjected).toBe(true);
    expect(futureFirst.merchantPrice).toBeNull();
    expect(futureFirst.projectedMerchantPrice).toBe(140);
    expect(futureFirst.dateKey).toBe('2026-11-19');
  });

  it('merges two or more products into unified Recharts direct comparison series', () => {
    const refDate = new Date('2026-11-21T12:00:00Z');
    const items = TEST_REAL_PRODUCTS.map((p) => ({
      id: p.productId,
      sku: p.sku,
      title: p.title,
      merchantPrice: p.currentPrice,
      competitorPrice: p.lowestCompetitorPrice,
      costPrice: p.costPrice,
    }));

    const merchantResult = buildDirectComparisonChartData(items, 14, 'merchant', {}, refDate);
    expect(merchantResult.chartData).toHaveLength(14);
    expect(merchantResult.seriesMeta).toHaveLength(3);

    const lastMerchantPoint = merchantResult.chartData[merchantResult.chartData.length - 1];
    expect(lastMerchantPoint[items[0].sku]).toBe(Math.round(items[0].merchantPrice));
    expect(lastMerchantPoint[items[1].sku]).toBe(Math.round(items[1].merchantPrice));
    expect(lastMerchantPoint[items[2].sku]).toBe(Math.round(items[2].merchantPrice));

    const competitorResult = buildDirectComparisonChartData(items, 7, 'competitor', {}, refDate);
    expect(competitorResult.chartData).toHaveLength(7);
    const lastCompPoint = competitorResult.chartData[competitorResult.chartData.length - 1];
    expect(lastCompPoint[items[0].sku]).toBe(Math.round(items[0].competitorPrice));
  });

  it('renders the Recharts monthly trend chart and switches product on dropdown or table row click', async () => {
    seedUserCsvProducts();
    render(<PriceComparisonEngine />);

    const chartRegion = await screen.findByRole('region', {
      name: 'مخطط اتجاهات تغير السعر خلال الشهر الماضي',
    });
    expect(chartRegion).toBeTruthy();
    expect(screen.getByTestId('recharts-responsive-wrapper')).toBeTruthy();
    expect(chartRegion.querySelector('.recharts-wrapper')).toBeTruthy();

    const first = TEST_REAL_PRODUCTS[0];
    const second = TEST_REAL_PRODUCTS[1];

    const selector = screen.getByLabelText('اختر المنتج لعرض اتجاه السعر') as HTMLSelectElement;
    expect(selector.value).toBe(first.sku);

    fireEvent.click(screen.getByText(second.title));
    expect(selector.value).toBe(second.sku);
    expect(chartRegion.textContent).toContain(`SKU: ${second.sku}`);

    fireEvent.change(selector, { target: { value: first.sku } });
    expect(selector.value).toBe(first.sku);
    expect(chartRegion.textContent).toContain(`SKU: ${first.sku}`);
  });

  it('supports interactive timeframe buttons, trend projection toggle, and series visibility toggles', async () => {
    seedUserCsvProducts();
    render(<PriceComparisonEngine />);

    const chartRegion = await screen.findByRole('region', {
      name: 'مخطط اتجاهات تغير السعر خلال الشهر الماضي',
    });

    expect(screen.getByTestId('trend-projection-summary')).toBeTruthy();
    const projectionToggle = screen.getByRole('button', { name: /التوقع المستقبلي/ });
    expect(projectionToggle.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: '+14 يوم' }));
    expect(screen.getByTestId('trend-projection-summary').textContent).toContain('14 أيام');

    fireEvent.click(projectionToggle);
    expect(projectionToggle.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByTestId('trend-projection-summary')).toBeNull();

    fireEvent.click(projectionToggle);
    expect(screen.getByTestId('trend-projection-summary')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '14 يوم' }));
    expect(screen.getByRole('button', { name: '14 يوم' }).className).toContain('bg-amber-500');

    fireEvent.click(screen.getByRole('button', { name: '7 أيام' }));
    expect(screen.getByRole('button', { name: '7 أيام' }).className).toContain('bg-amber-500');

    const merchantToggle = screen.getByRole('button', { name: 'سعرك' });
    const competitorToggle = screen.getByRole('button', { name: 'أرخص منافس' });

    expect(merchantToggle.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(merchantToggle);
    expect(merchantToggle.getAttribute('aria-pressed')).toBe('false');

    expect(competitorToggle.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(competitorToggle);
    expect(competitorToggle.getAttribute('aria-pressed')).toBe('false');

    expect(chartRegion).toBeTruthy();
  });

  it('supports Direct Comparison mode for selecting 2+ products and merging them in one Recharts chart', async () => {
    seedUserCsvProducts();
    render(<PriceComparisonEngine />);

    const directBtn = await screen.findByRole('button', { name: /المقارنة المباشرة/ });
    fireEvent.click(directBtn);

    expect(directBtn.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('direct-comparison-panel')).toBeTruthy();
    expect(screen.getByTestId('direct-comparison-chart')).toBeTruthy();
    expect(screen.getByTestId('direct-comparison-summary')).toBeTruthy();

    const selectorGroup = screen.getByTestId('direct-comparison-selector');
    const productButtons = Array.from(selectorGroup.querySelectorAll('button'));
    expect(productButtons.length).toBe(TEST_REAL_PRODUCTS.length);

    expect(productButtons[0].getAttribute('aria-pressed')).toBe('true');
    expect(productButtons[1].getAttribute('aria-pressed')).toBe('true');
    expect(productButtons[2].getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(productButtons[2]);
    expect(productButtons[2].getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('direct-comparison-summary').children.length).toBe(3);

    const competitorMetricBtn = screen.getByRole('button', { name: 'مقارنة المنافس' });
    fireEvent.click(competitorMetricBtn);
    expect(competitorMetricBtn.getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(productButtons[0]);
    fireEvent.click(productButtons[1]);
    expect(screen.getByTestId('direct-comparison-empty')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'اختيار أول منتجين تلقائياً' }));
    expect(screen.getByTestId('direct-comparison-chart')).toBeTruthy();
  });

  it('detects 30-day pricing patterns accurately via analyze30DayPricingPatterns', () => {
    const uptrendPoints = Array.from({ length: 30 }, (_, idx) => ({
      dateKey: `2026-10-${String(idx + 1).padStart(2, '0')}`,
      dateLabel: `${String(idx + 1).padStart(2, '0')}/10`,
      fullDate: `${idx + 1} أكت 2026`,
      merchantPrice: 1000 + idx * 10,
      competitorPrice: 990 + idx * 8,
      costPrice: 800,
      priceGap: 10 + idx * 2,
    }));

    const upAnalysis = analyze30DayPricingPatterns(uptrendPoints, 'ج.م');
    expect(upAnalysis.patternType).toBe('uptrend');
    expect(upAnalysis.minPoint?.merchantPrice).toBe(1000);
    expect(upAnalysis.maxPoint?.merchantPrice).toBe(1290);
    expect(upAnalysis.movingAvgSeries).toHaveLength(30);
    expect(upAnalysis.netChangePercent).toBeGreaterThan(20);
  });

  it('renders the D3 30-day historical price trend chart, updates on product selection, and toggles D3 overlay layers', async () => {
    seedUserCsvProducts();
    render(<PriceComparisonEngine />);

    const d3Section = await screen.findByTestId('d3-historical-trend-section');
    const d3Svg = screen.getByTestId('d3-price-trend-svg');
    expect(d3Section).toBeTruthy();
    expect(d3Svg.querySelector('.d3-merchant-line')).toBeTruthy();
    expect(d3Svg.querySelector('.d3-ma7-line')).toBeTruthy();
    expect(d3Svg.querySelector('.d3-competitor-line')).toBeTruthy();
    expect(d3Svg.querySelector('.d3-x-axis')).toBeTruthy();
    expect(d3Svg.querySelector('.d3-y-axis')).toBeTruthy();
    expect(screen.getByTestId('d3-pattern-classification')).toBeTruthy();
    expect(screen.getByTestId('d3-pattern-insight')).toBeTruthy();

    const second = TEST_REAL_PRODUCTS[1];
    fireEvent.click(screen.getByText(second.title));
    expect(d3Section.textContent).toContain(`SKU: ${second.sku}`);

    const maToggle = screen.getByRole('button', { name: 'متوسط متحرك 7 أيام' });
    expect(maToggle.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(maToggle);
    expect(maToggle.getAttribute('aria-pressed')).toBe('false');
    expect(d3Svg.querySelector('.d3-ma7-line')).toBeNull();

    const compToggle = screen.getByRole('button', { name: 'مسار المنافس' });
    expect(compToggle.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(compToggle);
    expect(compToggle.getAttribute('aria-pressed')).toBe('false');
    expect(d3Svg.querySelector('.d3-competitor-line')).toBeNull();
  });
});
