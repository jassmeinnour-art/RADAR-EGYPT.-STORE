import React, { useState, useEffect } from 'react';
import { AlertCircle, Zap, ArrowLeft } from 'lucide-react';
import { supabase } from '../lib/supabase';

interface OpportunitySummary {
  id: string;
  title: string;
  description: string;
}

export const OpportunityRadar: React.FC<{ onClick?: () => void }> = ({ onClick }) => {
  const [opportunities, setOpportunities] = useState<OpportunitySummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const loadFromSupabase = async () => {
      try {
        const [prodRes, compRes] = await Promise.all([
          supabase.from('products').select('*'),
          supabase.from('competitor_prices').select('*'),
        ]);
        if (!active) return;

        const products = Array.isArray(prodRes.data) ? prodRes.data : [];
        const comps = Array.isArray(compRes.data) ? compRes.data : [];
        const found: OpportunitySummary[] = [];

        products.forEach((p: any) => {
          const myPrice = Number(p.price || p.current_price || 0);
          if (myPrice <= 0) return;

          const matchedComps = comps.filter(
            (c: any) =>
              String(c.product_id) === String(p.id) ||
              (c.sku && p.sku && String(c.sku).trim() === String(p.sku).trim())
          );

          if (matchedComps.length > 0) {
            const lowest = Math.min(
              ...matchedComps.map((c: any) => Number(c.price || c.competitor_price || Infinity))
            );
            if (lowest !== Infinity && myPrice < lowest && lowest - myPrice > 20) {
              found.push({
                id: `opp-${p.id}`,
                title: p.name || p.title || 'فرصة تسعير',
                description: `سعرك أقل من أرخص منافس بـ ${Math.round(lowest - myPrice).toLocaleString()} ج.م — يمكن رفع الهامش`,
              });
            }
          }
        });

        setOpportunities(found.slice(0, 3));
      } catch {
        if (active) setOpportunities([]);
      } finally {
        if (active) setIsLoading(false);
      }
    };

    loadFromSupabase();
    return () => {
      active = false;
    };
  }, []);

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
      className="bg-slate-900/90 border border-slate-800 hover:border-amber-500/50 hover:bg-slate-900 rounded-2xl p-6 shadow-xl space-y-4 h-full flex flex-col justify-between transition-all cursor-pointer text-right"
      dir="rtl"
    >
      <div>
        <div className="flex items-center justify-between border-b border-slate-800 pb-4 mb-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-amber-500/20 text-amber-400 rounded-xl">
              <Zap className="w-6 h-6" />
            </div>
            <h2 className="text-xl font-bold text-white">رادار الفرص الذكي (مرصاد)</h2>
          </div>
          <ArrowLeft className="w-4 h-4 text-amber-400 shrink-0" />
        </div>

        {isLoading ? (
          <p className="text-slate-400 text-xs">جاري فحص الفرص الحية...</p>
        ) : opportunities.length === 0 ? (
          <p className="text-slate-400 text-xs">لا توجد بيانات حالياً.</p>
        ) : (
          <div className="space-y-2.5">
            {opportunities.map((op) => (
              <div key={op.id} className="bg-slate-950 p-3 rounded-xl border border-slate-800 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <h4 className="font-bold text-xs text-white truncate">{op.title}</h4>
                  <p className="text-[11px] text-slate-400 truncate">{op.description}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mt-4 pt-3 border-t border-slate-800/80 text-xs font-bold text-amber-400 flex items-center justify-between">
        <span>الفرص المكتشفة:</span>
        <span className="font-mono">{opportunities.length} فرصة</span>
      </div>
    </div>
  );
};
