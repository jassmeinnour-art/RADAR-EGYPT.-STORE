import React, { useState, useEffect } from 'react';
import { 
  ArrowRight, 
  CreditCard, 
  CheckCircle2, 
  XCircle, 
  Copy, 
  Check, 
  Search, 
  ExternalLink, 
  Clock, 
  Filter, 
  ShieldCheck, 
  DollarSign, 
  User, 
  Mail,
  AlertCircle
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { navigate } from '../../utils/navigation';

export interface PaymentReceiptRecord {
  id: string;
  merchantName: string;
  merchantEmail: string;
  planName: string;
  amountEGP: number;
  walletNumberUsed: string;
  transactionId: string;
  receiptImageUrl: string;
  status: 'pending' | 'approved' | 'rejected';
  rejectionReason?: string;
  submittedAt: string;
}

export const FounderPaymentsPage: React.FC = () => {
  const [receipts, setReceipts] = useState<PaymentReceiptRecord[]>(() => {
    try {
      const saved = localStorage.getItem('radar_founder_receipts');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {}
    return [];
  });

  const [selectedFilter, setSelectedFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [copiedWallet, setCopiedWallet] = useState<boolean>(false);
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('radar_founder_receipts', JSON.stringify(receipts));
    } catch {}
  }, [receipts]);

  useEffect(() => {
    let active = true;
    const loadReceiptsFromSupabase = async () => {
      try {
        const { data, error } = await supabase
          .from('payment_receipts')
          .select('*')
          .order('created_at', { ascending: false });

        if (!active || error || !Array.isArray(data) || data.length === 0) return;

        const mapped: PaymentReceiptRecord[] = data.map((row: any) => ({
          id: String(row.id),
          merchantName: row.merchant_name || row.marketer_name || row.merchant_email || 'مسوق',
          merchantEmail: row.merchant_email || row.marketer_email || '',
          planName: row.plan_name || 'باقة اشتراك',
          amountEGP: Number(row.amount_egp || row.amount || 0),
          walletNumberUsed: row.wallet_number || '01097751352',
          transactionId: row.transaction_id || row.reference_number || '—',
          receiptImageUrl: row.receipt_image_url || row.receipt_url || '',
          status:
            row.status === 'approved' || row.status === 'rejected'
              ? row.status
              : 'pending',
          rejectionReason: row.rejection_reason || undefined,
          submittedAt: row.submitted_at || row.created_at || new Date().toISOString(),
        }));

        setReceipts((prev) => {
          const seen = new Set(mapped.map((m) => m.id));
          const merged = [...mapped, ...prev.filter((p) => !seen.has(p.id))];
          return merged;
        });
      } catch {
        // safe fallback when table does not exist yet
      }
    };
    loadReceiptsFromSupabase();
    return () => {
      active = false;
    };
  }, []);

  const copyWalletNumber = () => {
    navigator.clipboard?.writeText('01097751352');
    setCopiedWallet(true);
    setTimeout(() => setCopiedWallet(false), 2000);
  };

  const handleApproveReceipt = async (id: string) => {
    setReceipts(prev => prev.map(r => r.id === id ? { ...r, status: 'approved' } : r));
    try {
      await supabase.from('payment_receipts').update({ status: 'approved' }).eq('id', id);
    } catch {}
    
    // Also update merchant directory if marketer exists
    try {
      const savedMerchants = localStorage.getItem('radar_merchants_directory_v2');
      if (savedMerchants) {
        const list = JSON.parse(savedMerchants);
        const target = receipts.find(r => r.id === id);
        if (target && Array.isArray(list)) {
          const updated = list.map((m: any) => {
            if (m.email?.toLowerCase() === target.merchantEmail.toLowerCase()) {
              return {
                ...m,
                status: 'active',
                paymentConfirmed: true,
                role: 'merchant_paid',
                featuresUnlocked: {
                  spApiSync: true,
                  competitorTracking: true,
                  aiCompetitorDiscovery: true,
                  exportExcelPdf: true,
                  instantPriceAlerts: true
                }
              };
            }
            return m;
          });
          localStorage.setItem('radar_merchants_directory_v2', JSON.stringify(updated));
        }
      }
    } catch {}
  };

  const handleRejectReceipt = async (id: string) => {
    const reason = prompt(
      'يرجى كتابة سبب رفض إيصال التحويل للمسوق:',
      'صورة الإيصال غير واضحة أو رقم العملية غير مطابق للمحفظة 01097751352'
    );
    if (reason === null) return;
    setReceipts(prev => prev.map(r => r.id === id ? { ...r, status: 'rejected', rejectionReason: reason } : r));
    try {
      await supabase
        .from('payment_receipts')
        .update({ status: 'rejected', rejection_reason: reason })
        .eq('id', id);
    } catch {}
  };

  const filteredReceipts = receipts.filter(r => {
    const matchesSearch = 
      r.merchantName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.merchantEmail.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.transactionId.toLowerCase().includes(searchQuery.toLowerCase());
    
    if (!matchesSearch) return false;
    if (selectedFilter === 'all') return true;
    return r.status === selectedFilter;
  });

  const pendingCount = receipts.filter(r => r.status === 'pending').length;
  const approvedCount = receipts.filter(r => r.status === 'approved').length;
  const totalApprovedEGP = receipts
    .filter(r => r.status === 'approved')
    .reduce((sum, r) => sum + r.amountEGP, 0);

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
            <CreditCard className="w-8 h-8 text-emerald-400" />
            <span>صفحة إيصالات الدفع — فودافون كاش 01097751352</span>
          </h1>
          <p className="text-slate-400 text-xs sm:text-sm mt-1">
            مراجعة وقبول أو رفض إيصالات الدفع والتحويلات اليدوية الواردة على محفظة المؤسس.
          </p>
        </div>
      </div>

      {/* Prominent Wallet Information Banner */}
      <div className="bg-gradient-to-r from-emerald-950/70 via-slate-900 to-slate-900 border-2 border-emerald-500/40 rounded-3xl p-6 sm:p-8 mb-8 shadow-2xl relative overflow-hidden">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6 relative z-10">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold text-emerald-400">
              <ShieldCheck className="w-4 h-4" />
              <span>محفظة كاش الرسمية لاستلام الاشتراكات</span>
            </div>
            <div className="flex items-center gap-4 flex-wrap">
              <span className="text-3xl sm:text-4xl font-black font-mono text-white tracking-wider" dir="ltr">
                01097751352
              </span>
              <button
                type="button"
                onClick={copyWalletNumber}
                className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-xs rounded-xl flex items-center gap-2 transition cursor-pointer"
              >
                {copiedWallet ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copiedWallet ? 'تم النسخ!' : 'نسخ رقم المحفظة'}</span>
              </button>
            </div>
            <p className="text-slate-300 text-xs leading-relaxed">
              فودافون كاش باسم المؤسس — يقوم المسوق بتحويل قيمة الباقة ثم رفع صورة إيصال التحويل ورقم العملية هنا للمراجعة.
            </p>
          </div>

          <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-4 text-xs space-y-2 shrink-0 min-w-[200px]">
            <div className="text-slate-400 font-bold">ملخص الإيصالات:</div>
            <div className="flex justify-between items-center text-white">
              <span>قيد المراجعة:</span>
              <span className="font-mono font-black text-rose-400">{pendingCount} إيصال</span>
            </div>
            <div className="flex justify-between items-center text-white">
              <span>تم القبول:</span>
              <span className="font-mono font-black text-emerald-400">{approvedCount} إيصال</span>
            </div>
            <div className="flex justify-between items-center text-white pt-2 border-t border-slate-800">
              <span>إجمالي المبالغ:</span>
              <span className="font-mono font-black text-amber-400">{totalApprovedEGP.toLocaleString()} ج.م</span>
            </div>
          </div>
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
            جميع الإيصالات ({receipts.length})
          </button>
          <button
            type="button"
            onClick={() => setSelectedFilter('pending')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              selectedFilter === 'pending' ? 'bg-amber-500 text-slate-950 font-black' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            قيد المراجعة ({pendingCount})
          </button>
          <button
            type="button"
            onClick={() => setSelectedFilter('approved')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              selectedFilter === 'approved' ? 'bg-amber-500 text-slate-950 font-black' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            المعتمدة ({approvedCount})
          </button>
          <button
            type="button"
            onClick={() => setSelectedFilter('rejected')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              selectedFilter === 'rejected' ? 'bg-amber-500 text-slate-950 font-black' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            المرفوضة
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="بحث بالمسوق، الإيميل، رقم العملية..."
            className="w-full pr-10 pl-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 outline-none focus:border-amber-500"
          />
        </div>
      </div>

      {/* Receipts Table / Cards */}
      {filteredReceipts.length === 0 ? (
        <div className="p-12 text-center bg-slate-900/60 rounded-3xl border border-slate-800 space-y-3">
          <div className="w-16 h-16 rounded-2xl bg-slate-800 flex items-center justify-center mx-auto text-emerald-400">
            <CreditCard className="w-8 h-8" />
          </div>
          <h3 className="text-base font-black text-white">لا توجد بيانات حالياً</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            لا توجد إيصالات تحويل على محفظة فودافون كاش (01097751352) حتى الآن. عند رفع أي إيصال سيظهر هنا مع خياري القبول والرفض.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filteredReceipts.map((rcpt) => (
            <div
              key={rcpt.id}
              className={`p-6 rounded-3xl border transition-all ${
                rcpt.status === 'pending'
                  ? 'bg-slate-900/90 border-amber-500/50 shadow-lg shadow-amber-500/5'
                  : rcpt.status === 'approved'
                  ? 'bg-slate-900/70 border-emerald-500/30'
                  : 'bg-slate-900/60 border-rose-500/30 opacity-80'
              }`}
            >
              <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-6">
                
                {/* Left: Marketer & Plan Details */}
                <div className="space-y-2 min-w-0 flex-1">
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="text-base font-black text-white">{rcpt.merchantName}</span>
                    <span className="text-xs text-slate-400 font-mono" dir="ltr">{rcpt.merchantEmail}</span>
                    <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-black ${
                      rcpt.status === 'pending'
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 animate-pulse'
                        : rcpt.status === 'approved'
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                        : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                    }`}>
                      {rcpt.status === 'pending' ? '⏳ قيد المراجعة' : rcpt.status === 'approved' ? '✅ معتمد' : '❌ مرفوض'}
                    </span>
                  </div>

                  <div className="text-xs text-slate-300 flex items-center gap-4 flex-wrap">
                    <span>الباقة: <strong className="text-amber-400">{rcpt.planName}</strong></span>
                    <span>المبلغ: <strong className="text-emerald-400 font-mono font-black">{rcpt.amountEGP.toLocaleString()} ج.م</strong></span>
                    <span>رقم العملية: <strong className="font-mono text-sky-400">{rcpt.transactionId}</strong></span>
                  </div>

                  {rcpt.rejectionReason && (
                    <div className="p-3 bg-rose-950/40 border border-rose-500/30 rounded-xl text-xs text-rose-300 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>سبب الرفض المرسل للمسوق: {rcpt.rejectionReason}</span>
                    </div>
                  )}

                  <div className="text-[11px] text-slate-500">
                    تاريخ التحويل: {new Date(rcpt.submittedAt).toLocaleDateString('ar-EG')} - المحفظة المستهدفة: {rcpt.walletNumberUsed}
                  </div>
                </div>

                {/* Right: Receipt Image & Actions */}
                <div className="flex items-center gap-4 shrink-0 w-full lg:w-auto justify-between lg:justify-end">
                  {rcpt.receiptImageUrl && (
                    <button
                      type="button"
                      onClick={() => setPreviewImageUrl(rcpt.receiptImageUrl)}
                      className="group relative w-16 h-16 rounded-xl overflow-hidden border border-slate-700 hover:border-amber-400 cursor-pointer transition shrink-0"
                      title="معاينة صورة الإيصال كاملة"
                    >
                      <img src={rcpt.receiptImageUrl} alt="إيصال التحويل" className="w-full h-full object-cover group-hover:scale-110 transition duration-300" />
                      <div className="absolute inset-0 bg-black/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition">
                        <ExternalLink className="w-4 h-4 text-white" />
                      </div>
                    </button>
                  )}

                  {rcpt.status === 'pending' && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleApproveReceipt(rcpt.id)}
                        className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs rounded-xl flex items-center gap-2 shadow-lg transition cursor-pointer"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>قبول وتفعيل</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleRejectReceipt(rcpt.id)}
                        className="px-4 py-2.5 bg-rose-600/20 hover:bg-rose-600 text-rose-300 hover:text-white border border-rose-500/40 font-bold text-xs rounded-xl flex items-center gap-2 transition cursor-pointer"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>رفض</span>
                      </button>
                    </div>
                  )}
                </div>

              </div>
            </div>
          ))}
        </div>
      )}

      {/* Image Preview Modal */}
      {previewImageUrl && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setPreviewImageUrl(null)}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/90 backdrop-blur-md cursor-pointer"
        >
          <div className="max-w-2xl w-full bg-slate-900 border border-slate-800 rounded-3xl p-4 shadow-2xl relative" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-4">
              <h4 className="text-sm font-black text-white">معاينة إيصال تحويل فودافون كاش</h4>
              <button
                type="button"
                onClick={() => setPreviewImageUrl(null)}
                className="text-slate-400 hover:text-white text-xs font-bold px-2 py-1 bg-slate-800 rounded-lg cursor-pointer"
              >
                إغلاق
              </button>
            </div>
            <img src={previewImageUrl} alt="إيصال الدفع" className="w-full max-h-[70vh] object-contain rounded-xl border border-slate-800" />
          </div>
        </div>
      )}

    </div>
  );
};

export default FounderPaymentsPage;
