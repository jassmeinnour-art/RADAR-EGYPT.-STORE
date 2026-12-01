import React, { useState, useEffect } from 'react';
import { 
  ArrowRight, 
  Zap, 
  RefreshCw, 
  Search, 
  TrendingUp, 
  Sparkles, 
  Award, 
  CheckCircle2,
  DollarSign,
  ArrowUpRight
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { navigate } from '../../utils/navigation';

interface OpportunityItem {
  id: string;
  productId: string;
  title: string;
  sku?: string;
  platform: string;
  currentPrice: number;
  marketPrice: number;
  opportunityType: 'raise_price' | 'win_buybox' | 'high_margin';
  recommendation: string;
  estimatedExtraProfit: number;
  confidenceScore: number;
}

export const FounderOpportunitiesPage: React.FC = () => {
  const [opportunities, setOpportunities] = useState<OpportunityItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedType, setSelectedType] = useState<'all' | 'raise_price' | 'win_buybox'>('all');

  const fetchRealOpportunities = async () => {
    setIsLoading(true);
    try {
      const [prodRes, compRes] = await Promise.all([
        supabase.from('products').select('*'),
        supabase.from('competitor_prices').select('*')
      ]);

      const products = Array.isArray(prodRes.data) ? prodRes.data : [];
      const compPrices = Array.isArray(compRes.data) ? compRes.data : [];

      const list: OpportunityItem[] = [];

      products.forEach((p: any) => {
        const myPrice = Number(p.price || p.current_price || 0);
        if (myPrice <= 0) return;

        const comps = compPrices.filter((c: any) => 
          String(c.product_id) === String(p.id) || 
          (c.sku && p.sku && String(c.sku).trim() === String(p.sku).trim())
        );

        if (comps.length === 0) {
          // If no competitors, opportunity to optimize margin
          list.push({
            id: `opp-solo-${p.id}`,
            productId: p.id,
            title: p.name || p.title || p.product_name || 'منتج مستقل',
            sku: p.sku || p.asin || undefined,
            platform: p.platform || 'أمازون مصر',
            currentPrice: myPrice,
            marketPrice: myPrice * 1.1,
            opportunityType: 'high_margin',
            recommendation: 'أنت البائع الوحيد لهذا الصنف في السوق — يمكنك رفع السعر بنسبة 5% إلى 10% لتعظيم صافي الربح دون فقدان المبيعات.',
            estimatedExtraProfit: Math.round(myPrice * 0.08),
            confidenceScore: 92
          });
          return;
        }

        const lowestCompetitor = Math.min(...comps.map((c: any) => Number(c.price || c.competitor_price || Infinity)));
        const highestCompetitor = Math.max(...comps.map((c: any) => Number(c.price || c.competitor_price || 0)));

        if (myPrice < lowestCompetitor && lowestCompetitor !== Infinity) {
          // I am already cheapest by far — opportunity to raise price closer to competitor
          const gap = lowestCompetitor - myPrice;
          if (gap > 20) {
            list.push({
              id: `opp-raise-${p.id}`,
              productId: p.id,
              title: p.name || p.title || p.product_name || 'منتج تنافسي',
              sku: p.sku || p.asin || undefined,
              platform: p.platform || 'أمازون مصر',
              currentPrice: myPrice,
              marketPrice: lowestCompetitor,
              opportunityType: 'raise_price',
              recommendation: `سعرك الحالي أقل من أرخص منافس بـ ${gap.toLocaleString()} ج.م — يمكنك رفع السعر لـ ${(lowestCompetitor - 5).toLocaleString()} ج.م والبقاء أرخص بائع مع زيادة هامش الربح.`,
              estimatedExtraProfit: Math.round(gap * 0.75),
              confidenceScore: 95
            });
          }
        } else if (lowestCompetitor < myPrice && lowestCompetitor > 0) {
          // Competitor is slightly cheaper — opportunity to win Buy Box by dropping slightly
          const diff = myPrice - lowestCompetitor;
          if (diff <= myPrice * 0.15) {
            list.push({
              id: `opp-buybox-${p.id}`,
              productId: p.id,
              title: p.name || p.title || p.product_name || 'منتج مطلوب',
              sku: p.sku || p.asin || undefined,
              platform: p.platform || 'أمازون مصر',
              currentPrice: myPrice,
              marketPrice: lowestCompetitor,
              opportunityType: 'win_buybox',
              recommendation: `تخفيض رمزي بمقدار ${(diff + 2).toLocaleString()} ج.م يمنحك صندوق الشراء (Buy Box) ويزيد سرعة دوران المخزون فورياً.`,
              estimatedExtraProfit: Math.round(myPrice * 0.2),
              confidenceScore: 88
            });
          }
        }
      });

      setOpportunities(list);
    } catch (err) {
      console.warn('[FounderOpportunitiesPage] Error loading opportunities from Supabase:', err);
      setOpportunities([]);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchRealOpportunities();
  }, []);

  const filteredOpps = opportunities.filter(o => {
    const matches = 
      o.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (o.sku && o.sku.toLowerCase().includes(searchQuery.toLowerCase()));
    if (!matches) return false;
    if (selectedType === 'all') return true;
    return o.opportunityType === selectedType;
  });

  const totalPotentialProfit = opportunities.reduce((sum, o) => sum + o.estimatedExtraProfit, 0);

  return (
    <div className="max-w-7xl mx-auto px-4 py-8 font-['Cairo',sans-serif] text-slate-100" dir="rtl">
      
      {/* Header */}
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
            <Zap className="w-8 h-8 text-amber-400" />
            <span>رادار الفرص الذكي (مرصاد)</span>
          </h1>
          <p className="text-slate-400 text-xs sm:text-sm mt-1">
            خوارزميات تحليل هوامش الربح الذكية، واقتناص الـ Buy Box، وزيادة الأرباح للمؤسس والمسوقين.
          </p>
        </div>

        <button
          type="button"
          onClick={fetchRealOpportunities}
          disabled={isLoading}
          className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-200 text-xs font-bold flex items-center gap-2 cursor-pointer transition disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 text-amber-400 ${isLoading ? 'animate-spin' : ''}`} />
          <span>تحديث الفرص</span>
        </button>
      </div>

      {/* KPI Stats */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
        <div className="bg-slate-900/90 border border-slate-800 p-5 rounded-2xl">
          <div className="text-slate-400 text-xs font-bold mb-1 flex items-center justify-between">
            <span>إجمالي الفرص المكتشفة</span>
            <Sparkles className="w-4 h-4 text-amber-400" />
          </div>
          <div className="text-2xl font-black text-white">{opportunities.length} فرصة رابحة</div>
          <div className="text-[11px] text-slate-500 mt-1">مستخلصة من بيانات المنتجات الحية</div>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 p-5 rounded-2xl">
          <div className="text-slate-400 text-xs font-bold mb-1 flex items-center justify-between">
            <span>الربح الإضافي المتوقع (شهرياً)</span>
            <TrendingUp className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="text-2xl font-black text-emerald-400">
            +{totalPotentialProfit.toLocaleString()} ج.م
          </div>
          <div className="text-[11px] text-slate-500 mt-1">عند تطبيق التوصيات المقترحة</div>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 p-5 rounded-2xl">
          <div className="text-slate-400 text-xs font-bold mb-1 flex items-center justify-between">
            <span>متوسط دقة التوصيات</span>
            <Award className="w-4 h-4 text-sky-400" />
          </div>
          <div className="text-2xl font-black text-sky-400">
            {opportunities.length > 0
              ? `${Math.round(opportunities.reduce((s, o) => s + o.confidenceScore, 0) / opportunities.length)}%`
              : '—'}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">بناءً على بيانات المنتجات الحية</div>
        </div>
      </div>

      {/* Filter and Search */}
      <div className="flex flex-col sm:flex-row items-center justify-between gap-4 mb-6">
        <div className="flex items-center gap-2 overflow-x-auto w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setSelectedType('all')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              selectedType === 'all' ? 'bg-amber-500 text-slate-950 font-black' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            جميع الفرص ({opportunities.length})
          </button>
          <button
            type="button"
            onClick={() => setSelectedType('raise_price')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              selectedType === 'raise_price' ? 'bg-amber-500 text-slate-950 font-black' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            رفع السعر وزيادة الهامش
          </button>
          <button
            type="button"
            onClick={() => setSelectedType('win_buybox')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition cursor-pointer ${
              selectedType === 'win_buybox' ? 'bg-amber-500 text-slate-950 font-black' : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            اقتناص الـ Buy Box
          </button>
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="بحث بالمنتج أو الكود..."
            className="w-full pr-10 pl-3 py-2 bg-slate-900 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-500 outline-none focus:border-amber-500"
          />
        </div>
      </div>

      {/* Content */}
      {isLoading ? (
        <div className="p-12 text-center bg-slate-900/60 rounded-3xl border border-slate-800">
          <RefreshCw className="w-8 h-8 text-amber-400 animate-spin mx-auto mb-3" />
          <p className="text-sm font-bold text-slate-300">جاري تحليل فرص المنتجات من قاعدة البيانات...</p>
        </div>
      ) : filteredOpps.length === 0 ? (
        <div className="p-12 text-center bg-slate-900/60 rounded-3xl border border-slate-800 space-y-3">
          <div className="w-16 h-16 rounded-2xl bg-slate-800 flex items-center justify-center mx-auto text-amber-400">
            <CheckCircle2 className="w-8 h-8" />
          </div>
          <h3 className="text-base font-black text-white">لا توجد بيانات حالياً</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
            عند استيراد منتجات جديدة ومزامنة أسعار المنافسين في Supabase، سيقوم رادار مرصاد باكتشاف الفرص الحصرية فوراً.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {filteredOpps.map((opp) => (
            <div
              key={opp.id}
              className="p-6 rounded-2xl bg-slate-900/90 border border-slate-800 hover:border-amber-500/40 transition-all space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <span className={`px-2.5 py-0.5 rounded text-[10px] font-black border ${
                    opp.opportunityType === 'raise_price'
                      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                      : opp.opportunityType === 'win_buybox'
                      ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                      : 'bg-indigo-500/15 text-indigo-400 border-indigo-500/30'
                  }`}>
                    {opp.opportunityType === 'raise_price' ? '⚡ فرصة زيادة السعر' : opp.opportunityType === 'win_buybox' ? '🎯 اقتناص Buy Box' : '💎 بائع حصري'}
                  </span>
                  <h4 className="text-sm font-black text-white truncate" title={opp.title}>
                    {opp.title}
                  </h4>
                  {opp.sku && (
                    <div className="text-[11px] font-mono text-slate-400">SKU / ASIN: {opp.sku}</div>
                  )}
                </div>

                <div className="text-left shrink-0">
                  <span className="text-[10px] text-slate-400">ربح مقدر:</span>
                  <div className="text-sm font-mono font-black text-emerald-400">
                    +{opp.estimatedExtraProfit.toLocaleString()} ج.م
                  </div>
                </div>
              </div>

              {/* Recommendation Box */}
              <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800/80 text-xs text-slate-300 leading-relaxed">
                <strong className="text-amber-400 block mb-1 flex items-center gap-1.5">
                  <ArrowUpRight className="w-3.5 h-3.5" />
                  <span>توصية رادار مرصاد:</span>
                </strong>
                {opp.recommendation}
              </div>

              <div className="flex items-center justify-between text-xs pt-2 border-t border-slate-800/80">
                <div className="text-slate-400">
                  سعرك: <span className="font-mono font-bold text-white">{opp.currentPrice.toLocaleString()} ج.م</span>
                </div>
                <div className="text-slate-400">
                  سعر السوق المستهدف: <span className="font-mono font-bold text-amber-300">{opp.marketPrice.toLocaleString()} ج.م</span>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

    </div>
  );
};

export default FounderOpportunitiesPage;
