import React, { useState, useEffect } from 'react';
import { 
  ArrowRight, 
  BarChart3, 
  RefreshCw, 
  TrendingUp, 
  ShoppingBag, 
  Calendar, 
  Package, 
  CheckCircle2, 
  ArrowUpRight,
  Activity
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { navigate } from '../../utils/navigation';

export const FounderTrendsPage: React.FC = () => {
  const [invoices, setInvoices] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [timeframe, setTimeframe] = useState<'all' | '30d' | '7d'>('all');

  const fetchRealTrends = async () => {
    setIsLoading(true);
    try {
      const [invRes, prodRes] = await Promise.all([
        supabase.from('invoices').select('*'),
        supabase.from('products').select('*')
      ]);

      setInvoices(Array.isArray(invRes.data) ? invRes.data : []);
      setProducts(Array.isArray(prodRes.data) ? prodRes.data : []);
    } catch (err) {
      console.warn('[FounderTrendsPage] Error loading data from Supabase:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchRealTrends();
  }, []);

  const totalRevenue = invoices.reduce((sum, inv) => sum + Number(inv.amount || inv.total_amount || 0), 0);
  const totalOrders = invoices.length;
  const avgOrderValue = totalOrders > 0 ? Math.round(totalRevenue / totalOrders) : 0;

  // Platform breakdown
  const platformCounts: Record<string, { count: number; revenue: number }> = {
    'أمازون مصر': { count: 0, revenue: 0 },
    'نون مصر': { count: 0, revenue: 0 },
    'جوميا مصر': { count: 0, revenue: 0 }
  };

  products.forEach((p: any) => {
    const plat = (p.platform || '').toLowerCase();
    const price = Number(p.price || p.current_price || 0);
    if (plat.includes('noon')) {
      platformCounts['نون مصر'].count++;
      platformCounts['نون مصر'].revenue += price;
    } else if (plat.includes('jumia')) {
      platformCounts['جوميا مصر'].count++;
      platformCounts['جوميا مصر'].revenue += price;
    } else {
      platformCounts['أمازون مصر'].count++;
      platformCounts['أمازون مصر'].revenue += price;
    }
  });

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 font-['Cairo',sans-serif] text-slate-100" dir="rtl">
      
      {/* Top Header */}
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
            <BarChart3 className="w-8 h-8 text-sky-400" />
            <span>اتجاهات المبيعات الحية (Live Sales Trends)</span>
          </h1>
          <p className="text-slate-400 text-xs sm:text-sm mt-1">
            متابعة حركة المبيعات وتوزيع المنتجات والطلبات عبر المنصات المستخرجة من Supabase.
          </p>
        </div>

        <button
          type="button"
          onClick={fetchRealTrends}
          disabled={isLoading}
          className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 text-xs font-bold flex items-center gap-2 cursor-pointer transition disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 text-amber-400 ${isLoading ? 'animate-spin' : ''}`} />
          <span>تحديث الاتجاهات</span>
        </button>
      </div>

      {/* KPI Stats Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
        <div className="bg-slate-900/90 border border-slate-800 p-5 rounded-2xl">
          <div className="text-slate-400 text-xs font-bold mb-1 flex items-center justify-between">
            <span>إجمالي المبيعات المحققة</span>
            <TrendingUp className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-black text-emerald-400 font-mono">
            {totalRevenue.toLocaleString()} ج.م
          </div>
          <div className="text-[11px] text-slate-500 mt-1">من واقع فواتير النظام</div>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 p-5 rounded-2xl">
          <div className="text-slate-400 text-xs font-bold mb-1 flex items-center justify-between">
            <span>عدد الطلبات المنجزة</span>
            <ShoppingBag className="w-4 h-4 text-sky-400" />
          </div>
          <div className="text-2xl font-black text-white font-mono">
            {totalOrders} طلب
          </div>
          <div className="text-[11px] text-slate-500 mt-1">متوسط الطلب: {avgOrderValue.toLocaleString()} ج.م</div>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 p-5 rounded-2xl">
          <div className="text-slate-400 text-xs font-bold mb-1 flex items-center justify-between">
            <span>المنتجات النشطة في السوق</span>
            <Package className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-black text-amber-400 font-mono">
            {products.length} منتج
          </div>
          <div className="text-[11px] text-slate-500 mt-1">تتم مراقبة حركتها يومياً</div>
        </div>
      </div>

      {/* Platform Distribution Row */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 mb-8 space-y-4">
        <h3 className="text-base font-black text-white flex items-center gap-2">
          <Activity className="w-5 h-5 text-amber-400" />
          <span>توزيع المنتجات والمبيعات حسب المنصة</span>
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          {Object.entries(platformCounts).map(([name, data]) => (
            <div key={name} className="p-5 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-bold text-white text-sm">{name}</span>
                <span className="text-xs font-mono font-bold text-amber-400">{data.count} منتج</span>
              </div>
              <div className="w-full bg-slate-900 rounded-full h-2 overflow-hidden">
                <div 
                  className="bg-amber-500 h-full rounded-full transition-all duration-500" 
                  style={{ width: `${products.length > 0 ? (data.count / products.length) * 100 : 0}%` }}
                />
              </div>
              <div className="text-[11px] text-slate-400 flex justify-between">
                <span>إجمالي القيمة التقديرية:</span>
                <span className="font-mono font-bold text-slate-200">{data.revenue.toLocaleString()} ج.م</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Top Products In Trends */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 space-y-4">
        <h3 className="text-base font-black text-white flex items-center justify-between">
          <span>قائمة المنتجات ومؤشرات التسعير الحية</span>
          <span className="text-xs text-slate-400 font-mono">{products.length} منتج</span>
        </h3>

        {isLoading ? (
          <div className="p-8 text-center text-slate-400 text-xs">جاري تحميل بيانات المبيعات والمنتجات...</div>
        ) : products.length === 0 ? (
          <div className="p-8 text-center bg-slate-950/60 rounded-2xl border border-slate-800 text-slate-400 text-xs space-y-2">
            <CheckCircle2 className="w-6 h-6 text-sky-400 mx-auto" />
            <p className="text-sm font-black text-white">لا توجد بيانات حالياً</p>
            <p>لا توجد بيانات مبيعات أو منتجات مسجلة في قاعدة البيانات حتى الآن.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {products.slice(0, 12).map((prod: any) => (
              <div key={prod.id} className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2 hover:border-amber-500/40 transition">
                <div className="flex items-start justify-between gap-2">
                  <h4 className="text-xs font-bold text-white truncate flex-1" title={prod.name || prod.title}>
                    {prod.name || prod.title || 'منتج غير مسمى'}
                  </h4>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-900 text-slate-400 border border-slate-800 shrink-0">
                    {prod.platform || 'أمازون'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs pt-1 border-t border-slate-800/80">
                  <span className="text-slate-400">السعر الحالي:</span>
                  <span className="font-mono font-bold text-emerald-400">{(prod.price || 0).toLocaleString()} ج.م</span>
                </div>
                {prod.sku && (
                  <div className="text-[10px] font-mono text-slate-500">SKU: {prod.sku}</div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

    </div>
  );
};

export default FounderTrendsPage;
