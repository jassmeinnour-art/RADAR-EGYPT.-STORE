import React, { useState, useEffect } from 'react';
import { 
  ArrowRight, 
  FileText, 
  Download, 
  RefreshCw, 
  DollarSign, 
  TrendingUp, 
  PieChart, 
  Users, 
  CheckCircle2, 
  Calendar,
  Building
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { navigate } from '../../utils/navigation';

export const FounderReportsPage: React.FC = () => {
  const [invoices, setInvoices] = useState<any[]>([]);
  const [traders, setTraders] = useState<any[]>([]);
  const [merchants, setMerchants] = useState<any[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const fetchRealFinancialData = async () => {
    setIsLoading(true);
    try {
      const [invRes, trdRes] = await Promise.all([
        supabase.from('invoices').select('*'),
        supabase.from('traders').select('*')
      ]);

      setInvoices(Array.isArray(invRes.data) ? invRes.data : []);
      setTraders(Array.isArray(trdRes.data) ? trdRes.data : []);

      try {
        const savedM = localStorage.getItem('radar_merchants_directory_v2');
        if (savedM) setMerchants(JSON.parse(savedM));
      } catch {}
    } catch (err) {
      console.warn('[FounderReportsPage] Error loading data:', err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchRealFinancialData();
  }, []);

  const totalInvoiceAmount = invoices.reduce((sum, inv) => sum + (Number(inv.amount || inv.total_amount || 0)), 0);
  const paidMerchants = merchants.filter(m => m.role === 'merchant_paid');
  const trialMerchants = merchants.filter(m => m.role === 'merchant_trial');
  
  // Calculate MRR from active paid marketers
  const mrrFromMarketers = paidMerchants.reduce((sum, m) => sum + (Number(m.monthlyRevenue || 500)), 0);

  const exportFinancialReport = () => {
    const header = 'رقم الفاتورة,التاجر,المبلغ,التاريخ,الحالة\n';
    const rows = invoices.map(inv => 
      `"${inv.id || inv.invoice_number || ''}","${inv.trader_id || 'افتراضي'}",${inv.amount || 0},"${inv.created_at || new Date().toISOString()}","${inv.status || 'مدفوعة'}"`
    ).join('\n');
    
    const blob = new Blob([header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `founder_financial_report_${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
  };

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
            <FileText className="w-8 h-8 text-amber-400" />
            <span>التقارير المالية والوكالة (MRR & Financials)</span>
          </h1>
          <p className="text-slate-400 text-xs sm:text-sm mt-1">
            تحليل إيرادات الاشتراكات الشهرية المتكررة، أداء المسوقين، وحجم الفواتير الفعلي.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={exportFinancialReport}
            disabled={invoices.length === 0}
            className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-amber-500/30 text-amber-300 text-xs font-bold flex items-center gap-2 cursor-pointer transition disabled:opacity-50"
          >
            <Download className="w-4 h-4 text-amber-400" />
            <span>تصدير تقرير CSV</span>
          </button>

          <button
            type="button"
            onClick={fetchRealFinancialData}
            disabled={isLoading}
            className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 text-xs font-bold flex items-center gap-2 cursor-pointer transition disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 text-amber-400 ${isLoading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      {/* KPI Stats Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
        <div className="bg-slate-900/90 border border-slate-800 p-5 rounded-2xl">
          <div className="text-slate-400 text-xs font-bold mb-1 flex items-center justify-between">
            <span>الإيراد الشهري المتكرر (MRR)</span>
            <DollarSign className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-black text-amber-400 font-mono">
            {mrrFromMarketers.toLocaleString()} ج.م
          </div>
          <div className="text-[11px] text-slate-500 mt-1">من اشتراكات المسوقين المعتمدة</div>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 p-5 rounded-2xl">
          <div className="text-slate-400 text-xs font-bold mb-1 flex items-center justify-between">
            <span>إجمالي الفواتير المسجلة</span>
            <TrendingUp className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-black text-emerald-400 font-mono">
            {totalInvoiceAmount.toLocaleString()} ج.م
          </div>
          <div className="text-[11px] text-slate-500 mt-1">{invoices.length} فاتورة في Supabase</div>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 p-5 rounded-2xl">
          <div className="text-slate-400 text-xs font-bold mb-1 flex items-center justify-between">
            <span>المسوقون المشتركون</span>
            <Users className="w-4 h-4 text-sky-400" />
          </div>
          <div className="text-2xl font-black text-white">
            {paidMerchants.length} مشترك
          </div>
          <div className="text-[11px] text-slate-500 mt-1">مقابل {trialMerchants.length} في الفترة التجريبية</div>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 p-5 rounded-2xl">
          <div className="text-slate-400 text-xs font-bold mb-1 flex items-center justify-between">
            <span>إجمالي سجلات التجار</span>
            <Building className="w-4 h-4 text-purple-400" />
          </div>
          <div className="text-2xl font-black text-purple-400">
            {traders.length} تاجر
          </div>
          <div className="text-[11px] text-slate-500 mt-1">موزعة عبر حسابات المسوقين</div>
        </div>
      </div>

      {/* Subscription Plans Pricing Cards (Founder Overview) */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 mb-8 space-y-4">
        <h3 className="text-lg font-black text-white flex items-center gap-2">
          <PieChart className="w-5 h-5 text-amber-400" />
          <span>هيكل تسعير الباقات المعتمد للمسوقين</span>
        </h3>
        <p className="text-xs text-slate-400">
          الأسعار التي يدفعها المسوق عبر محفظة فودافون كاش (01097751352) وتراجع إيصالاتها في لوحة المؤسس.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
          <div className="p-5 rounded-2xl bg-slate-950 border border-slate-800 text-center space-y-2">
            <span className="text-xs font-bold text-slate-400">الباقة الشهرية</span>
            <div className="text-2xl font-black font-mono text-white">500 ج.م</div>
            <p className="text-[11px] text-slate-400">تجدد شهرياً — جميع المزايا مفتوحة</p>
          </div>

          <div className="p-5 rounded-2xl bg-slate-950 border border-amber-500/40 text-center space-y-2 relative">
            <span className="absolute -top-2.5 right-4 px-2 py-0.5 rounded-full bg-amber-500 text-slate-950 font-black text-[10px]">
              وفر 300 ج.م
            </span>
            <span className="text-xs font-bold text-amber-400">خطة 3 أشهر (ربع سنوي)</span>
            <div className="text-2xl font-black font-mono text-amber-400">1200 ج.م</div>
            <p className="text-[11px] text-slate-400">400 ج.م / شهر — الأكثر طلباً</p>
          </div>

          <div className="p-5 rounded-2xl bg-slate-950 border border-emerald-500/40 text-center space-y-2 relative">
            <span className="absolute -top-2.5 right-4 px-2 py-0.5 rounded-full bg-emerald-500 text-slate-950 font-black text-[10px]">
              شهر مجاني + وفر 2000 ج.م
            </span>
            <span className="text-xs font-bold text-emerald-400">خطة السنة (12 شهراً)</span>
            <div className="text-2xl font-black font-mono text-emerald-400">4000 ج.م</div>
            <p className="text-[11px] text-slate-400">333 ج.م / شهر — توفير فائق</p>
          </div>
        </div>
      </div>

      {/* Real Invoices Listing */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 space-y-4">
        <h3 className="text-base font-black text-white flex items-center justify-between">
          <span>سجل فواتير ومعاملات النظام الفعلية</span>
          <span className="text-xs text-slate-400 font-mono">{invoices.length} سجل</span>
        </h3>

        {isLoading ? (
          <div className="p-8 text-center text-slate-400 text-xs">جاري تحميل الفواتير من Supabase...</div>
        ) : invoices.length === 0 ? (
          <div className="p-8 text-center bg-slate-950/60 rounded-2xl border border-slate-800 text-slate-400 text-xs space-y-2">
            <CheckCircle2 className="w-6 h-6 text-emerald-400 mx-auto" />
            <p className="text-sm font-black text-white">لا توجد بيانات حالياً</p>
            <p>لا توجد فواتير أو معاملات مسجلة في قاعدة البيانات حتى الآن.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-slate-400">
                  <th className="py-2.5 px-3">رقم الفاتورة</th>
                  <th className="py-2.5 px-3">التاجر / المسوق</th>
                  <th className="py-2.5 px-3">المبلغ</th>
                  <th className="py-2.5 px-3">التاريخ</th>
                  <th className="py-2.5 px-3">الحالة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-slate-200">
                {invoices.map((inv, idx) => (
                  <tr key={inv.id || idx} className="hover:bg-slate-800/40">
                    <td className="py-3 px-3 font-mono font-bold text-sky-400">{inv.id || inv.invoice_number || `INV-${idx+1}`}</td>
                    <td className="py-3 px-3">{inv.trader_id || 'افتراضي'}</td>
                    <td className="py-3 px-3 font-mono font-black text-emerald-400">{(inv.amount || inv.total_amount || 0).toLocaleString()} ج.م</td>
                    <td className="py-3 px-3 text-slate-400 font-mono">{new Date(inv.created_at || Date.now()).toLocaleDateString('ar-EG')}</td>
                    <td className="py-3 px-3">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                        {inv.status || 'مدفوعة'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

    </div>
  );
};

export default FounderReportsPage;
