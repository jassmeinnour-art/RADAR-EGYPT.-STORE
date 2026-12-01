import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Check,
  Clock,
  Copy,
  Upload,
  Send,
  Trash2,
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  Lock,
  Smartphone,
  CreditCard,
} from 'lucide-react';
import { useAuth, OWNER_EMAIL } from '../context/AuthContext';
import {
  useSubscription,
  SubscriptionPlanId,
} from '../hooks/useSubscription';
import { supabase } from '../lib/supabase';
import type { PaymentReceiptRecord } from './founder/FounderPaymentsPage';

interface SubscriptionsPageProps {
  onShowToast?: (msg: string) => void;
}

interface DisplayPlan {
  id: SubscriptionPlanId;
  title: string;
  audience: string;
  durationLabel: string;
  priceEGP: number;
  savingsText?: string;
  isRecommended?: boolean;
  features: string[];
}

const PLAN_PRICES_STORAGE_KEY = 'radar_founder_plan_prices';
const RECEIPTS_STORAGE_KEY = 'radar_founder_receipts';
const WALLET_NUMBER = '01097751352';

const TRIAL_OPEN_FEATURES = [
  'إضافة التجار وإدارة بياناتهم',
  'إضافة المنتجات يدوياً في الكتالوج',
  'عرض لوحة التحكم الرئيسية',
  'البحث في المنتجات المسجلة',
];

const TRIAL_LOCKED_FEATURES = [
  'سحب الطلبات والمنتجات عبر Amazon SP-API الحقيقي',
  'تتبع أسعار المنافسين المباشر',
  'اكتشاف المنافسين والفرص بالذكاء الاصطناعي',
  'تصدير تقارير Excel و PDF',
  'تنبيهات السعر الفورية',
];

