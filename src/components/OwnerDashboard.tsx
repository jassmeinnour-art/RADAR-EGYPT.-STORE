import React, { useState, useEffect } from 'react';
import { 
  Shield, 
  Users, 
  CreditCard, 
  FileText, 
  Plus, 
  Search, 
  CheckCircle2, 
  XCircle, 
  AlertCircle, 
  Calendar, 
  DollarSign, 
  Download, 
  Trash2, 
  UserPlus, 
  RefreshCw, 
  Lock, 
  Unlock, 
  TrendingUp, 
  BarChart3,
  ChevronRight,
  Filter,
  ArrowUpRight,
  ArrowLeft,
  BellRing,
  Edit3,
  Globe,
  Building2,
  Zap,
  Check,
  Package,
  Eye,
  Send
} from 'lucide-react';
import { OpportunityRadar } from './OpportunityRadar';
import { SalesTrendsWidget } from './SalesTrendsWidget';
import { DndContext, closestCenter, PointerSensor, useSensor, useSensors } from '@dnd-kit/core';
import { arrayMove, SortableContext, useSortable, rectSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { SmartPriceAlertsPanel } from './SmartPriceAlertsPanel';
import { MaintenanceModeToggleCard } from './MaintenanceModeControl';
import { exportFinancialReportToPDF } from '../utils/pdfExporter';
import { navigate } from '../utils/navigation';
import { supabase } from '../lib/supabase';
import { FounderAlertsPage } from './founder/FounderAlertsPage';
import { FounderOpportunitiesPage } from './founder/FounderOpportunitiesPage';
import { FounderPaymentsPage } from './founder/FounderPaymentsPage';
import { FounderReportsPage } from './founder/FounderReportsPage';
import { FounderTrendsPage } from './founder/FounderTrendsPage';
import FounderImageSearchesPanel from './founder/FounderImageSearchesPanel';

interface MerchantRecord {
  id: string;
  name: string;
  email: string;
  role: 'owner' | 'merchant_paid' | 'merchant_trial';
  plan: 'free_trial' | 'plan_1_month' | 'plan_3_months' | 'plan_6_months' | 'plan_12_months';
  connectedPlatforms: string[];
  monitoredProductsCount: number;
  paymentConfirmed: boolean;
  status: 'active' | 'blocked' | 'expired' | 'pending_verification';
  trialEndDate: string;
  monthlyRevenue: number;
  durationMonths: number;
  joinedDate: string;
  featuresUnlocked?: Record<string, boolean>;
}

interface PaymentReceiptRecord {
  id: string;
  merchantName: string;
  merchantEmail: string;
  planName: string;
  amountEGP: number;
  walletNumberUsed: string;
  transactionId: string;
  receiptImageUrl?: string;
  status: 'pending' | 'approved' | 'rejected';
  rejectionReason?: string;
  submittedAt: string;
}

const DEFAULT_RECEIPTS: PaymentReceiptRecord[] = [];

const DEFAULT_MERCHANTS: MerchantRecord[] = [
  {
    id: 'm_founder',
    name: 'ياسمين نور (المؤسس / الآدمن)',
    email: 'jassmeinnour@gmail.com',
    role: 'owner',
    plan: 'plan_12_months',
    connectedPlatforms: ['أمازون مصر', 'نون مصر', 'جوميا مصر'],
    monitoredProductsCount: 1500,
    paymentConfirmed: true,
    status: 'active',
    trialEndDate: '2035-01-01',
    monthlyRevenue: 0,
    durationMonths: 12,
    joinedDate: '2026-01-01',
    featuresUnlocked: { spApiSync: true, competitorTracking: true, aiCompetitorDiscovery: true, exportExcelPdf: true, instantPriceAlerts: true }
  }
];

const SortableWidget = ({ id, children, onClick }: { id: string, children: React.ReactNode, onClick: () => void }) => {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 1 : 0,
    opacity: isDragging ? 0.5 : 1
  };
  
  return (
    <div ref={setNodeRef} style={style} {...attributes} {...listeners} onClick={onClick} className="h-full">
      {children}
    </div>
  );
};

