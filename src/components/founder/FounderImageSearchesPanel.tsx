import React, { useEffect, useState, useCallback } from 'react';
import { Camera, RefreshCw, ExternalLink, Search, Image as ImageIcon, AlertCircle } from 'lucide-react';
import {
  fetchAllImageSearchesForFounder,
  PLATFORM_LABELS_AR,
  sanitizeExternalHttpUrl,
  type SavedImageSearchRecord,
} from '../../utils/imageCompetitorSearch';

export default function FounderImageSearchesPanel() {
  const [searches, setSearches] = useState<SavedImageSearchRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [filterText, setFilterText] = useState('');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setIsLoading(true);
    try {
      const rows = await fetchAllImageSearchesForFounder();
      setSearches(rows);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const filtered = searches.filter((s) => {
    const q = filterText.trim().toLowerCase();
    if (!q) return true;
    return (
      String(s.recognized_name_ar || '').toLowerCase().includes(q) ||
      String(s.recognized_name_en || '').toLowerCase().includes(q) ||
      String(s.user_id || '').toLowerCase().includes(q) ||
      String(s.lowest_seller || '').toLowerCase().includes(q) ||
      (s.keywords || []).some((k) => k.toLowerCase().includes(q))
    );
  });

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl space-y-5" dir="rtl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <h3 className="text-lg font-black text-white flex items-center gap-2">
            <Camera className="w-5 h-5 text-amber-400" />
            <span>عمليات البحث بالصورة (جميع المسوقين)</span>
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            عرض مركزي حصري للمؤسس يضم كل عمليات البحث بالصورة ونتائج المنافسين لكل المسوقين.
          </p>
        </div>

        <button
          type="button"
          onClick={loadAll}
          disabled={isLoading}
          className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold rounded-xl flex items-center gap-2 cursor-pointer transition self-start sm:self-auto"
        >
          <RefreshCw className={`w-4 h-4 text-amber-400 ${isLoading ? 'animate-spin' : ''}`} />
          <span>تحديث القائمة</span>
        </button>
      </div>

      <div className="relative">
        <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={filterText}
          onChange={(e) => setFilterText(e.target.value)}
          placeholder="ابحث باسم المنتج أو الكلمات المفتاحية أو معرف المسوق..."
          className="w-full pr-10 pl-4 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:border-amber-500 outline-none"
        />
      </div>

      {isLoading ? (
        <div className="py-10 text-center text-xs text-slate-400">جاري تحميل عمليات البحث...</div>
      ) : filtered.length === 0 ? (
        <div className="py-10 text-center space-y-2">
          <AlertCircle className="w-8 h-8 text-slate-600 mx-auto" />
          <p className="text-xs font-bold text-slate-400">
            لا توجد عمليات بحث بالصورة مسجلة بعد في جدول image_searches.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((s) => {
            const isExpanded = expandedId === s.id;
            return (
              <div
                key={s.id}
                className="bg-slate-950/70 border border-slate-800 rounded-2xl overflow-hidden"
              >
                <div className="p-4 flex flex-col md:flex-row md:items-center gap-4">
                  <div className="w-16 h-16 rounded-xl bg-slate-900 border border-slate-800 overflow-hidden shrink-0 flex items-center justify-center">
                    {s.image_data_url ? (
                      <img
                        src={s.image_data_url}
                        alt={s.recognized_name_ar || 'منتج'}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <ImageIcon className="w-6 h-6 text-slate-600" />
                    )}
                  </div>

                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-black text-white">
                        {s.recognized_name_ar || s.recognized_name_en || 'منتج غير مسمى'}
                      </span>
                      {s.brand && (
                        <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-300 text-[10px] font-bold">
                          {s.brand}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400 flex flex-wrap gap-x-3 gap-y-1">
                      <span>المسوق: <code className="text-slate-300">{s.user_id.slice(0, 8)}...</code></span>
                      {s.trader_id && <span>التاجر: {s.trader_id}</span>}
                      <span>النتائج: {s.results_count}</span>
                      <span>
                        أقل سعر:{' '}
                        {s.lowest_price ? (
                          <strong className="text-emerald-400">
                            {s.lowest_price.toLocaleString()} ج.م
                            {s.lowest_platform ? ` (${PLATFORM_LABELS_AR[s.lowest_platform]})` : ''}
                          </strong>
                        ) : (
                          '—'
                        )}
                      </span>
                      <span>{new Date(s.created_at).toLocaleString('ar-EG')}</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : s.id)}
                    className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer transition whitespace-nowrap"
                  >
                    {isExpanded ? 'إخفاء النتائج' : `عرض النتائج (${s.results?.length || 0})`}
                  </button>
                </div>

                {isExpanded && (
                  <div className="border-t border-slate-800 p-4 bg-slate-900/50 space-y-2">
                    {(!s.results || s.results.length === 0) ? (
                      <p className="text-xs text-slate-400">لا توجد نتائج تفصيلية مرتبطة بهذا البحث.</p>
                    ) : (
                      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                        {s.results.map((r, idx) => {
                          const href = sanitizeExternalHttpUrl(r.product_url);
                          return (
                            <div
                              key={r.id || `${s.id}_${idx}`}
                              className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-start justify-between gap-2"
                            >
                              <div className="min-w-0 space-y-1">
                                <span className="text-[10px] font-bold text-amber-300">
                                  {PLATFORM_LABELS_AR[r.platform]} • تطابق {r.match_score}%
                                </span>
                                <p className="text-xs font-bold text-white line-clamp-2">{r.title}</p>
                                <p className="text-[11px] text-emerald-400 font-mono font-bold">
                                  {r.price ? `${r.price.toLocaleString()} ج.م` : 'بدون سعر'}
                                </p>
                                {r.seller_name && (
                                  <p className="text-[10px] text-slate-400 truncate">{r.seller_name}</p>
                                )}
                              </div>
                              {href && (
                                <a
                                  href={href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 shrink-0"
                                  title="فتح المنتج"
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