export const SubscriptionsPage: React.FC<SubscriptionsPageProps> = ({
  onShowToast,
}) => {
  const { user, profile, isOwner } = useAuth();
  const subscriptionState = useSubscription(profile || null);
  const {
    status,
    isTrialActive,
    isTrialExpired,
    isSubscribed,
    isWhitelistedAdmin,
    trialRemainingTime,
    vodafoneCashWalletNumber,
    submitVodafoneCashPayment,
  } = subscriptionState;

  const walletNumber = vodafoneCashWalletNumber || WALLET_NUMBER;
  const userEmail = (user?.email || profile?.email || '').trim().toLowerCase();
  const isFounder = isOwner || userEmail === OWNER_EMAIL;

  const [customPrices, setCustomPrices] = useState<{
    monthly: number;
    quarterly: number;
    yearly: number;
  }>(() => {
    try {
      const saved = localStorage.getItem(PLAN_PRICES_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        return {
          monthly: Number(parsed.monthly) || 500,
          quarterly: Number(parsed.quarterly) || 1200,
          yearly: Number(parsed.yearly) || 4000,
        };
      }
    } catch {
      // safe fallback
    }
    return { monthly: 500, quarterly: 1200, yearly: 4000 };
  });

  useEffect(() => {
    const syncPrices = () => {
      try {
        const saved = localStorage.getItem(PLAN_PRICES_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          setCustomPrices({
            monthly: Number(parsed.monthly) || 500,
            quarterly: Number(parsed.quarterly) || 1200,
            yearly: Number(parsed.yearly) || 4000,
          });
        }
      } catch {
        // safe fallback
      }
    };
    window.addEventListener('radar_plan_prices_updated', syncPrices);
    return () => window.removeEventListener('radar_plan_prices_updated', syncPrices);
  }, []);

  const plans: DisplayPlan[] = useMemo(
    () => [
      {
        id: 'plan_1_month',
        title: 'شهري',
        audience: 'للمسوقين في البداية وتجربة التشغيل الكامل',
        durationLabel: 'شهر واحد',
        priceEGP: customPrices.monthly,
        features: [
          'جميع المزايا مفتوحة بالكامل',
          'سحب Amazon SP-API الحقيقي',
          'تتبع أسعار المنافسين واكتشافهم',
          'تصدير تقارير Excel و PDF وتنبيهات فورية',
        ],
      },
      {
        id: 'plan_3_months',
        title: 'ربع سنوي',
        audience: 'للمتاجر النشطة والمراقبة المستمرة',
        durationLabel: '3 شهور',
        priceEGP: customPrices.quarterly,
        savingsText: 'وفّر 300 ج.م',
        features: [
          'جميع المزايا مفتوحة بالكامل طوال 3 شهور',
          'توفير 300 ج.م مقارنة بالاشتراك الشهري',
          'مراقبة مستمرة لأسعار المنافسين',
          'تقارير الأرباح وتنبيهات السعر الفورية',
        ],
      },
      {
        id: 'plan_12_months',
        title: 'سنوي',
        audience: 'للفرق والوكالات لتحقيق أعلى توفير',
        durationLabel: '12 شهر + شهر مجاني',
        priceEGP: customPrices.yearly,
        savingsText: 'وفّر 2000 ج.م وشهر مجاني',
        isRecommended: true,
        features: [
          'جميع المزايا مفتوحة بالكامل لمدة سنة + شهر مجاني',
          'توفير 2,000 ج.م مقارنة بالباقة الشهرية',
          'اكتشاف المنافسين بالذكاء الاصطناعي بلا حدود',
          'تصدير كامل وتنبيهات فورية وأولوية الدعم',
        ],
      },
    ],
    [customPrices]
  );

  const [selectedPlanId, setSelectedPlanId] = useState<SubscriptionPlanId>('plan_12_months');
  const [transactionId, setTransactionId] = useState('');
  const [receiptPreviewUrl, setReceiptPreviewUrl] = useState<string | null>(null);
  const [receiptFileName, setReceiptFileName] = useState<string | null>(null);
  const [receiptFileSize, setReceiptFileSize] = useState<string | null>(null);
  const [copiedWallet, setCopiedWallet] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [formFeedback, setFormFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const [latestReceipt, setLatestReceipt] = useState<PaymentReceiptRecord | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const paymentSectionRef = useRef<HTMLElement | null>(null);

  const selectedPlan = useMemo(
    () => plans.find((p) => p.id === selectedPlanId) || plans[2],
    [plans, selectedPlanId]
  );

  // Load latest receipt status for current marketer (pending / approved / rejected + reason)
  useEffect(() => {
    let active = true;
    const loadLatestReceipt = async () => {
      let foundLocal: PaymentReceiptRecord | null = null;
      try {
        const raw = localStorage.getItem(RECEIPTS_STORAGE_KEY);
        if (raw) {
          const list: PaymentReceiptRecord[] = JSON.parse(raw);
          if (Array.isArray(list)) {
            foundLocal =
              list.find(
                (r) =>
                  userEmail &&
                  r.merchantEmail?.trim().toLowerCase() === userEmail
              ) || null;
          }
        }
      } catch {
        // ignore
      }

      if (active && foundLocal) {
        setLatestReceipt(foundLocal);
      }

      if (!userEmail) return;
      try {
        const { data, error } = await supabase
          .from('payment_receipts')
          .select('*')
          .eq('merchant_email', userEmail)
          .order('created_at', { ascending: false })
          .limit(1);

        if (!active || error || !Array.isArray(data) || data.length === 0) return;

        const row = data[0];
        setLatestReceipt({
          id: String(row.id),
          merchantName: row.merchant_name || profile?.displayName || userEmail,
          merchantEmail: row.merchant_email || userEmail,
          planName: row.plan_name || 'باقة اشتراك',
          amountEGP: Number(row.amount_egp || row.amount || 0),
          walletNumberUsed: row.wallet_number || walletNumber,
          transactionId: row.transaction_id || row.reference_number || '—',
          receiptImageUrl: row.receipt_image_url || row.receipt_url || '',
          status:
            row.status === 'approved' || row.status === 'rejected'
              ? row.status
              : 'pending',
          rejectionReason: row.rejection_reason || undefined,
          submittedAt: row.submitted_at || row.created_at || new Date().toISOString(),
        });
      } catch {
        // safe fallback if table doesn't exist yet
      }
    };

    loadLatestReceipt();
    return () => {
      active = false;
    };
  }, [userEmail, profile?.displayName, walletNumber]);

  const handleCopyWallet = () => {
    navigator.clipboard?.writeText(walletNumber);
    setCopiedWallet(true);
    onShowToast?.(`تم نسخ رقم المحفظة ${walletNumber}`);
    window.setTimeout(() => setCopiedWallet(false), 2200);
  };

  const handleSelectPlan = (planId: SubscriptionPlanId, scrollToPayment = false) => {
    setSelectedPlanId(planId);
    setFormFeedback(null);
    if (scrollToPayment && typeof paymentSectionRef.current?.scrollIntoView === 'function') {
      paymentSectionRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      const msg = 'يرجى اختيار ملف صورة صالح لإيصال التحويل (PNG أو JPG أو WEBP).';
      setFormFeedback({ type: 'error', message: msg });
      onShowToast?.(msg);
      return;
    }

    const sizeKB = Math.round(file.size / 1024);
    const formattedSize =
      sizeKB > 1024 ? `${(sizeKB / 1024).toFixed(2)} MB` : `${sizeKB} KB`;

    const reader = new FileReader();
    reader.onload = (ev) => {
      const dataUrl = ev.target?.result as string;
      if (dataUrl) {
        setReceiptPreviewUrl(dataUrl);
        setReceiptFileName(file.name);
        setReceiptFileSize(formattedSize);
        setFormFeedback(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleClearReceipt = () => {
    setReceiptPreviewUrl(null);
    setReceiptFileName(null);
    setReceiptFileSize(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleSubmitForReview = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormFeedback(null);

    if (!receiptPreviewUrl) {
      const msg = 'يرجى رفع صورة إيصال التحويل أولاً قبل الإرسال للمراجعة.';
      setFormFeedback({ type: 'error', message: msg });
      onShowToast?.(msg);
      return;
    }

    const cleanTxId =
      transactionId.trim() || `VF-${Date.now().toString().slice(-8)}`;
    const marketerName =
      profile?.displayName ||
      user?.displayName ||
      userEmail.split('@')[0] ||
      'مسوق';

    setIsSubmitting(true);
    try {
      const res = await submitVodafoneCashPayment({
        planId: selectedPlan.id,
        amountEGP: selectedPlan.priceEGP,
        transactionId: cleanTxId,
        receiptImageUrl: receiptPreviewUrl,
        receiptFileName: receiptFileName || 'receipt.jpg',
        merchantId: user?.uid || profile?.uid,
        merchantName: marketerName,
      });

      const newReceipt: PaymentReceiptRecord = {
        id: `rcpt-${Date.now()}`,
        merchantName: marketerName,
        merchantEmail: userEmail || 'marketer@radaregypt.store',
        planName: `${selectedPlan.title} (${selectedPlan.durationLabel})`,
        amountEGP: selectedPlan.priceEGP,
        walletNumberUsed: walletNumber,
        transactionId: cleanTxId,
        receiptImageUrl: receiptPreviewUrl,
        status: 'pending',
        submittedAt: new Date().toISOString(),
      };

      // Persist in localStorage so founder/payments picks it up cleanly
      try {
        const existingRaw = localStorage.getItem(RECEIPTS_STORAGE_KEY);
        const existingList: PaymentReceiptRecord[] = existingRaw
          ? JSON.parse(existingRaw)
          : [];
        const updatedList = [
          newReceipt,
          ...(Array.isArray(existingList) ? existingList : []),
        ];
        localStorage.setItem(RECEIPTS_STORAGE_KEY, JSON.stringify(updatedList));
      } catch {
        // safe fallback
      }

      // Persist to Supabase payment_receipts table when available
      try {
        await supabase.from('payment_receipts').insert([
          {
            user_id: user?.uid || profile?.uid || null,
            merchant_name: newReceipt.merchantName,
            merchant_email: newReceipt.merchantEmail,
            plan_id: selectedPlan.id,
            plan_name: newReceipt.planName,
            amount_egp: newReceipt.amountEGP,
            wallet_number: walletNumber,
            transaction_id: cleanTxId,
            receipt_image_url: receiptPreviewUrl,
            status: 'pending',
            submitted_at: newReceipt.submittedAt,
          },
        ]);
      } catch {
        // safe fallback when Supabase table is offline
      }

      setLatestReceipt(newReceipt);
      const okMsg =
        'تم إرسال إيصال التحويل للمراجعة بنجاح. سيتم تفعيل اشتراكك فور اعتماد المؤسس.';
      setFormFeedback({ type: 'success', message: okMsg });
      onShowToast?.(res?.message || okMsg);
      setTransactionId('');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="w-full max-w-6xl mx-auto space-y-8 overflow-x-hidden"
      dir="rtl"
    >
      {/* Page Header */}
      <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[var(--card-border)] pb-5">
        <div className="space-y-1.5 min-w-0">
          <p className="text-xs font-bold text-amber-500">
            الاشتراكات وتفعيل الحساب
          </p>
          <h1 className="text-2xl sm:text-3xl font-black text-[var(--text-primary)] leading-tight">
            خطط الاشتراك والدفع عبر فودافون كاش
          </h1>
          <p className="text-sm text-[var(--text-secondary)] max-w-2xl">
            ابدأ بفترة تجريبية مجانية لمدة 3 أيام، واختر الباقة المناسبة لمتجرك لتفعيل جميع أدوات رادار بالكامل.
          </p>
        </div>

        <div className="text-xs font-bold text-[var(--text-secondary)] shrink-0 tabular-nums">
          {isFounder ? (
            <span className="text-amber-500">حساب المؤسس · جميع المزايا مفتوحة</span>
          ) : isSubscribed ? (
            <span className="text-emerald-500">حالة الحساب · اشتراك نشط</span>
          ) : status === 'pending_verification' ? (
            <span className="text-sky-500">حالة الحساب · قيد المراجعة</span>
          ) : isTrialActive ? (
            <span className="text-emerald-500">
              فترة تجريبية · باقي {trialRemainingTime.days} يوم و {trialRemainingTime.hours} ساعة
            </span>
          ) : (
            <span className="text-rose-500">انتهت الفترة التجريبية (3 أيام)</span>
          )}
        </div>
      </header>

      {/* SECTION 1 (TOP): 3-Day Free Trial Overview */}
      <section
        aria-labelledby="trial-section-heading"
        className="rounded-2xl border border-[var(--card-border)] bg-[var(--card-bg)] p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-[var(--card-border)] pb-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0 mt-0.5">
              <Clock className="w-5 h-5" />
            </div>
            <div className="space-y-1 min-w-0">
              <h2
                id="trial-section-heading"
                className="text-lg sm:text-xl font-black text-[var(--text-primary)]"
              >
                فترة تجريبية 3 أيام
              </h2>
              <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-relaxed">
                {isFounder || isWhitelistedAdmin
                  ? 'حساب المؤسس يتمتع بصلاحيات كاملة ودائمة بدون قيود فترة تجريبية.'
                  : isTrialExpired
                  ? 'انتهت مدة الـ 3 أيام التجريبية لحسابك. اختر باقة من الأسفل وحوّل الاشتراك لإعادة فتح جميع المزايا.'
                  : 'أول 3 أيام من إنشاء الحساب تتيح لك الأدوات الأساسية مجاناً، ويمكنك الترقية في أي وقت لفتح المزايا المتقدمة.'}
              </p>
            </div>
          </div>

          <div className="shrink-0 text-right md:text-left tabular-nums">
            {isFounder || isWhitelistedAdmin ? (
              <span className="text-sm font-black text-amber-500">وصول دائم للمؤسس</span>
            ) : isSubscribed ? (
              <span className="text-sm font-black text-emerald-500">الاشتراك مفعل بالكامل</span>
            ) : isTrialActive ? (
              <div className="space-y-0.5">
                <div className="text-xs text-[var(--text-secondary)]">الوقت المتبقي من التجربة</div>
                <div className="text-base font-black text-emerald-500 font-mono">
                  {trialRemainingTime.days} يوم · {trialRemainingTime.hours} ساعة
                </div>
              </div>
            ) : (
              <div className="space-y-0.5">
                <div className="text-xs text-[var(--text-secondary)]">حالة التجربة</div>
                <div className="text-sm font-black text-rose-500">منتهية — اشترك للمتابعة</div>
              </div>
            )}
          </div>
        </div>

        {/* Unlocked vs Paid Features */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-1">
          <div className="space-y-2.5">
            <h3 className="text-xs font-black text-emerald-500 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>مفتوح خلال الفترة التجريبية (3 أيام)</span>
            </h3>
            <ul className="space-y-2 text-xs sm:text-sm text-[var(--text-secondary)]">
              {TRIAL_OPEN_FEATURES.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <Check className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-2.5 md:border-r md:border-[var(--card-border)] md:pr-6">
            <h3 className="text-xs font-black text-amber-500 flex items-center gap-1.5">
              <Lock className="w-4 h-4 shrink-0" />
              <span>تُفتح بالكامل عند الاشتراك</span>
            </h3>
            <ul className="space-y-2 text-xs sm:text-sm text-[var(--text-secondary)]">
              {TRIAL_LOCKED_FEATURES.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <ShieldCheck className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* SECTION 2 (MIDDLE): 3 Subscription Plans */}
      <section aria-labelledby="plans-section-heading" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2
              id="plans-section-heading"
              className="text-lg sm:text-xl font-black text-[var(--text-primary)]"
            >
              اختر باقة الاشتراك المناسبة
            </h2>
            <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
              جميع الباقات تفتح كافة مزايا رادار بدون قيود — التفعيل يبدأ من تاريخ مراجعة واعتماد التحويل.
            </p>
          </div>
          <div className="text-xs font-bold text-[var(--text-secondary)] tabular-nums shrink-0">
            الباقة المختارة:{' '}
            <span className="text-amber-500 font-black">
              {selectedPlan.title} ({selectedPlan.priceEGP.toLocaleString()} ج.م)
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-5 items-stretch">
          {plans.map((plan) => {
            const isSelected = selectedPlanId === plan.id;
            return (
              <article
                key={plan.id}
                onClick={() => handleSelectPlan(plan.id, false)}
                className={`rounded-2xl border p-5 sm:p-6 flex flex-col justify-between gap-5 cursor-pointer transition-all bg-[var(--card-bg)] min-w-0 ${
                  isSelected
                    ? 'border-amber-500 ring-2 ring-amber-500/25'
                    : plan.isRecommended
                    ? 'border-amber-500/50 hover:border-amber-500'
                    : 'border-[var(--card-border)] hover:border-amber-500/60'
                }`}
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="text-lg font-black text-[var(--text-primary)]">
                          {plan.title}
                        </h3>
                        {plan.isRecommended && (
                          <span className="text-[11px] font-black text-amber-500">
                            · الأعلى توفيراً
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                        {plan.audience}
                      </p>
                    </div>

                    <div
                      className={`w-6 h-6 rounded-full border-2 flex items-center justify-center shrink-0 mt-0.5 ${
                        isSelected
                          ? 'border-amber-500 bg-amber-500 text-slate-950'
                          : 'border-[var(--card-border)]'
                      }`}
                    >
                      {isSelected && <Check className="w-3.5 h-3.5" />}
                    </div>
                  </div>

                  {/* Price & Duration */}
                  <div className="py-3 border-y border-[var(--card-border)] space-y-1">
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="text-3xl font-black text-[var(--text-primary)] font-mono tabular-nums">
                        {plan.priceEGP.toLocaleString()} ج.م
                      </span>
                      <span className="text-xs font-bold text-[var(--text-secondary)]">
                        / {plan.durationLabel}
                      </span>
                    </div>
                    {plan.savingsText && (
                      <p className="text-xs font-black text-emerald-500">
                        {plan.savingsText}
                      </p>
                    )}
                  </div>

                  {/* Features */}
                  <ul className="space-y-2 text-xs sm:text-sm text-[var(--text-secondary)]">
                    {plan.features.map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <button
                  type="button"
                  aria-pressed={isSelected}
                  onClick={(e) => {
                    e.stopPropagation();
                    handleSelectPlan(plan.id, true);
                  }}
                  className={`w-full min-h-[44px] py-2.5 px-4 rounded-xl text-xs sm:text-sm font-black transition cursor-pointer ${
                    isSelected
                      ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                      : 'bg-[var(--surface-subtle)] hover:bg-amber-500 hover:text-slate-950 text-[var(--text-primary)] border border-[var(--card-border)]'
                  }`}
                >
                  {isSelected ? 'الباقة المختارة للدفع ✓' : `اختر الباقة (${plan.priceEGP.toLocaleString()} ج.م)`}
                </button>
              </article>
            );
          })}
        </div>
      </section>

      {/* SECTION 3 (BOTTOM): Vodafone Cash Payment + Receipt Upload + Submit for Review */}
      <section
        ref={paymentSectionRef}
        aria-labelledby="payment-section-heading"
        className="rounded-2xl border border-[var(--card-border)] bg-[var(--card-bg)] p-5 sm:p-7 space-y-6"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[var(--card-border)] pb-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0 mt-0.5">
              <CreditCard className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h2
                id="payment-section-heading"
                className="text-lg sm:text-xl font-black text-[var(--text-primary)]"
              >
                الدفع اليدوي عبر محفظة فودافون كاش
              </h2>
              <p className="text-xs sm:text-sm text-[var(--text-secondary)]">
                حوّل على محفظة {walletNumber} وارفع صورة إيصال التحويل هنا لمراجعتها وتفعيل الاشتراك.
              </p>
            </div>
          </div>

          <div className="text-xs sm:text-sm font-black text-amber-500 font-mono tabular-nums shrink-0">
            المطلوب سداده: {selectedPlan.priceEGP.toLocaleString()} ج.م
          </div>
        </div>

        {/* Latest Receipt Status Banner (Pending / Approved / Rejected with reason) */}
        {latestReceipt && (
          <div
            role="status"
            className={`p-4 rounded-xl border text-xs sm:text-sm flex items-start gap-3 ${
              latestReceipt.status === 'approved'
                ? 'bg-emerald-500/10 border-emerald-500/40 text-[var(--text-primary)]'
                : latestReceipt.status === 'rejected'
                ? 'bg-rose-500/10 border-rose-500/40 text-[var(--text-primary)]'
                : 'bg-sky-500/10 border-sky-500/40 text-[var(--text-primary)]'
            }`}
          >
            {latestReceipt.status === 'approved' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0 mt-0.5" />
            ) : latestReceipt.status === 'rejected' ? (
              <AlertCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
            ) : (
              <Clock className="w-5 h-5 text-sky-500 shrink-0 mt-0.5" />
            )}
            <div className="space-y-1 min-w-0">
              <div className="font-black">
                {latestReceipt.status === 'approved'
                  ? 'تم قبول الإيصال وتفعيل اشتراكك بنجاح'
                  : latestReceipt.status === 'rejected'
                  ? 'تم رفض إيصال التحويل السابق'
                  : 'طلب الاشتراك قيد المراجعة من المؤسس'}
              </div>
              <div className="text-xs text-[var(--text-secondary)] tabular-nums">
                الباقة: {latestReceipt.planName} · المبلغ: {latestReceipt.amountEGP.toLocaleString()} ج.م · رقم العملية: {latestReceipt.transactionId}
              </div>
              {latestReceipt.status === 'rejected' && latestReceipt.rejectionReason && (
                <div className="text-xs font-bold text-rose-500 pt-1">
                  سبب الرفض: {latestReceipt.rejectionReason} — يمكنك رفع صورة إيصال جديدة أدناه.
                </div>
              )}
            </div>
          </div>
        )}

        {/* Wallet Number & Payment Instruction Row */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-5 space-y-4">
            <div className="p-4 sm:p-5 rounded-xl border border-emerald-500/40 bg-emerald-500/5 space-y-3">
              <div className="flex items-center gap-2 text-xs font-black text-emerald-500">
                <Smartphone className="w-4 h-4 shrink-0" />
                <span>فودافون كاش — باسم المؤسس</span>
              </div>

              <div className="text-xs sm:text-sm font-bold text-[var(--text-primary)] leading-relaxed">
                حوّل مبلغ الاشتراك على محفظة{' '}
                <span className="font-mono font-black text-emerald-500" dir="ltr">
                  {walletNumber}
                </span>{' '}
                وارفع صورة إيصال التحويل هنا
              </div>

              <div className="flex items-center justify-between gap-3 pt-2 border-t border-[var(--card-border)] flex-wrap">
                <span
                  className="text-2xl sm:text-3xl font-black font-mono tracking-wider text-[var(--text-primary)] tabular-nums"
                  dir="ltr"
                >
                  {walletNumber}
                </span>
                <button
                  type="button"
                  onClick={handleCopyWallet}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-black flex items-center gap-2 transition cursor-pointer whitespace-nowrap shrink-0"
                >
                  {copiedWallet ? (
                    <Check className="w-4 h-4" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                  <span>{copiedWallet ? 'تم النسخ ✓' : 'نسخ رقم المحفظة'}</span>
                </button>
              </div>
            </div>

            <div className="space-y-1.5 text-xs text-[var(--text-secondary)] leading-relaxed">
              <p>• الباقة المحددة: <strong className="text-[var(--text-primary)]">{selectedPlan.title} ({selectedPlan.durationLabel})</strong></p>
              <p>• القيمة المطلوبة: <strong className="text-amber-500 font-mono tabular-nums">{selectedPlan.priceEGP.toLocaleString()} ج.م</strong></p>
              <p>• الدفع يدوي بالكامل عبر محفظة فودافون كاش ويتم التفعيل من لوحة المؤسس فور مراجعة الإيصال.</p>
            </div>
          </div>

          {/* Receipt Upload & Submit Form */}
          <form
            onSubmit={handleSubmitForReview}
            className="lg:col-span-7 space-y-4"
          >
            <div>
              <label
                htmlFor="subscription-tx-id"
                className="block text-xs font-bold text-[var(--text-primary)] mb-1.5"
              >
                رقم عملية التحويل (اختياري)
              </label>
              <input
                id="subscription-tx-id"
                type="text"
                dir="ltr"
                value={transactionId}
                onChange={(e) => setTransactionId(e.target.value)}
                placeholder="مثال: 00482910384"
                className="w-full min-h-[44px] px-3.5 rounded-xl bg-[var(--input-bg)] border border-[var(--input-border)] text-[var(--input-text)] placeholder-[var(--input-placeholder)] font-mono text-sm focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="space-y-2">
              <label
                htmlFor="subscription-receipt-upload"
                className="block text-xs font-bold text-[var(--text-primary)]"
              >
                صورة إيصال التحويل
              </label>

              <input
                ref={fileInputRef}
                id="subscription-receipt-upload"
                type="file"
                accept="image/*"
                onChange={handleFileChange}
                className="hidden"
              />

              {!receiptPreviewUrl ? (
                <label
                  htmlFor="subscription-receipt-upload"
                  className="w-full p-6 rounded-xl border-2 border-dashed border-[var(--card-border)] hover:border-amber-500 bg-[var(--surface-subtle)] transition flex flex-col items-center justify-center gap-2 cursor-pointer text-center min-h-[140px]"
                >
                  <Upload className="w-7 h-7 text-amber-500" />
                  <span className="text-xs sm:text-sm font-black text-[var(--text-primary)]">
                    اضغط لرفع صورة إيصال التحويل
                  </span>
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    يدعم صور PNG و JPG و WEBP
                  </span>
                </label>
              ) : (
                <div className="p-3.5 rounded-xl border border-emerald-500/50 bg-[var(--surface-subtle)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src={receiptPreviewUrl}
                      alt="معاينة صورة إيصال التحويل"
                      className="w-16 h-16 object-cover rounded-lg border border-emerald-500/40 shrink-0"
                    />
                    <div className="space-y-0.5 min-w-0">
                      <div className="text-xs font-black text-emerald-500">
                        تم إرفاق صورة الإيصال ✓
                      </div>
                      <div className="text-xs font-mono text-[var(--text-primary)] truncate max-w-[200px] sm:max-w-[260px]">
                        {receiptFileName}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary)]">
                        {receiptFileSize}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <label
                      htmlFor="subscription-receipt-upload"
                      className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[var(--card-bg)] border border-[var(--card-border)] hover:border-amber-500 text-xs font-bold text-[var(--text-primary)] cursor-pointer flex items-center"
                    >
                      تغيير الصورة
                    </label>
                    <button
                      type="button"
                      onClick={handleClearReceipt}
                      aria-label="حذف صورة الإيصال"
                      className="min-h-[38px] min-w-[38px] p-2 rounded-lg border border-rose-500/30 text-rose-500 hover:bg-rose-500/10 cursor-pointer flex items-center justify-center"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>

            {formFeedback && (
              <div
                role="alert"
                className={`p-3 rounded-xl text-xs font-bold border ${
                  formFeedback.type === 'success'
                    ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-500'
                    : 'bg-rose-500/10 border-rose-500/40 text-rose-500'
                }`}
              >
                {formFeedback.message}
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full min-h-[48px] py-3 px-6 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-sm flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-60"
            >
              <Send className="w-4 h-4 shrink-0" />
              <span>
                {isSubmitting ? 'جاري إرسال الإيصال...' : 'إرسال للمراجعة'}
              </span>
            </button>
          </form>
        </div>
      </section>
    </div>
  );
};

export default SubscriptionsPage;