export default function OwnerDashboard({
  currentPath,
  onShowToast,
}: {
  currentPath?: string;
  onShowToast?: (msg: string) => void;
} = {}) {
  const [currentLocationPath, setCurrentLocationPath] = useState<string>(() => {
    if (typeof window !== 'undefined') return window.location.pathname;
    return currentPath || '/founder';
  });

  useEffect(() => {
    const handlePopState = () => {
      if (typeof window !== 'undefined') {
        setCurrentLocationPath(window.location.pathname);
      }
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const activePath = (currentPath || currentLocationPath || '/founder').replace(/\/+$/, '') || '/founder';

  if (activePath === '/founder/alerts') {
    return <FounderAlertsPage />;
  }
  if (activePath === '/founder/opportunities') {
    return <FounderOpportunitiesPage />;
  }
  if (activePath === '/founder/payments') {
    return <FounderPaymentsPage />;
  }
  if (activePath === '/founder/reports') {
    return <FounderReportsPage />;
  }
  if (activePath === '/founder/trends') {
    return <FounderTrendsPage />;
  }

  return <OwnerDashboardHome onShowToast={onShowToast} />;
}

function OwnerDashboardHome({ onShowToast }: { onShowToast?: (msg: string) => void }) {
  const [activeTab, setActiveTab] = useState<'merchants' | 'receipts' | 'subscriptions' | 'plans' | 'reports' | 'image_searches'>('merchants');
  const [searchQuery, setSearchQuery] = useState('');
  const [editingMerchant, setEditingMerchant] = useState<MerchantRecord | null>(null);
  const [widgetOrder, setWidgetOrder] = useState(['alerts', 'radar', 'merchants', 'subscriptions', 'reports', 'sales']);
  const [alertsCount, setAlertsCount] = useState(0);
  const [tradersCount, setTradersCount] = useState(0);
  const [plansSavedNotice, setPlansSavedNotice] = useState<string | null>(null);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 },
    })
  );

  // Plan Prices State (Founder Editable)
  const [planPrices, setPlanPrices] = useState(() => {
    try {
      const saved = localStorage.getItem('radar_founder_plan_prices');
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          monthly: Number(parsed.monthly) || 500,
          quarterly: Number(parsed.quarterly) || 1200,
          yearly: Number(parsed.yearly) || 4000,
        };
      }
    } catch {}
    return {
      monthly: 500,
      quarterly: 1200,
      yearly: 4000
    };
  });

  // Receipts State
  const [receipts, setReceipts] = useState<PaymentReceiptRecord[]>(() => {
    try {
      const saved = localStorage.getItem('radar_founder_receipts');
      if (saved) return JSON.parse(saved);
    } catch {}
    return DEFAULT_RECEIPTS;
  });

  // Inline Form State
  const [storeName, setStoreName] = useState('');
  const [merchantEmail, setMerchantEmail] = useState('');
  const [selectedPlatforms, setSelectedPlatforms] = useState<string[]>(['أمازون مصر', 'نون مصر']);
  const [selectedPlan, setSelectedPlan] = useState<'free_trial' | 'plan_1_month' | 'plan_3_months' | 'plan_12_months'>('free_trial');

  // Seed merchant directory database with localStorage support
  const [merchants, setMerchants] = useState<MerchantRecord[]>(() => {
    try {
      const saved = localStorage.getItem('radar_merchants_directory_v2');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return DEFAULT_MERCHANTS;
  });

  React.useEffect(() => {
    try {
      localStorage.setItem('radar_merchants_directory_v2', JSON.stringify(merchants));
    } catch {}
  }, [merchants]);

  React.useEffect(() => {
    try {
      localStorage.setItem('radar_founder_receipts', JSON.stringify(receipts));
    } catch {}
  }, [receipts]);

  useEffect(() => {
    let active = true;
    const loadSupabaseOverview = async () => {
      try {
        const [trdRes, prodRes, compRes, rcptRes] = await Promise.all([
          supabase.from('traders').select('id'),
          supabase.from('products').select('id, price, current_price, sku'),
          supabase.from('competitor_prices').select('id, product_id, price, competitor_price, sku'),
          supabase.from('payment_receipts').select('*').order('created_at', { ascending: false }),
        ]);

        if (!active) return;

        if (Array.isArray(trdRes.data)) {
          setTradersCount(trdRes.data.length);
        }

        const prods = Array.isArray(prodRes.data) ? prodRes.data : [];
        const comps = Array.isArray(compRes.data) ? compRes.data : [];
        let detected = 0;
        prods.forEach((p: any) => {
          const myPrice = Number(p.price || p.current_price || 0);
          if (myPrice <= 0) return;
          comps.forEach((c: any) => {
            const matches =
              String(c.product_id) === String(p.id) ||
              (c.sku && p.sku && String(c.sku).trim() === String(p.sku).trim());
            const compPrice = Number(c.price || c.competitor_price || 0);
            if (matches && compPrice > 0 && compPrice < myPrice) detected++;
          });
        });
        setAlertsCount(detected);

        if (!rcptRes.error && Array.isArray(rcptRes.data) && rcptRes.data.length > 0) {
          const mapped: PaymentReceiptRecord[] = rcptRes.data.map((row: any) => ({
            id: String(row.id),
            merchantName: row.merchant_name || row.marketer_name || row.merchant_email || 'مسوق',
            merchantEmail: row.merchant_email || row.marketer_email || '',
            planName: row.plan_name || 'باقة اشتراك',
            amountEGP: Number(row.amount_egp || row.amount || 0),
            walletNumberUsed: row.wallet_number || '01097751352',
            transactionId: row.transaction_id || row.reference_number || '—',
            receiptImageUrl: row.receipt_image_url || row.receipt_url || '',
            status: row.status === 'approved' || row.status === 'rejected' ? row.status : 'pending',
            rejectionReason: row.rejection_reason || undefined,
            submittedAt: row.submitted_at || row.created_at || new Date().toISOString(),
          }));
          setReceipts((prev) => {
            const seen = new Set(mapped.map((m) => m.id));
            return [...mapped, ...prev.filter((p) => !seen.has(p.id))];
          });
        }
      } catch {
        // safe fallback
      }
    };
    loadSupabaseOverview();
    return () => {
      active = false;
    };
  }, []);

  const togglePlatformSelection = (platform: string) => {
    if (selectedPlatforms.includes(platform)) {
      if (selectedPlatforms.length > 1) {
        setSelectedPlatforms(selectedPlatforms.filter(p => p !== platform));
      }
    } else {
      setSelectedPlatforms([...selectedPlatforms, platform]);
    }
  };

  const handleSaveMerchant = (e: React.FormEvent) => {
    e.preventDefault();
    if (!merchantEmail || !storeName) return;

    if (editingMerchant) {
      setMerchants(prev => prev.map(m => {
        if (m.id === editingMerchant.id) {
          return {
            ...m,
            name: storeName,
            email: merchantEmail,
            plan: selectedPlan,
            connectedPlatforms: selectedPlatforms,
            role: selectedPlan === 'free_trial' ? 'merchant_trial' : 'merchant_paid',
            monthlyRevenue: selectedPlan === 'plan_1_month' ? planPrices.monthly : selectedPlan === 'plan_3_months' ? planPrices.quarterly : planPrices.yearly
          };
        }
        return m;
      }));
      setEditingMerchant(null);
    } else {
      const newRec: MerchantRecord = {
        id: 'm_' + Date.now().toString().slice(-4),
        name: storeName,
        email: merchantEmail,
        role: selectedPlan === 'free_trial' ? 'merchant_trial' : 'merchant_paid',
        plan: selectedPlan,
        connectedPlatforms: selectedPlatforms,
        monitoredProductsCount: 25,
        paymentConfirmed: selectedPlan !== 'free_trial',
        status: 'active',
        trialEndDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
        monthlyRevenue: selectedPlan === 'plan_1_month' ? planPrices.monthly : selectedPlan === 'plan_3_months' ? planPrices.quarterly : planPrices.yearly,
        durationMonths: selectedPlan === 'plan_1_month' ? 1 : selectedPlan === 'plan_3_months' ? 3 : 12,
        joinedDate: new Date().toISOString().split('T')[0]
      };
      setMerchants([newRec, ...merchants]);
    }

    setStoreName('');
    setMerchantEmail('');
  };

  const handleApproveReceipt = (receiptId: string) => {
    setReceipts(prev => prev.map(r => r.id === receiptId ? { ...r, status: 'approved' } : r));
    const targetRcpt = receipts.find(r => r.id === receiptId);
    if (targetRcpt) {
      setMerchants(prev => prev.map(m => {
        if (m.email.toLowerCase() === targetRcpt.merchantEmail.toLowerCase()) {
          return {
            ...m,
            status: 'active',
            paymentConfirmed: true,
            role: 'merchant_paid'
          };
        }
        return m;
      }));
    }
  };

  const handleRejectReceipt = (receiptId: string) => {
    const reason = prompt('يرجى كتابة سبب رفض إيصال التحويل للمسوق:', 'صورة الإيصال غير واضحة أو رقم العملية غير مطابق للمحفظة 01097751352');
    if (reason === null) return;
    setReceipts(prev => prev.map(r => r.id === receiptId ? { ...r, status: 'rejected', rejectionReason: reason } : r));
  };

  const toggleFeaturePermission = (merchantId: string, featureKey: string) => {
    setMerchants(prev => prev.map(m => {
      if (m.id === merchantId) {
        const currentOverrides = m.featuresUnlocked || {};
        return {
          ...m,
          featuresUnlocked: {
            ...currentOverrides,
            [featureKey]: !currentOverrides[featureKey]
          }
        };
      }
      return m;
    }));
  };

  const toggleMerchantStatus = (id: string) => {
    setMerchants(prev => prev.map(m => {
      if (m.id === id && m.role !== 'owner') {
        return {
          ...m,
          status: m.status === 'active' ? 'blocked' : 'active'
        };
      }
      return m;
    }));
  };

  const deleteMerchant = (id: string) => {
    if (confirm('هل أنت متأكد من حذف هذا المسوق والتاجر نهائياً؟')) {
      setMerchants(prev => prev.filter(m => m.id !== id));
    }
  };

  const exportCsvReport = () => {
    const csvHeader = 'ID,Name,Email,Role,Plan,Platforms,ProductsCount,Status,TrialEndDate,MonthlyRevenue\n';
    const csvRows = merchants.map(m => `${m.id},"${m.name}",${m.email},${m.role},${m.plan},"${(m.connectedPlatforms || []).join(';')}",${m.monitoredProductsCount},${m.status},${m.trialEndDate},${m.monthlyRevenue}`).join('\n');
    const blob = new Blob([csvHeader + csvRows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `marketers_directory_${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
  };

  const filteredMerchants = merchants.filter(m => 
    m.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
    m.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
    (m.connectedPlatforms || []).some(p => p.toLowerCase().includes(searchQuery.toLowerCase()))
  );

  const totalMRR = merchants.reduce((sum, m) => sum + (m.status === 'active' ? m.monthlyRevenue : 0), 0);
  const activePaidCount = merchants.filter(m => m.role === 'merchant_paid' && m.status === 'active').length;
  const activeTrialCount = merchants.filter(m => m.role === 'merchant_trial' && m.status === 'active').length;
  const pendingReceiptsCount = receipts.filter(r => r.status === 'pending').length;

  const handleDragEnd = (event: any) => {
    const { active, over } = event;
    if (over && active.id !== over.id) {
      setWidgetOrder((items) => {
        const oldIndex = items.indexOf(active.id);
        const newIndex = items.indexOf(over.id);
        return arrayMove(items, oldIndex, newIndex);
      });
    }
  };

  const renderWidget = (id: string) => {
    switch (id) {
      case 'alerts':
        return (
          <div
            role="button"
            tabIndex={0}
            onClick={() => navigate('/founder/alerts')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                navigate('/founder/alerts');
              }
            }}
            className="p-6 rounded-2xl text-right transition-all cursor-pointer w-full h-full bg-slate-900/80 border border-slate-800 hover:border-amber-500/50 hover:bg-slate-900 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between mb-4">
                <div className="p-3 rounded-xl bg-rose-500/15 text-rose-400">
                  <BellRing className="w-7 h-7" />
                </div>
                <ArrowLeft className="w-4 h-4 text-rose-400" />
              </div>
              <h2 className="text-xl font-bold mb-1 text-white">نظام تنبيهات الأسعار الذكي (المؤسس)</h2>
              <p className="text-slate-400 text-xs leading-relaxed">
                رصد فوري لتغيرات أسعار المنافسين وانخفاضات Buy Box المسجلة في Supabase.
              </p>
            </div>
            <div className="mt-4 pt-3 border-t border-slate-800/80 text-xs font-mono font-bold text-rose-400 flex justify-between">
              <span>التنبيهات النشطة:</span>
              <span>{alertsCount} تنبيه</span>
            </div>
          </div>
        );
      case 'radar':
        return <OpportunityRadar onClick={() => navigate('/founder/opportunities')} />;
      case 'merchants':
        return (
          <div
            role="button"
            tabIndex={0}
            onClick={() => navigate('/traders')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                navigate('/traders');
              }
            }}
            className="p-6 rounded-2xl text-right transition-all cursor-pointer w-full h-full bg-slate-900/80 border border-slate-800 hover:border-amber-500/50 hover:bg-slate-900 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between mb-4">
                <div className="p-3 rounded-xl bg-sky-500/10 text-sky-400">
                  <Users className="w-7 h-7" />
                </div>
                <ArrowLeft className="w-4 h-4 text-sky-400" />
              </div>
              <h2 className="text-xl font-bold mb-1 text-white">إدارة المسوقين والتجار</h2>
              <p className="text-slate-400 text-xs leading-relaxed">
                عرض صفحة التجار والمسوقين وإدارة حساباتهم وصلاحيات الميزات.
              </p>
            </div>
            <div className="mt-4 pt-3 border-t border-slate-800/80 text-xs font-mono font-bold text-amber-400 flex justify-between">
              <span>المسوقين / التجار:</span>
              <span>{merchants.length} مسوق • {tradersCount} تاجر</span>
            </div>
          </div>
        );
      case 'subscriptions':
        return (
          <div
            role="button"
            tabIndex={0}
            onClick={() => navigate('/founder/payments')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                navigate('/founder/payments');
              }
            }}
            className="p-6 rounded-2xl text-right transition-all cursor-pointer w-full h-full bg-slate-900/80 border border-slate-800 hover:border-amber-500/50 hover:bg-slate-900 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between mb-4">
                <div className="p-3 rounded-xl bg-emerald-500/10 text-emerald-400">
                  <CreditCard className="w-7 h-7" />
                </div>
                {pendingReceiptsCount > 0 ? (
                  <span className="px-2.5 py-0.5 rounded-full bg-rose-600 text-white font-black text-[10px] animate-pulse">
                    {pendingReceiptsCount} إيصالات قيد المراجعة ⏳
                  </span>
                ) : (
                  <ArrowLeft className="w-4 h-4 text-emerald-400" />
                )}
              </div>
              <h2 className="text-xl font-bold mb-1 text-white">إيصالات فودافون كاش 01097751352</h2>
              <p className="text-slate-400 text-xs leading-relaxed">
                مراجعة وقبول أو رفض إيصالات الدفع اليدوية وتفعيل الاشتراكات تلقائياً.
              </p>
            </div>
            <div className="mt-4 pt-3 border-t border-slate-800/80 text-xs font-mono font-bold text-emerald-400 flex justify-between">
              <span>الإيصالات المعلقة:</span>
              <span>{pendingReceiptsCount} إيصال بانتظار الاعتماد</span>
            </div>
          </div>
        );
      case 'reports':
        return (
          <div
            role="button"
            tabIndex={0}
            onClick={() => navigate('/founder/reports')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                navigate('/founder/reports');
              }
            }}
            className="p-6 rounded-2xl text-right transition-all cursor-pointer w-full h-full bg-slate-900/80 border border-slate-800 hover:border-amber-500/50 hover:bg-slate-900 flex flex-col justify-between"
          >
            <div>
              <div className="flex items-center justify-between mb-4">
                <div className="p-3 rounded-xl bg-amber-500/10 text-amber-400">
                  <FileText className="w-7 h-7" />
                </div>
                <ArrowLeft className="w-4 h-4 text-amber-400" />
              </div>
              <h2 className="text-xl font-bold mb-1 text-white">التقارير المالية والوكالة</h2>
              <p className="text-slate-400 text-xs leading-relaxed">
                تحليل إيرادات الاشتراكات الشهرية MRR وأسعار الباقات والفواتير.
              </p>
            </div>
            <div className="mt-4 pt-3 border-t border-slate-800/80 text-xs font-mono font-bold text-amber-400 flex justify-between">
              <span>إجمالي الإيرادات (MRR):</span>
              <span>{totalMRR.toLocaleString()} ج.م</span>
            </div>
          </div>
        );
      case 'sales':
        return <SalesTrendsWidget onClick={() => navigate('/founder/trends')} />;
      default:
        return null;
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 font-['Cairo',sans-serif] text-slate-100" dir="rtl">
      
      {/* Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-3xl font-black text-amber-400 flex items-center gap-3">
            <Shield className="w-8 h-8 text-amber-500" />
            <span>لوحة تحكم المؤسس والإدارة (Founder Dashboard)</span>
          </h1>
          <p className="text-slate-400 text-sm mt-1">
            إخصائي الإدارة: jassmeinnour@gmail.com — إدارة جميع المسوقين، مراجعة إيصالات فودافون كاش (01097751352)، والتحكم في الأسعار والصلاحيات.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            onClick={() => setActiveTab('receipts')}
            className="px-4 py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-black text-xs rounded-xl flex items-center gap-2 shadow-lg cursor-pointer transition"
          >
            <CreditCard className="w-4 h-4" />
            <span>إيصالات التحويل المعلقة ({pendingReceiptsCount})</span>
          </button>

          <button
            onClick={() => setActiveTab('plans')}
            className="px-4 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white font-black text-xs rounded-xl flex items-center gap-2 shadow-lg cursor-pointer transition"
          >
            <DollarSign className="w-4 h-4" />
            <span>تعديل أسعار الباقات</span>
          </button>

          <button
            onClick={exportCsvReport}
            className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-amber-300 font-bold text-xs rounded-xl border border-amber-500/30 flex items-center gap-2 shadow-md transition shrink-0"
          >
            <Download className="w-4 h-4 text-amber-400" />
            <span>تصدير تقرير المسوقين CSV</span>
          </button>
        </div>
      </div>

      {/* Founder Tabs Bar */}
      <div className="flex items-center gap-2 mb-6 border-b border-slate-800 pb-3 overflow-x-auto">
        <button
          onClick={() => setActiveTab('merchants')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer whitespace-nowrap ${
            activeTab === 'merchants' ? 'bg-amber-500 text-slate-950 font-black' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
          }`}
        >
          👥 إدارة المسوقين والصلاحيات
        </button>

        <button
          onClick={() => setActiveTab('receipts')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer whitespace-nowrap flex items-center gap-1.5 ${
            activeTab === 'receipts' ? 'bg-amber-500 text-slate-950 font-black' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
          }`}
        >
          <span>💳 إيصالات فودافون كاش 01097751352</span>
          {pendingReceiptsCount > 0 && (
            <span className="px-1.5 py-0.5 bg-rose-600 text-white text-[10px] rounded-full">{pendingReceiptsCount}</span>
          )}
        </button>

        <button
          onClick={() => setActiveTab('plans')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer whitespace-nowrap ${
            activeTab === 'plans' ? 'bg-amber-500 text-slate-950 font-black' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
          }`}
        >
          ⭐ تعديل أسعار الباقات والاشتراكات
        </button>

        <button
          onClick={() => setActiveTab('reports')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer whitespace-nowrap ${
            activeTab === 'reports' ? 'bg-amber-500 text-slate-950 font-black' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
          }`}
        >
          📊 التقارير المالية (MRR)
        </button>

        <button
          onClick={() => setActiveTab('image_searches')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition cursor-pointer whitespace-nowrap ${
            activeTab === 'image_searches' ? 'bg-amber-500 text-slate-950 font-black' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
          }`}
        >
          📷 البحث بالصورة (كل المسوقين)
        </button>
      </div>

      {/* Founder Maintenance Mode Control */}
      <div className="mb-6">
        <MaintenanceModeToggleCard />
      </div>

      {/* Smart Price Drop & 10% Change Alerts */}
      <div className="mb-8">
        <SmartPriceAlertsPanel />
      </div>

      {/* 6 Main Founder Interactive Cards (Sortable + Clickable) */}
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
        <SortableContext items={widgetOrder} strategy={rectSortingStrategy}>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
            {widgetOrder.map((id) => (
              <SortableWidget key={id} id={id} onClick={() => {}}>
                {renderWidget(id)}
              </SortableWidget>
            ))}
          </div>
        </SortableContext>
      </DndContext>

      {/* TAB 1: MARKETERS & PERMISSIONS */}
      {activeTab === 'merchants' && (
        <div className="space-y-8">
          
          {/* EMBEDDED INLINE ADD / EDIT MARKETER FORM PANEL */}
          <div className="bg-slate-900/90 border border-amber-500/40 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 backdrop-blur-xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-4">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-amber-500/20 text-amber-400 rounded-xl">
                  <UserPlus className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-lg font-black text-white">
                    {editingMerchant ? 'تعديل بيانات المسوق المحدد' : 'إضافة وتسجيل مسوق جديد في النظام'}
                  </h3>
                  <p className="text-xs text-slate-400">أي إيميل جديد بخلاف jassmeinnour@gmail.com يأخذ دور مسوق (Marketer) تلقائياً مع 3 أيام تجريبية.</p>
                </div>
              </div>

              {editingMerchant && (
                <button
                  onClick={() => {
                    setEditingMerchant(null);
                    setStoreName('');
                    setMerchantEmail('');
                  }}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs font-bold"
                >
                  إلغاء التعديل
                </button>
              )}
            </div>

            <form onSubmit={handleSaveMerchant} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
              
              <div>
                <label className="block text-slate-300 font-bold mb-1.5">اسم المتجر / المسوق:</label>
                <input
                  type="text"
                  required
                  value={storeName}
                  onChange={(e) => setStoreName(e.target.value)}
                  placeholder="مثال: متجر النيل للتجارة"
                  className="w-full p-3 rounded-xl bg-slate-950 border border-slate-800 text-white placeholder-slate-500 focus:border-amber-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-bold mb-1.5">البريد الإلكتروني للمسوق:</label>
                <input
                  type="email"
                  required
                  value={merchantEmail}
                  onChange={(e) => setMerchantEmail(e.target.value)}
                  placeholder="marketer@store.eg"
                  className="w-full p-3 rounded-xl bg-slate-950 border border-slate-800 text-white placeholder-slate-500 focus:border-amber-500 outline-none"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-bold mb-1.5">باقة الاشتراك / التجربة:</label>
                <select
                  value={selectedPlan}
                  onChange={(e: any) => setSelectedPlan(e.target.value)}
                  className="w-full p-3 rounded-xl bg-slate-950 border border-slate-800 text-white focus:border-amber-500 outline-none font-bold"
                >
                  <option value="free_trial">3 أيام تجريبية (مجاناً)</option>
                  <option value="plan_1_month">الباقة الشهرية (500 ج.م)</option>
                  <option value="plan_3_months">خطة 3 أشهر (1200 ج.م)</option>
                  <option value="plan_12_months">خطة 12 شهراً (4000 ج.م)</option>
                </select>
              </div>

              <div className="flex items-end">
                <button
                  type="submit"
                  className="w-full py-3 px-4 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-black text-xs rounded-xl shadow-lg transition flex items-center justify-center gap-2"
                >
                  <Check className="w-4 h-4" />
                  <span>{editingMerchant ? 'حفظ التغييرات' : 'حفظ وتسجيل المسوق'}</span>
                </button>
              </div>

            </form>
          </div>

          {/* MARKETERS DIRECTORY TABLE */}
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-6">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-b border-slate-800 pb-4">
              <div>
                <h3 className="text-xl font-black text-white flex items-center gap-2">
                  <Users className="w-5 h-5 text-sky-400" />
                  <span>جدول جميع المسوقين والتجار المرتبطين</span>
                </h3>
                <p className="text-slate-400 text-xs mt-1">التحكم في صلاحيات الميزات لكل مسوق على حدة وحالة الاشتراك.</p>
              </div>

              <div className="relative w-full sm:w-72">
                <Search className="w-4 h-4 absolute right-3.5 top-3 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="بحث باسم المسوق أو الإيميل..."
                  className="w-full py-2 pr-10 pl-3 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 focus:border-amber-500 outline-none"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-right text-xs">
                <thead>
                  <tr className="bg-slate-950 text-slate-400 border-b border-slate-800">
                    <th className="p-3.5 font-bold">اسم المسوق / المتجر</th>
                    <th className="p-3.5 font-bold">البريد الإلكتروني</th>
                    <th className="p-3.5 font-bold">دور المستخدم</th>
                    <th className="p-3.5 font-bold">حالة الاشتراك / التجربة</th>
                    <th className="p-3.5 font-bold">تفعيل ميزات خاصة (Overrides)</th>
                    <th className="p-3.5 font-bold text-center">إجراءات وتحكم</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {filteredMerchants.map((merchant) => {
                    const isFounder = merchant.email.toLowerCase() === 'jassmeinnour@gmail.com';
                    const overrides = merchant.featuresUnlocked || {};
                    return (
                      <tr key={merchant.id} className="hover:bg-slate-800/40 transition">
                        
                        <td className="p-3.5 font-bold text-white flex items-center gap-2">
                          {isFounder && <span className="text-amber-400">👑</span>}
                          <span>{merchant.name}</span>
                        </td>

                        <td className="p-3.5 font-mono text-slate-300">{merchant.email}</td>
                        
                        <td className="p-3.5">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-black border ${
                            isFounder ? 'bg-amber-500/20 text-amber-300 border-amber-500/40' : 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                          }`}>
                            {isFounder ? 'Founder / Admin 👑' : 'Marketer (مسوق)'}
                          </span>
                        </td>

                        <td className="p-3.5">
                          {merchant.status === 'active' ? (
                            <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 font-bold text-[10px]">
                              نشط (Subscribed) ✅
                            </span>
                          ) : merchant.status === 'pending_verification' ? (
                            <span className="px-2.5 py-1 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40 font-bold text-[10px]">
                              قيد المراجعة (Pending) ⏳
                            </span>
                          ) : (
                            <span className="px-2.5 py-1 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40 font-bold text-[10px]">
                              منتهي (Expired) 🔒
                            </span>
                          )}
                        </td>

                        {/* Per-Marketer Feature Toggles */}
                        <td className="p-3.5">
                          {!isFounder ? (
                            <div className="flex flex-wrap gap-1.5 items-center">
                              <label className="inline-flex items-center gap-1 cursor-pointer bg-slate-950 px-2 py-1 rounded border border-slate-800 text-[10px]">
                                <input
                                  type="checkbox"
                                  checked={Boolean(overrides.spApiSync)}
                                  onChange={() => toggleFeaturePermission(merchant.id, 'spApiSync')}
                                />
                                <span>SP-API</span>
                              </label>

                              <label className="inline-flex items-center gap-1 cursor-pointer bg-slate-950 px-2 py-1 rounded border border-slate-800 text-[10px]">
                                <input
                                  type="checkbox"
                                  checked={Boolean(overrides.competitorTracking)}
                                  onChange={() => toggleFeaturePermission(merchant.id, 'competitorTracking')}
                                />
                                <span>مراقبة الأسعار</span>
                              </label>

                              <label className="inline-flex items-center gap-1 cursor-pointer bg-slate-950 px-2 py-1 rounded border border-slate-800 text-[10px]">
                                <input
                                  type="checkbox"
                                  checked={Boolean(overrides.exportExcelPdf)}
                                  onChange={() => toggleFeaturePermission(merchant.id, 'exportExcelPdf')}
                                />
                                <span>تصدير Excel/PDF</span>
                              </label>
                            </div>
                          ) : (
                            <span className="text-[10px] text-amber-400 font-bold">كافة الميزات مفتوحة للمؤسس</span>
                          )}
                        </td>

                        <td className="p-3.5 text-center">
                          {!isFounder ? (
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                onClick={() => toggleMerchantStatus(merchant.id)}
                                title={merchant.status === 'active' ? 'حظر الحساب' : 'تفعيل الحساب'}
                                className={`p-1.5 rounded-lg border transition ${
                                  merchant.status === 'active' 
                                    ? 'bg-rose-950/60 text-rose-300 border-rose-500/30' 
                                    : 'bg-emerald-950/60 text-emerald-300 border-emerald-500/30'
                                }`}
                              >
                                {merchant.status === 'active' ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                              </button>

                              <button
                                onClick={() => deleteMerchant(merchant.id)}
                                title="حذف الحساب"
                                className="p-1.5 bg-slate-800 hover:bg-rose-900 text-rose-400 rounded-lg border border-slate-700 transition"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <span className="text-slate-500 text-[10px]">محمي</span>
                          )}
                        </td>

                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

        </div>
      )}

      {/* TAB 2: VODAFONE CASH RECEIPTS REVIEW */}
      {activeTab === 'receipts' && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-6">
          <div className="flex items-center justify-between border-b border-slate-800 pb-4">
            <div>
              <h3 className="text-xl font-black text-white flex items-center gap-2">
                <CreditCard className="w-5 h-5 text-emerald-400" />
                <span>مراجعة إيصالات تحويل فودافون كاش (رقم المحفظة: 01097751352)</span>
              </h3>
              <p className="text-slate-400 text-xs mt-1">القبول يفعل اشتراك المسوق تلقائياً من تاريخ اليوم. الرفض يظهر سبب الرفض للمسوق.</p>
            </div>

            <div className="px-4 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs font-mono text-emerald-400 font-bold">
              إيصالات بانتظار المراجعة: {pendingReceiptsCount}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {receipts.map((rcpt) => (
              <div key={rcpt.id} className="p-5 rounded-2xl bg-slate-950 border border-slate-800 flex flex-col justify-between gap-4">
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-bold text-amber-400">{rcpt.merchantName}</span>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-black ${
                      rcpt.status === 'approved' ? 'bg-emerald-500/20 text-emerald-300' : rcpt.status === 'rejected' ? 'bg-rose-500/20 text-rose-300' : 'bg-amber-500/20 text-amber-300 animate-pulse'
                    }`}>
                      {rcpt.status === 'approved' ? 'مقبول ومعتمد ✓' : rcpt.status === 'rejected' ? `مرفوض: ${rcpt.rejectionReason}` : 'قيد المراجعة ⏳'}
                    </span>
                  </div>

                  <p className="text-xs text-slate-300">البريد: <span className="font-mono">{rcpt.merchantEmail}</span></p>
                  <p className="text-xs text-slate-300 mt-1">الباقة المختارة: <strong className="text-white">{rcpt.planName}</strong></p>
                  <p className="text-xs text-slate-300 mt-1">المبلغ المحول: <strong className="text-emerald-400 font-mono">{rcpt.amountEGP} ج.م</strong> على محفظة <span className="font-mono text-amber-300">01097751352</span></p>
                  <p className="text-xs text-slate-300 mt-1">رقم عملية التحويل (TxID): <strong className="font-mono text-sky-400">{rcpt.transactionId}</strong></p>

                  {rcpt.receiptImageUrl && (
                    <div className="mt-3">
                      <a href={rcpt.receiptImageUrl} target="_blank" rel="noreferrer" className="block relative rounded-xl overflow-hidden border border-slate-800 h-40 group">
                        <img src={rcpt.receiptImageUrl} alt="إيصال التحويل" className="w-full h-full object-cover group-hover:scale-105 transition duration-300" />
                        <div className="absolute inset-0 bg-slate-950/40 flex items-center justify-center opacity-0 group-hover:opacity-100 transition">
                          <span className="text-xs font-bold text-white bg-slate-900/80 px-3 py-1.5 rounded-lg flex items-center gap-1.5">
                            <Eye className="w-3.5 h-3.5" /> معاينة الإيصال بحجم كامل
                          </span>
                        </div>
                      </a>
                    </div>
                  )}
                </div>

                {rcpt.status === 'pending' && (
                  <div className="flex items-center gap-2 pt-2 border-t border-slate-900">
                    <button
                      onClick={() => handleApproveReceipt(rcpt.id)}
                      className="flex-1 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs flex items-center justify-center gap-1 cursor-pointer transition"
                    >
                      <Check className="w-4 h-4" /> قبول وتفعيل الاشتراك
                    </button>
                    <button
                      onClick={() => handleRejectReceipt(rcpt.id)}
                      className="flex-1 py-2 rounded-xl bg-rose-600/80 hover:bg-rose-500 text-white font-black text-xs flex items-center justify-center gap-1 cursor-pointer transition"
                    >
                      <XCircle className="w-4 h-4" /> رفض مع ذكر السبب
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* TAB 3: SUBSCRIPTION PLANS & PRICING EDITOR */}
      {activeTab === 'plans' && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-6">
          <div className="flex items-center justify-between border-b border-slate-800 pb-4">
            <div>
              <h3 className="text-xl font-black text-white flex items-center gap-2">
                <DollarSign className="w-5 h-5 text-amber-400" />
                <span>تعديل أسعار باقات رادار والمدة</span>
              </h3>
              <p className="text-slate-400 text-xs mt-1">تحديث الأسعار ينعكس مباشرة في واجهة صفحة الاشتراكات للمسوقين.</p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            
            <div className="p-6 bg-slate-950 rounded-2xl border border-slate-800 space-y-3">
              <h4 className="text-base font-black text-white">الباقة الشهرية (شهر واحد)</h4>
              <p className="text-xs text-slate-400">تفعيل كامل لمدة 30 يوماً</p>
              <div>
                <label className="block text-xs text-slate-300 font-bold mb-1">السعر (جنيه مصري):</label>
                <input
                  type="number"
                  value={planPrices.monthly}
                  onChange={(e) => setPlanPrices({ ...planPrices, monthly: Number(e.target.value) || 500 })}
                  className="w-full p-3 bg-slate-900 border border-slate-800 rounded-xl text-white font-mono font-bold"
                />
              </div>
            </div>

            <div className="p-6 bg-slate-950 rounded-2xl border border-slate-800 space-y-3">
              <h4 className="text-base font-black text-white">خطة 3 أشهر (ربع سنوية)</h4>
              <p className="text-xs text-slate-400">تفعيل كامل لمدة 90 يوماً — وفّر 300 ج.م</p>
              <div>
                <label className="block text-xs text-slate-300 font-bold mb-1">السعر (جنيه مصري):</label>
                <input
                  type="number"
                  value={planPrices.quarterly}
                  onChange={(e) => setPlanPrices({ ...planPrices, quarterly: Number(e.target.value) || 1200 })}
                  className="w-full p-3 bg-slate-900 border border-slate-800 rounded-xl text-white font-mono font-bold"
                />
              </div>
            </div>

            <div className="p-6 bg-slate-950 rounded-2xl border border-amber-500/40 space-y-3">
              <h4 className="text-base font-black text-amber-400">خطة 12 شهراً (السنة كاملة + شهر مجاني)</h4>
              <p className="text-xs text-slate-400">تفعيل كامل لمدة 395 يوماً — وفّر 2000 ج.م</p>
              <div>
                <label className="block text-xs text-slate-300 font-bold mb-1">السعر (جنيه مصري):</label>
                <input
                  type="number"
                  value={planPrices.yearly}
                  onChange={(e) => setPlanPrices({ ...planPrices, yearly: Number(e.target.value) || 4000 })}
                  className="w-full p-3 bg-slate-900 border border-slate-800 rounded-xl text-white font-mono font-bold"
                />
              </div>
            </div>

          </div>

          <div className="pt-4 flex items-center justify-end gap-3">
            {plansSavedNotice && (
              <span className="text-xs font-bold text-emerald-400">{plansSavedNotice}</span>
            )}
            <button
              type="button"
              onClick={() => {
                try {
                  localStorage.setItem('radar_founder_plan_prices', JSON.stringify(planPrices));
                  window.dispatchEvent(new Event('radar_plan_prices_updated'));
                } catch {}
                const msg = 'تم حفظ وتحديث أسعار الباقات بنجاح وتطبيقها على جميع المستخدمين!';
                setPlansSavedNotice(msg);
                onShowToast?.(msg);
              }}
              className="px-6 py-3 bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs rounded-xl shadow-lg cursor-pointer transition"
            >
              حفظ الأسعار الجديدة في النظام ✅
            </button>
          </div>
        </div>
      )}

      {/* TAB 4: REPORTS */}
      {activeTab === 'reports' && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-6">
          <div className="flex items-center justify-between border-b border-slate-800 pb-4">
            <div>
              <h3 className="text-xl font-black text-white flex items-center gap-2">
                <FileText className="w-5 h-5 text-amber-400" />
                <span>التقارير المالية والتحليلات التنفيذية</span>
              </h3>
              <p className="text-slate-400 text-xs mt-1">تقارير أرباح المنصة والمؤشرات القياسية للأداء.</p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  const totalSubscribedAndTrial = activePaidCount + activeTrialCount;
                  const conversionPct =
                    totalSubscribedAndTrial > 0
                      ? Math.round((activePaidCount / totalSubscribedAndTrial) * 100)
                      : 0;
                  exportFinancialReportToPDF({
                    title: 'التقرير المالي والتحليلات التنفيذية',
                    periodLabel: 'الشهر الحالي (MRR)',
                    currency: 'ج.م',
                    totalRevenue: totalMRR,
                    totalNetProfit: Math.round(totalMRR * 0.85),
                    avgMarginPercent: totalMRR > 0 ? 85 : 0,
                    totalOrders: activePaidCount,
                    rows: [
                      {
                        dateStr: new Date().toISOString().slice(0, 10),
                        revenueEGP: totalMRR,
                        netProfitEGP: Math.round(totalMRR * 0.85),
                        profitMarginPercent: totalMRR > 0 ? 85 : 0,
                        ordersCount: activePaidCount,
                        buyBoxWinRatePercent: conversionPct,
                      },
                    ],
                  });
                }}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-black text-xs rounded-xl shadow-md flex items-center gap-2 transition cursor-pointer"
              >
                <FileText className="w-4 h-4" />
                <span>تصدير التقرير المالي (PDF)</span>
              </button>

              <button
                onClick={exportCsvReport}
                className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs rounded-xl shadow-md flex items-center gap-2 transition cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>تحميل التقرير المالي (CSV)</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="p-6 bg-slate-950 rounded-2xl border border-amber-500/30 space-y-2">
              <span className="text-slate-400 text-xs font-bold block">إجمالي الإيرادات المتوقعة هذا الشهر (MRR)</span>
              <div className="text-3xl font-black text-amber-400 font-mono">{totalMRR.toLocaleString()} ج.م</div>
              <p className="text-[11px] text-slate-400 font-bold">
                {activePaidCount > 0 ? `من إجمالي ${activePaidCount} اشتراك مدفوع نشط` : 'لا توجد اشتراكات مدفوعة نشطة حالياً'}
              </p>
            </div>

            <div className="p-6 bg-slate-950 rounded-2xl border border-slate-800 space-y-2">
              <span className="text-slate-400 text-xs font-bold block">متوسط الإيراد للمسوق (ARPU)</span>
              <div className="text-3xl font-black text-white font-mono">
                {activePaidCount > 0 ? Math.round(totalMRR / activePaidCount) : 0} ج.م
              </div>
              <p className="text-[11px] text-slate-400">محسوبة بناءً على المشتركين النشطين</p>
            </div>

            <div className="p-6 bg-slate-950 rounded-2xl border border-slate-800 space-y-2">
              <span className="text-slate-400 text-xs font-bold block">نسبة الاشتراك المدفوع إلى التجريبي</span>
              <div className="text-3xl font-black text-emerald-400 font-mono">
                {activePaidCount + activeTrialCount > 0
                  ? `${Math.round((activePaidCount / (activePaidCount + activeTrialCount)) * 100)}%`
                  : '0%'}
              </div>
              <p className="text-[11px] text-slate-400 font-bold">
                {activePaidCount} مدفوع / {activeTrialCount} تجريبي
              </p>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: IMAGE SEARCHES (ALL MARKETERS - FOUNDER ONLY) */}
      {activeTab === 'image_searches' && (
        <FounderImageSearchesPanel />
      )}

    </div>
  );
}
