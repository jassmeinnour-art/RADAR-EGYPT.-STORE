import React, { useEffect, useState } from 'react';
import { TrendingUp, BarChart2, ArrowLeft } from 'lucide-react';
import { supabase } from '../lib/supabase';

export const SalesTrendsWidget: React.FC<{ onClick?: () => void }> = ({ onClick }) => {
  const [totalRevenue, setTotalRevenue] = useState(0);
  const [ordersCount, setOrdersCount] = useState(0);
  const [productsCount, setProductsCount] = useState(0);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const loadTrends = async () => {
      try {
        const [invRes, prodRes] = await Promise.all([
          supabase.from('invoices').select('*'),
          supabase.from('products').select('*'),
        ]);
        if (!active) return;

        const invoices = Array.isArray(invRes.data) ? invRes.data : [];
        const products = Array.isArray(prodRes.data) ? prodRes.data : [];

        const rev = invoices.reduce((sum: number, inv: any) => sum + Number(inv.amount || inv.total_amount || 0), 0);
        setTotalRevenue(rev);
        setOrdersCount(invoices.length);
        setProductsCount(products.length);
      } catch {
        // fallback empty state
      } finally {
        if (active) setIsLoading(false);
      }
    };
    loadTrends();
    return () => {
      active = false;
    };
  }, []);

  const hasData = ordersCount > 0 || productsCount > 0;

  return (
    <div
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={(e) => {
        if (onClick && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onClick();
        }
      }}
      className="p-6 bg-slate-900/90 border border-slate-800 hover:border-amber-500/50 hover:bg-slate-900 rounded-2xl space-y-4 font-['Cairo'] text-right h-full flex flex-col justify-between transition-all cursor-pointer"
      dir="rtl"
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400">
              <BarChart2 className="w-5 h-5" />
            </div>
            <div>
              <h4 className="text-lg font-bold text-white">اتجاهات المبيعات الحية</h4>
              <p className="text-xs text-slate-400">تحليل حركة الطلبات والمبيعات في السوق المصري</p>
            </div>
          </div>
          <ArrowLeft className="w-4 h-4 text-sky-400 shrink-0" />
        </div>

        <div className="p-4 bg-slate-950 border border-slate-800 rounded-xl text-center space-y-1.5">
          {isLoading ? (
            <p className="text-xs text-slate-400">جاري تحميل مؤشرات المبيعات...</p>
          ) : !hasData ? (
            <p className="text-xs text-slate-400 font-bold">لا توجد بيانات حالياً</p>
          ) : (
            <>
              <div className="flex items-center justify-center gap-2 text-xs text-emerald-400 font-mono font-black">
                <TrendingUp className="w-4 h-4" />
                <span>{totalRevenue.toLocaleString()} ج.م ({ordersCount} فاتورة)</span>
              </div>
              <p className="text-[11px] text-slate-400">{productsCount} منتج نشط مسجل في النظام</p>
            </>
          )}
        </div>
      </div>

      <div className="mt-4 pt-3 border-t border-slate-800/80 text-xs font-mono font-bold text-sky-400 flex justify-between">
        <span>عرض التفاصيل الحية:</span>
        <span>{ordersCount} طلب</span>
      </div>
    </div>
  );
};

export default SalesTrendsWidget;
