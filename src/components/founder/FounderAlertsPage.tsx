import React, { useState, useEffect } from 'react';
import { 
  ArrowRight, 
  BellRing, 
  RefreshCw, 
  Search, 
  AlertTriangle, 
  TrendingDown, 
  ShieldAlert, 
  ExternalLink,
  CheckCircle2,
  DollarSign
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { navigate } from '../../utils/navigation';

interface PriceAlertItem {
  id: string;
  productId: string;
  productName: string;
  sku?: string;
  platform: string;
  myPrice: number;
  competitorPrice: number;
  competitorName: string;
  difference: number;
  percentageDiff: number;
  alertType: 'price_drop' | 'buybox_lost' | 'competitor_cheaper';
  updatedAt: string;
}

export const FounderAlertsPage: React.FC = () => {
  const [alerts, setAlerts] = useState<PriceAlertItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedFilter, setSelectedFilter] = useState<'all' | 'price_drop' | 'buybox_lost'>('all');

  const fetchRealAlerts = async () => {
    setIsLoading(true);
    try {
      const [prodRes, compRes] = await Promise.all([
        supabase.from('products').select('*'),
        supabase.from('competitor_prices').select('*')
      ]);

      const products = Array.isArray(prodRes.data) ? prodRes.data : [];
      const compPrices = Array.isArray(compRes.data) ? compRes.data : [];

      const detectedAlerts: PriceAlertItem[] = [];

      products.forEach((p: any) => {
        const myPrice = Number(p.price || p.current_price || 0);
        if (myPrice <= 0) return;

        // Match competitor prices for this product
        const comps = compPrices.filter((c: any) => 
          String(c.product_id) === String(p.id) || 
          (c.sku && p.sku && String(c.sku).trim() === String(p.sku).trim())
        );

        comps.forEach((c: any) => {
          const compPrice = Number(c.price || c.competitor_price || 0);
          if (compPrice > 0 && compPrice < myPrice) {
            const diff = myPrice - compPrice;
            const pct = Math.round((diff / myPrice) * 100);
            detectedAlerts.push({
              id: `alert-${p.id}-${c.id || Math.random().toString(36).slice(2, 6)}`,
              productId: p.id,
              productName: p.name || p.title || p.product_name || 'منتج بدون اسم',
              sku: p.sku || p.asin || undefined,
              platform: c.platform || p.platform || 'أمازون مصر',
              myPrice,
              competitorPrice: compPrice,
              competitorName: c.competitor_name || c.merchant_name || 'منافس في السوق',
              difference: diff,
              percentageDiff: pct,
              alertType: pct >= 10 ? 'price_drop' : 'buybox_lost',
              updatedAt: c.created_at || c.updated_at || new Date().toISOString()
            });
          }
        });
      });

      setAlerts(detectedAlerts);
    } catch (err) {
      console.warn('[FounderAlertsPage] Error loading alerts from Supabase:', err);
      setAlerts([]);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchRealAlerts();
  }, []);

  const filteredAlerts = alerts.filter(a => {
    const matchesSearch = 
      a.productName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (a.sku && a.sku.toLowerCase().includes(searchQuery.toLowerCase())) ||
      a.competitorName.toLowerCase().includes(searchQuery.toLowerCase());
    
    if (!matchesSearch) return false;
    if (selectedFilter === 'all') return true;
    return a.alertType === selectedFilter;
  });

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 font-['Cairo',sans-serif] text-slate-100" dir="rtl">
      
      {/* Top Header Bar */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-8">
        <div>
          <button
            type="button"
            onClick={() => navigate('/founder')}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 hover:border-amber-500/40 text-amber-400 hover:text-amber-300 text-xs font-bold transition mb-3 cursor-pointer"
          >
            <ArrowRight className="w-4 h-4" />
            <span>العودة إلى لوحة تحكم المؤسس</span>
          </button>
          
          <h1 className="text-2xl sm:text-3xl font-black text-amber-400 flex items-center gap-3">
            <BellRing className="w-8 h-8 text-rose-500" />
            <span>نظام تنبيهات الأسعار الذكي (المؤسس)</span>
          </h1>
          <p className="text-slate-400 text-xs sm:text-sm mt-1">
            متابعة حية لتغيرات أسعار المنافسين وحالات انخفاض الأسعار وفقدان الـ Buy Box المسجلة في Supabase.
          </p>
        </div>

        <button
          type="button"
          onClick={fetchRealAlerts}
          disabled={isLoading}
          className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 text-xs font-bold flex items-center gap-2 cursor-pointer transition disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 text-amber-400 ${isLoading ? 'animate-spin' : ''}`} />
          <span>تحديث التنبيهات</span>
        </button>
      </div>

      {/* KPI Stats Row */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
        <div className="bg-slate-900/90 border border-slate-800 p-5 rounded-2xl">
          <div className="text-slate-400 text-xs font-bold mb-1 flex items-center justify-between">
            <span>إجمالي التنبيهات النشطة</span>
            <AlertTriangle className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-black text-white">{alerts.length} تنبيه</div>
          <div className="text-[11px] text-slate-500 mt-1">محسوبة من جداول Supabase</div>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 p-5 rounded-2xl">
          <div className="text-slate-400 text-xs font-bold mb-1 flex items-center justify-between">
            <span>تنبيهات انخفاض حاد (10%+)</span>
            <TrendingDown className="w-4 h-4 text-rose-400" />
          </div>
          <div className="text-2xl font-black text-rose-400">
            {alerts.filter(a => a.percentageDiff >= 10).length} تنبيه حرج
          </div>
          <div className="text-[11px] text-slate-500 mt-1">تتطلب مراجعة فورية للسعر</div>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 p-5 rounded-2xl">
          <div className="text-slate-400 text-xs font-bold mb-1 flex items-center justify-between">
            <span>منافسون أرخص في السوق</span>
            <ShieldAlert className="w-4 h-4 text-sky-400" />
          </div>
          <div className="text-2xl font-black text-sky-400">
            {new Set(alerts.map(a => a.competitorName)).size} منافس
          </div>
          <div className="text-[11px] text-slate-500 mt-1">عبر منصات أمازون ونون</div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mb-6">
        <div className="flex items-center gap-2 overflow-x-auto w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setSelectedFilter('all')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              selectedFilter === 'all' ? 'bg-amber-500 text-slate-950 font-black' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            الكل ({alerts.length})
          </button>
          <button
            type="button"
            onClick={() => setSelectedFilter('price_drop')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              selectedFilter === 'price_drop' ? 'bg-amber-500 text-slate-950 font-black' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            انخفاض السعر 10%+
          </button>
          <button
            type="button"
            onClick={() => setSelectedFilter('buybox_lost')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              selectedFilter === 'buybox_lost' ? 'bg-amber-500 text-slate-950 font-black' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            تهديد الـ Buy Box
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="بحث بالمنتج أو المنافس أو SKU..."
            className="w-full pr-10 pl-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 outline-none focus:border-amber-500"
          />
        </div>
      </div>

      {/* Alerts Content */}
      {isLoading ? (
        <div className="p-12 text-center bg-slate-900/60 rounded-3xl border border-slate-800">
          <RefreshCw className="w-8 h-8 text-amber-400 animate-spin mx-auto mb-3" />
          <p className="text-sm font-bold text-slate-300">جاري فحص تنبيهات الأسعار من قاعدة البيانات...</p>
        </div>
      ) : filteredAlerts.length === 0 ? (
        <div className="p-12 text-center bg-slate-900/60 rounded-3xl border border-slate-800 space-y-3">
          <div className="w-16 h-16 rounded-2xl bg-slate-800 flex items-center justify-center mx-auto text-amber-400">
            <CheckCircle2 className="w-8 h-8" />
          </div>
          <h3 className="text-base font-black text-white">لا توجد بيانات حالياً</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            لا توجد تنبيهات أسعار أو تخفيضات منافسين مسجلة في Supabase حالياً.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredAlerts.map((item) => (
            <div
              key={item.id}
              className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 hover:border-amber-500/40 transition-all space-y-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <span className="px-2 py-0.5 rounded text-[10px] font-black bg-rose-500/15 text-rose-400 border border-rose-500/30">
                    أرخص منك بـ {item.difference.toLocaleString()} ج.م ({item.percentageDiff}%)
                  </span>
                  <h4 className="text-sm font-black text-white truncate" title={item.productName}>
                    {item.productName}
                  </h4>
                  {item.sku && (
                    <div className="text-[11px] font-mono text-slate-400">SKU / ASIN: {item.sku}</div>
                  )}
                </div>

                <div className="text-left shrink-0">
                  <div className="text-[10px] text-slate-400">سعرك الحالي:</div>
                  <div className="text-sm font-mono font-bold text-white">{item.myPrice.toLocaleString()} ج.م</div>
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-950/80 border border-slate-800 flex items-center justify-between text-xs">
                <div className="flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-rose-400 animate-pulse" />
                  <span className="text-slate-300 font-bold">{item.competitorName}</span>
                </div>
                <div className="text-rose-400 font-mono font-black text-sm">
                  {item.competitorPrice.toLocaleString()} ج.م
                </div>
              </div>

              <div className="flex items-center justify-between pt-2 border-t border-slate-800/80 text-[11px] text-slate-400">
                <span>المنصة: <strong className="text-slate-200">{item.platform}</strong></span>
                <span className="font-mono text-slate-500">{new Date(item.updatedAt).toLocaleDateString('ar-EG')}</span>
              </div>
            </div>
          ))}
        </div>
      )}

    </div>
  );
};

export default FounderAlertsPage;
