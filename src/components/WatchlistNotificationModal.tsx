import React, { useState, useEffect } from 'react';
import {
  Bell,
  BellRing,
  BellOff,
  TrendingDown,
  TrendingUp,
  ShieldCheck,
  AlertTriangle,
  Sparkles,
  X,
  ExternalLink,
  Volume2,
  RefreshCw,
  Clock,
  Trash2,
  Bookmark,
  CheckCircle2,
  SlidersHorizontal,
  DollarSign
} from 'lucide-react';
import {
  isWebNotificationSupported,
  getWebNotificationPermission,
  requestWebNotificationPermission,
  getStoredWatchlist,
  getWatchlistNotificationLogs,
  getWatchlistNotificationPreferences,
  saveWatchlistNotificationPreferences,
  simulateWatchlistPriceChange,
  clearWatchlistNotificationLogs,
  markWatchlistNotificationAsRead,
  removeFromWatchlist,
  sendWatchlistEmailAlertApi,
  SHARP_PRICE_CHANGE_PRESETS,
  WatchlistPriceNotificationLog,
  WatchlistNotificationPreferences
} from '../services/watchlistNotificationService';
import { WatchlistItem } from '../types';
import { ToolbarTooltip } from './ToolbarTooltip';
import {
  ACCOUNT_NOTIFICATION_CHANNELS_EVENT,
  AccountNotificationChannelPrefs,
  getAccountNotificationChannelPrefs,
  saveAccountNotificationChannelPrefs,
} from '../services/notificationChannelPreferences';
import {
  fetchWhatsAppGatewayStatus,
  sanitizeWhatsAppDeepLink,
  sendTestWatchlistWhatsAppAlert,
  WhatsAppGatewayStatus,
} from '../services/whatsappService';

interface WatchlistNotificationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNavigateToRadar?: (productId: string) => void;
  onShowToast?: (message: string) => void;
}

type TabType = 'alerts' | 'watched' | 'settings';

export const WatchlistNotificationModal: React.FC<WatchlistNotificationModalProps> = ({
  isOpen,
  onClose,
  onNavigateToRadar,
  onShowToast,
}) => {
  const [activeTab, setActiveTab] = useState<TabType>('alerts');
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('default');
  const [isSupported, setIsSupported] = useState<boolean>(true);
  const [isRequesting, setIsRequesting] = useState<boolean>(false);
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [watchlist, setWatchlist] = useState<WatchlistItem[]>([]);
  const [logs, setLogs] = useState<WatchlistPriceNotificationLog[]>([]);
  const [prefs, setPrefs] = useState<WatchlistNotificationPreferences>(getWatchlistNotificationPreferences());
  const [channelPrefs, setChannelPrefs] = useState<AccountNotificationChannelPrefs>(() =>
    getAccountNotificationChannelPrefs()
  );
  const [waGatewayStatus, setWaGatewayStatus] = useState<WhatsAppGatewayStatus | null>(null);
  const [isTestingWhatsApp, setIsTestingWhatsApp] = useState<boolean>(false);
  const [waTestDeepLink, setWaTestDeepLink] = useState<string | undefined>(undefined);

  const refreshData = () => {
    setIsSupported(isWebNotificationSupported());
    setPermission(getWebNotificationPermission());
    setWatchlist(getStoredWatchlist());
    setLogs(getWatchlistNotificationLogs());
    setPrefs(getWatchlistNotificationPreferences());
    setChannelPrefs(getAccountNotificationChannelPrefs());
  };

  useEffect(() => {
    if (isOpen) {
      refreshData();
      fetchWhatsAppGatewayStatus()
        .then((status) => setWaGatewayStatus(status))
        .catch(() => {});
    }
  }, [isOpen]);

  useEffect(() => {
    const handleLogAdded = () => {
      setLogs(getWatchlistNotificationLogs());
      setWatchlist(getStoredWatchlist());
    };
    const handleWatchlistUpdated = () => {
      setWatchlist(getStoredWatchlist());
    };
    const handlePrefsUpdated = () => {
      setPrefs(getWatchlistNotificationPreferences());
    };
    const handleChannelsUpdated = () => {
      setChannelPrefs(getAccountNotificationChannelPrefs());
    };

    window.addEventListener('merchant_watchlist_notification_logged', handleLogAdded);
    window.addEventListener('merchant_watchlist_updated', handleWatchlistUpdated);
    window.addEventListener('merchant_watchlist_price_changed', handleLogAdded);
    window.addEventListener('merchant_watchlist_prefs_updated', handlePrefsUpdated);
    window.addEventListener(ACCOUNT_NOTIFICATION_CHANNELS_EVENT, handleChannelsUpdated);

    return () => {
      window.removeEventListener('merchant_watchlist_notification_logged', handleLogAdded);
      window.removeEventListener('merchant_watchlist_updated', handleWatchlistUpdated);
      window.removeEventListener('merchant_watchlist_price_changed', handleLogAdded);
      window.removeEventListener('merchant_watchlist_prefs_updated', handlePrefsUpdated);
      window.removeEventListener(ACCOUNT_NOTIFICATION_CHANNELS_EVENT, handleChannelsUpdated);
    };
  }, []);

  if (!isOpen) return null;

  const handleRequestPermission = async () => {
    setIsRequesting(true);
    try {
      const res = await requestWebNotificationPermission();
      setPermission(res.permission);
      if (res.granted) {
        if (onShowToast) onShowToast('تم تفعيل إشعارات الويب للمتصفح بنجاح! 🔔');
      } else if (res.error) {
        if (onShowToast) onShowToast(res.error);
      }
    } finally {
      setIsRequesting(false);
    }
  };

  const handleSimulatePriceDrop = async (productId?: string) => {
    setIsSimulating(true);
    try {
      const res = await simulateWatchlistPriceChange(productId);
      refreshData();
      if (onShowToast) {
        onShowToast(res.message);
      }
    } finally {
      setIsSimulating(false);
    }
  };

  const handleRemoveWatchedItem = (productId: string) => {
    removeFromWatchlist(productId);
    refreshData();
    if (onShowToast) onShowToast('تمت إزالة المنتج من قائمة المتابعة.');
  };

  const handleClearLogs = () => {
    clearWatchlistNotificationLogs();
    setLogs([]);
    if (onShowToast) onShowToast('تم مسح سجل تنبيهات الأسعار.');
  };

  const unreadCount = logs.filter((l) => !l.isRead).length;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-md animate-in fade-in duration-200">
      <div
        className="w-full max-w-3xl max-h-[90vh] bg-slate-900 border-2 border-indigo-500/40 rounded-3xl shadow-2xl flex flex-col overflow-hidden text-slate-100"
        dir="rtl"
      >
        {/* Header */}
        <div className="p-5 sm:p-6 border-b border-slate-800 bg-gradient-to-r from-indigo-950 via-slate-900 to-indigo-950 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-indigo-500/20 text-indigo-400 border border-indigo-500/40 flex items-center justify-center shrink-0 shadow-inner">
              <BellRing className="w-6 h-6 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="text-base sm:text-lg font-black text-white font-['Cairo','Alexandria']">
                  مركز تنبيهات المتصفح للتغيرات السعرية الحادة
                </h3>
                <span className="text-[10px] font-black px-2 py-0.5 rounded-full bg-indigo-500/30 text-indigo-200 border border-indigo-400/30 font-mono">
                  Web Push Notifications
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                إشعارات متصفح فورية عبر Service Worker عند حدوث تغير حاد ({prefs.minPriceDropPercentage}%+) في أسعار منتجات قائمة المتابعة
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-slate-800/80 hover:bg-slate-700 text-slate-400 hover:text-white flex items-center justify-center transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Browser Permission Status Strip */}
        <div className="px-5 py-3 bg-slate-950 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            <span className="text-slate-400 font-bold">حالة إشعارات المتصفح:</span>
            {!isSupported ? (
              <span className="px-2.5 py-1 rounded-lg bg-rose-500/20 text-rose-300 border border-rose-500/30 font-black">
                ❌ المتصفح لا يدعم Notification API
              </span>
            ) : permission === 'granted' ? (
              <span className="px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-black flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                <span>مفعلة وتعمل لحظياً (Granted)</span>
              </span>
            ) : permission === 'denied' ? (
              <span className="px-2.5 py-1 rounded-lg bg-rose-500/20 text-rose-300 border border-rose-500/30 font-black flex items-center gap-1.5">
                <BellOff className="w-3.5 h-3.5 text-rose-400" />
                <span>محظورة بالمتصفح (يرجى السماح من شريط العنوان)</span>
              </span>
            ) : (
              <span className="px-2.5 py-1 rounded-lg bg-amber-500/20 text-amber-300 border border-amber-500/30 font-black flex items-center gap-1.5">
                <Bell className="w-3.5 h-3.5 text-amber-400" />
                <span>بحاجة لمنح الإذن (Default)</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {permission !== 'granted' && isSupported && (
              <button
                type="button"
                onClick={handleRequestPermission}
                disabled={isRequesting}
                className="px-3.5 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 active:scale-95 text-white font-bold text-xs transition flex items-center gap-1.5 shadow-md shadow-indigo-600/30 cursor-pointer"
              >
                <Bell className="w-3.5 h-3.5" />
                <span>{isRequesting ? 'جاري الطلب...' : 'تفعيل إشعارات المتصفح 🔔'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => handleSimulatePriceDrop()}
              disabled={isSimulating}
              className="px-3 py-1.5 rounded-xl bg-emerald-600/90 hover:bg-emerald-600 active:scale-95 text-white font-bold text-xs transition flex items-center gap-1.5 shadow-md shadow-emerald-700/30 cursor-pointer"
              title="محاكاة هبوط سعر منافس لمنتج مراقب واختبار إشعار المتصفح الفوري"
            >
              <Sparkles className="w-3.5 h-3.5 text-emerald-200" />
              <span>{isSimulating ? 'جاري الرصد...' : '🧪 تجربة رصد هبوط سعر'}</span>
            </button>
          </div>
        </div>

        {/* Tab Controls */}
        <div className="px-5 pt-3 border-b border-slate-800 bg-slate-900/60 flex items-center gap-2">
          <button
            onClick={() => setActiveTab('alerts')}
            className={`pb-3 px-3 text-xs sm:text-sm font-black transition relative cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'alerts'
                ? 'text-indigo-400 border-b-2 border-indigo-500'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <TrendingDown className="w-4 h-4" />
            <span>سجل تنبيهات الأسعار</span>
            {logs.length > 0 && (
              <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-indigo-500/30 text-indigo-300 font-mono">
                {logs.length}
              </span>
            )}
            {unreadCount > 0 && (
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-ping inline-block" />
            )}
          </button>

          <button
            onClick={() => setActiveTab('watched')}
            className={`pb-3 px-3 text-xs sm:text-sm font-black transition relative cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'watched'
                ? 'text-indigo-400 border-b-2 border-indigo-500'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Bookmark className="w-4 h-4" />
            <span>المنتجات المراقبة ({watchlist.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('settings')}
            className={`pb-3 px-3 text-xs sm:text-sm font-black transition relative cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'settings'
                ? 'text-indigo-400 border-b-2 border-indigo-500'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <SlidersHorizontal className="w-4 h-4" />
            <span>إعدادات التنبيهات</span>
          </button>

          {activeTab === 'alerts' && logs.length > 0 && (
            <button
              onClick={handleClearLogs}
              className="mr-auto mb-3 text-[11px] text-slate-500 hover:text-rose-400 transition flex items-center gap-1 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>مسح السجل</span>
            </button>
          )}
        </div>

        {/* Tab Content */}
        <div className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-4">
          {/* TAB 1: Live Alerts Log */}
          {activeTab === 'alerts' && (
            <div>
              {logs.length === 0 ? (
                <div className="text-center py-12 px-4 bg-slate-950/50 rounded-2xl border border-slate-800 space-y-3">
                  <div className="w-14 h-14 rounded-2xl bg-indigo-500/10 text-indigo-400 flex items-center justify-center mx-auto border border-indigo-500/20">
                    <Bell className="w-7 h-7" />
                  </div>
                  <h4 className="text-sm font-black text-white">لا توجد تنبيهات أسعار مرصودة حتى الآن</h4>
                  <p className="text-xs text-slate-400 max-w-md mx-auto">
                    سيقوم النظام بإرسال إشعارات فورية عبر Web Notifications API عند أي تغير في أسعار المنافسين للمنتجات المضافة للمتابعة.
                  </p>
                  <button
                    onClick={() => handleSimulatePriceDrop()}
                    className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs transition shadow-md cursor-pointer"
                  >
                    تجربة إرسال إشعار فوري الآن 🧪
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {logs.map((log) => {
                    const isDrop = log.trend === 'down';
                    return (
                      <div
                        key={log.id}
                        className={`p-4 rounded-2xl border transition-all ${
                          isDrop
                            ? 'bg-emerald-950/20 border-emerald-500/40 hover:border-emerald-400/60'
                            : 'bg-sky-950/20 border-sky-500/40 hover:border-sky-400/60'
                        }`}
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="flex items-start gap-3">
                            <div
                              className={`p-2.5 rounded-xl shrink-0 mt-0.5 ${
                                isDrop ? 'bg-emerald-500/20 text-emerald-400' : 'bg-sky-500/20 text-sky-400'
                              }`}
                            >
                              {isDrop ? <TrendingDown className="w-5 h-5" /> : <TrendingUp className="w-5 h-5" />}
                            </div>

                            <div className="space-y-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-black ${
                                    isDrop ? 'bg-emerald-500/30 text-emerald-200' : 'bg-sky-500/30 text-sky-200'
                                  }`}
                                >
                                  {isDrop ? `📉 هبوط ${log.percentChange}%` : `📈 ارتفاع ${log.percentChange}%`}
                                </span>
                                <span className="text-xs text-slate-400 font-bold">
                                  لدى: <strong className="text-white">{log.competitorName}</strong> ({log.platformName})
                                </span>
                                <span className="text-[10px] text-slate-500 font-mono">
                                  {new Date(log.timestamp).toLocaleTimeString('ar-EG', {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                              </div>

                              <h4 className="text-sm font-bold text-white line-clamp-1">{log.productTitle}</h4>

                              <div className="flex items-center gap-3 text-xs pt-0.5 flex-wrap">
                                <span className="text-slate-400">
                                  السعر السابق: <span className="line-through text-slate-400">{log.oldPrice.toLocaleString()} {log.currency}</span>
                                </span>
                                <span className={`font-black ${isDrop ? 'text-emerald-400' : 'text-sky-400'}`}>
                                  السعر الجديد: {log.newPrice.toLocaleString()} {log.currency}
                                </span>
                                <span className="text-amber-300 font-bold">
                                  (الفارق: {log.priceDiff.toLocaleString()} {log.currency})
                                </span>
                              </div>

                              <div className="flex items-center gap-1.5 flex-wrap pt-1 text-[10px] font-bold">
                                {log.inAppSent !== undefined && (
                                  <span className={`px-2 py-0.5 rounded-md border ${log.inAppSent ? 'bg-indigo-500/20 text-indigo-200 border-indigo-400/30' : 'bg-slate-800 text-slate-400 border-slate-700'}`}>
                                    التطبيق: {log.inAppSent ? 'تم ✓' : 'مغلق'}
                                  </span>
                                )}
                                {log.browserPushSent !== undefined && (
                                  <span className={`px-2 py-0.5 rounded-md border ${log.browserPushSent ? 'bg-sky-500/20 text-sky-200 border-sky-400/30' : 'bg-slate-800 text-slate-400 border-slate-700'}`}>
                                    المتصفح: {log.browserPushSent ? 'تم ✓' : 'غير مرسل'}
                                  </span>
                                )}
                                {log.whatsappStatus && (
                                  <span
                                    className={`px-2 py-0.5 rounded-md border ${
                                      log.whatsappStatus === 'sent_cloud_api' ||
                                      log.whatsappStatus === 'sent_ultramsg' ||
                                      log.whatsappStatus === 'webhook_delivered'
                                        ? 'bg-emerald-500/20 text-emerald-200 border-emerald-400/30'
                                        : log.whatsappStatus === 'prepared_link_only'
                                          ? 'bg-amber-500/20 text-amber-200 border-amber-400/30'
                                          : 'bg-slate-800 text-slate-400 border-slate-700'
                                    }`}
                                  >
                                    واتساب:{' '}
                                    {log.whatsappStatus === 'sent_cloud_api' ||
                                    log.whatsappStatus === 'sent_ultramsg' ||
                                    log.whatsappStatus === 'webhook_delivered'
                                      ? 'تم الإرسال ✓'
                                      : log.whatsappStatus === 'prepared_link_only'
                                        ? 'رابط مباشر جاهز'
                                        : log.whatsappStatus === 'failed'
                                          ? 'فشل الإرسال'
                                          : 'مغلق'}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2 self-end sm:self-center shrink-0 flex-wrap">
                            {sanitizeWhatsAppDeepLink(log.whatsappDeepLink) &&
                              log.whatsappStatus !== 'sent_cloud_api' &&
                              log.whatsappStatus !== 'sent_ultramsg' &&
                              log.whatsappStatus !== 'webhook_delivered' && (
                                <a
                                  href={sanitizeWhatsAppDeepLink(log.whatsappDeepLink)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition flex items-center gap-1"
                                >
                                  <span>إرسال عبر واتساب</span>
                                </a>
                              )}
                            {onNavigateToRadar && (
                              <button
                                type="button"
                                onClick={() => {
                                  markWatchlistNotificationAsRead(log.id);
                                  onNavigateToRadar(log.productId);
                                  onClose();
                                }}
                                className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-bold text-xs transition flex items-center gap-1 cursor-pointer"
                              >
                                <span>فتح بالرادار</span>
                                <ExternalLink className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* TAB 2: Watched Products */}
          {activeTab === 'watched' && (
            <div className="space-y-3">
              {watchlist.length === 0 ? (
                <div className="text-center py-10 px-4 bg-slate-950/50 rounded-2xl border border-slate-800 space-y-2">
                  <Bookmark className="w-10 h-10 text-slate-600 mx-auto" />
                  <h4 className="text-sm font-bold text-white">قائمة المتابعة فارغة حالياً</h4>
                  <p className="text-xs text-slate-400">
                    انقر على زر "حفظ بالمتابعة" في رادار الأسعار أو كتالوج المنتجات لتفعيل تتبع الأسعار التلقائي.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-3">
                  {watchlist.map((item) => (
                    <div
                      key={item.productId}
                      className="p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800 flex items-center justify-between gap-3 hover:border-slate-700 transition"
                    >
                      <div className="flex items-center gap-3">
                        <img
                          src={item.product?.imageUrl || '/pwa-192x192.png'}
                          alt={item.product?.title}
                          className="w-12 h-12 rounded-xl object-cover border border-slate-800 shrink-0"
                        />
                        <div>
                          <h5 className="text-xs sm:text-sm font-bold text-white line-clamp-1">
                            {item.product?.title}
                          </h5>
                          <div className="flex items-center gap-2 mt-0.5 text-[11px] text-slate-400 flex-wrap">
                            <span>آخر سعر: <strong className="text-sky-300 font-mono">{item.lastCheckedPrice.toLocaleString()} ج.م</strong></span>
                            {item.targetAlertPrice && (
                              <span>السعر المستهدف للتنبيه: <strong className="text-amber-300 font-mono">{item.targetAlertPrice.toLocaleString()} ج.م</strong></span>
                            )}
                            <span className="text-emerald-400 font-bold flex items-center gap-1">
                              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                              مراقبة نشطة
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleSimulatePriceDrop(item.productId)}
                          className="p-2 rounded-xl bg-slate-800 hover:bg-emerald-600/30 text-emerald-300 transition cursor-pointer"
                          title="محاكاة هبوط سعر هذا المنتج فوراً لاختبار التنبيه"
                        >
                          <TrendingDown className="w-4 h-4" />
                        </button>

                        {onNavigateToRadar && (
                          <button
                            type="button"
                            onClick={() => {
                              onNavigateToRadar(item.productId);
                              onClose();
                            }}
                            className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-sky-300 transition cursor-pointer"
                            title="عرض في رادار الأسعار"
                          >
                            <ExternalLink className="w-4 h-4" />
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleRemoveWatchedItem(item.productId)}
                          className="p-2 rounded-xl bg-slate-800 hover:bg-rose-950/60 text-slate-400 hover:text-rose-400 transition cursor-pointer"
                          title="إزالة من المراقبة"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* TAB 3: Settings */}
          {activeTab === 'settings' && (
            <div className="space-y-4">
              <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-3">
                <h4 className="text-sm font-black text-white flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-indigo-400" />
                  <span>إعدادات إشعارات المتصفح (Web Push) ومستوى التغير الحاد</span>
                </h4>

                <div className="space-y-3 pt-2 text-xs">
                  <label className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-slate-900 border border-slate-800/80 cursor-pointer">
                    <div>
                      <span className="text-white font-bold block">تفعيل تنبيهات المتصفح الفورية (Web Push)</span>
                      <span className="text-slate-400 text-[11px]">إرسال إشعار متصفح منبثق عبر Service Worker عند حدوث تغير سعري حاد لمنتج في المتابعة</span>
                    </div>
                    <input
                      type="checkbox"
                      checked={prefs.webNotificationsEnabled}
                      onChange={(e) => {
                        const updated = saveWatchlistNotificationPreferences({
                          webNotificationsEnabled: e.target.checked,
                        });
                        setPrefs(updated);
                        if (e.target.checked && permission !== 'granted') {
                          handleRequestPermission();
                        }
                      }}
                      className="w-4 h-4 text-indigo-600 rounded cursor-pointer"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-slate-900 border border-slate-800/80 cursor-pointer">
                    <div>
                      <span className="text-white font-bold block">التنبيه عند هبوط الأسعار فقط (Price Drop Only)</span>
                      <span className="text-slate-400 text-[11px]">تجاهل الزيادات وإرسال التنبيهات عند انخفاض أسعار المنافسين حصراً</span>
                    </div>
                    <input
                      type="checkbox"
                      checked={prefs.notifyOnPriceDropOnly}
                      onChange={(e) => {
                        const updated = saveWatchlistNotificationPreferences({
                          notifyOnPriceDropOnly: e.target.checked,
                        });
                        setPrefs(updated);
                      }}
                      className="w-4 h-4 text-indigo-600 rounded cursor-pointer"
                    />
                  </label>

                  <label className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-slate-900 border border-slate-800/80 cursor-pointer">
                    <div className="flex items-center gap-2">
                      <Volume2 className="w-4 h-4 text-indigo-400 shrink-0" />
                      <div>
                        <span className="text-white font-bold block">نغمة تنبيه صوتية عند التغير الحاد</span>
                        <span className="text-slate-400 text-[11px]">تشغيل نغمة خفيفة متزامنة مع إشعار المتصفح</span>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={prefs.soundAlertsEnabled}
                      onChange={(e) => {
                        const updated = saveWatchlistNotificationPreferences({
                          soundAlertsEnabled: e.target.checked,
                        });
                        setPrefs(updated);
                      }}
                      className="w-4 h-4 text-indigo-600 rounded cursor-pointer"
                    />
                  </label>

                  {/* Sharp Price Change Threshold Selector */}
                  <div className="p-3.5 rounded-xl bg-slate-900 border border-indigo-500/30 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="text-white font-black block">مستوى التغير السعري المطلوب لتفعيل التنبيه</span>
                        <span className="text-[11px] text-slate-400">
                          اختر مستوى حدة التغير (نسبة مئوية) لتجاهل التقلبات الطفيفة وإرسال التنبيه للتغيرات الحادة فقط
                        </span>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-indigo-500/20 border border-indigo-400/30 font-mono text-indigo-300 font-black text-sm shrink-0">
                        ≥ {prefs.minPriceDropPercentage}%
                      </span>
                    </div>

                    {/* Quick Sharp Level Presets */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {SHARP_PRICE_CHANGE_PRESETS.map((preset) => {
                        const isSelected = prefs.minPriceDropPercentage === preset.percent;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            onClick={() => {
                              const updated = saveWatchlistNotificationPreferences({
                                minPriceDropPercentage: preset.percent,
                                sharpChangeLevel: preset.id,
                              });
                              setPrefs(updated);
                              onShowToast?.(`تم ضبط مستوى التغير السعري المطلوب للتنبيه عند ${preset.percent}% فأكثر`);
                            }}
                            title={preset.description}
                            className={`p-2 rounded-xl border text-right transition cursor-pointer ${
                              isSelected
                                ? 'bg-indigo-600/30 border-indigo-400 text-white shadow-sm'
                                : 'bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-600'
                            }`}
                          >
                            <div className="font-black text-xs">{preset.shortLabel}</div>
                            <div className="text-[10px] text-slate-300 mt-0.5 truncate">{preset.label}</div>
                          </button>
                        );
                      })}
                    </div>

                    {/* Slider + Exact % Input */}
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        aria-label="نسبة التغير السعري المطلوبة للتنبيه"
                        min="1"
                        max="60"
                        step="1"
                        value={Math.min(60, prefs.minPriceDropPercentage)}
                        onChange={(e) => {
                          const updated = saveWatchlistNotificationPreferences({
                            minPriceDropPercentage: Number(e.target.value),
                          });
                          setPrefs(updated);
                        }}
                        className="flex-1 accent-indigo-500 cursor-pointer"
                      />
                      <div className="flex items-center gap-1 shrink-0">
                        <input
                          type="number"
                          aria-label="إدخال نسبة مئوية مخصصة للتنبيه"
                          min="1"
                          max="90"
                          value={prefs.minPriceDropPercentage}
                          onChange={(e) => {
                            const num = Number(e.target.value);
                            if (Number.isFinite(num) && num >= 1) {
                              const updated = saveWatchlistNotificationPreferences({
                                minPriceDropPercentage: Math.min(90, num),
                                sharpChangeLevel: 'custom',
                              });
                              setPrefs(updated);
                            }
                          }}
                          className="w-16 h-8 px-2 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono font-bold text-center focus:outline-none focus:border-indigo-400"
                        />
                        <span className="text-slate-400 font-bold">%</span>
                      </div>
                    </div>

                    {/* Optional Fixed EGP Change Threshold */}
                    <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="text-slate-200 font-bold block">أو تغير نقدي حاد بمقدار (اختياري)</span>
                        <span className="text-[10px] text-slate-400">
                          إرسال تنبيه أيضاً إذا تغير السعر بهذا المبلغ بالجنيه (اتركه 0 للاعتماد على النسبة المئوية فقط)
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          aria-label="حد التغير النقدي بالجنيه"
                          min="0"
                          step="10"
                          value={prefs.minAbsoluteChangeEGP || 0}
                          onChange={(e) => {
                            const updated = saveWatchlistNotificationPreferences({
                              minAbsoluteChangeEGP: Math.max(0, Number(e.target.value) || 0),
                            });
                            setPrefs(updated);
                          }}
                          className="w-24 h-8 px-2 rounded-lg bg-slate-950 border border-slate-700 text-white font-mono font-bold text-center focus:outline-none focus:border-indigo-400"
                        />
                        <span className="text-slate-400 font-bold">ج.م</span>
                      </div>
                    </div>

                    <span className="text-[10px] text-indigo-300/90 block font-medium">
                      سيتم إرسال إشعار المتصفح الفوري فقط عند حدوث تغير بنسبة {prefs.minPriceDropPercentage}% فأكثر
                      {prefs.minAbsoluteChangeEGP && prefs.minAbsoluteChangeEGP > 0
                        ? ` أو بمقدار ${prefs.minAbsoluteChangeEGP.toLocaleString()} ج.م فأكثر`
                        : ''}
                      .
                    </span>
                  </div>
                </div>
              </div>

              {/* WhatsApp Instant Alerts via Server-Side Gateway */}
              <div className="p-4 rounded-2xl bg-slate-950/80 border border-emerald-500/30 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-black text-white flex items-center gap-2">
                    <span className="p-1 rounded-lg bg-emerald-500/20 text-emerald-400">📱</span>
                    <span>تنبيهات واتساب الفورية للتغيرات المفاجئة</span>
                  </h4>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                      waGatewayStatus?.configured
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30'
                        : 'bg-slate-800 text-slate-300 border-slate-700'
                    }`}
                  >
                    {waGatewayStatus?.configured
                      ? `متصل (${waGatewayStatus.provider})`
                      : 'واتساب غير مفعّل'}
                  </span>
                </div>

                <div className="space-y-3 pt-1 text-xs">
                  <label className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-slate-900 border border-slate-800/80 cursor-pointer">
                    <div>
                      <span className="text-white font-bold block">تفعيل إشعارات واتساب لمنتجات قائمة المتابعة</span>
                      <span className="text-slate-400 text-[11px]">
                        إرسال فوري عبر السيرفر عند الهبوط أو الارتفاع المفاجئ في سعر أي منافس (اختياري)
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={channelPrefs.whatsappEnabled}
                      onChange={(e) => {
                        const updated = saveAccountNotificationChannelPrefs({
                          whatsappEnabled: e.target.checked,
                        });
                        setChannelPrefs(updated);
                      }}
                      className="w-4 h-4 text-emerald-600 rounded cursor-pointer"
                    />
                  </label>

                  <div className="p-3 rounded-xl bg-slate-900 border border-slate-800/80 space-y-2">
                    <span className="text-white font-bold block">رقم واتساب المستلم للتنبيهات</span>
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <input
                        type="text"
                        dir="ltr"
                        value={channelPrefs.whatsappPhone}
                        onChange={(e) => {
                          const updated = saveAccountNotificationChannelPrefs({
                            whatsappPhone: e.target.value,
                          });
                          setChannelPrefs(updated);
                        }}
                        placeholder="2010XXXXXXXX"
                        className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white text-xs font-mono text-left focus:outline-none focus:border-emerald-500"
                      />
                      <button
                        type="button"
                        disabled={isTestingWhatsApp || !waGatewayStatus?.configured}
                        onClick={async () => {
                          setIsTestingWhatsApp(true);
                          try {
                            const res = await sendTestWatchlistWhatsAppAlert(
                              channelPrefs.whatsappPhone,
                              'التاجر'
                            );
                            setWaTestDeepLink(sanitizeWhatsAppDeepLink(res.deepLink));
                            onShowToast?.(res.serverMessage || 'واتساب غير مفعّل');
                          } finally {
                            setIsTestingWhatsApp(false);
                          }
                        }}
                        className={`px-3.5 py-2 rounded-xl font-bold text-xs transition shrink-0 ${
                          waGatewayStatus?.configured
                            ? 'bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer'
                            : 'bg-slate-800 text-slate-500 cursor-not-allowed'
                        }`}
                      >
                        {isTestingWhatsApp ? 'جاري الاختبار...' : 'تجربة إرسال واتساب'}
                      </button>
                    </div>
                    {waTestDeepLink && !waGatewayStatus?.configured && (
                      <a
                        href={waTestDeepLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-[11px] font-bold text-emerald-300 hover:text-emerald-200 underline"
                      >
                        <span>فتح رسالة الاختبار مباشرة في واتساب</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                    <span className="text-[10px] text-slate-400 block">
                      {waGatewayStatus?.configured
                        ? waGatewayStatus.message
                        : 'واتساب غير مفعّل حالياً — باقي إشعارات المنصة والبحث بالصورة عن المنافسين تعمل بشكل طبيعي. أي مفاتيح مستقبلية تُحفظ في Supabase Secrets أو إعدادات السيرفر فقط.'}
                    </span>
                  </div>
                </div>
              </div>

              {/* Email Alerts via Firebase Cloud Functions */}
              <div className="p-4 rounded-2xl bg-slate-950/80 border border-slate-800 space-y-3">
                <h4 className="text-sm font-black text-white flex items-center gap-2">
                  <span className="p-1 rounded-lg bg-emerald-500/20 text-emerald-400">✉️</span>
                  <span>تنبيهات البريد الإلكتروني (Firebase Cloud Functions)</span>
                </h4>

                <div className="space-y-3 pt-2 text-xs">
                  <label className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-slate-900 border border-slate-800/80 cursor-pointer">
                    <div>
                      <span className="text-white font-bold block">تفعيل إرسال البريد الإلكتروني عند هبوط الأسعار</span>
                      <span className="text-slate-400 text-[11px]">تشغيل Firebase Cloud Function لإرسال رسالة فورية عند تغير سعر أي منتج في قائمة المراقبة</span>
                    </div>
                    <input
                      type="checkbox"
                      checked={prefs.emailAlertsEnabled}
                      onChange={(e) => {
                        const updated = saveWatchlistNotificationPreferences({
                          emailAlertsEnabled: e.target.checked,
                        });
                        setPrefs(updated);
                      }}
                      className="w-4 h-4 text-emerald-600 rounded cursor-pointer"
                    />
                  </label>

                  <div className="p-3 rounded-xl bg-slate-900 border border-slate-800/80 space-y-2">
                    <span className="text-white font-bold block">البريد الإلكتروني المستلم للتنبيهات</span>
                    <div className="flex items-center gap-2">
                      <input
                        type="email"
                        value={prefs.emailAddress}
                        onChange={(e) => {
                          const updated = saveWatchlistNotificationPreferences({
                            emailAddress: e.target.value,
                          });
                          setPrefs(updated);
                        }}
                        placeholder="example@merchant.eg"
                        className="flex-1 bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white text-xs font-mono focus:outline-none focus:border-emerald-500"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          if (!prefs.emailAddress) {
                            if (onShowToast) onShowToast('يرجى إدخال عنوان البريد الإلكتروني أولاً.');
                            return;
                          }
                          const res = await sendWatchlistEmailAlertApi({
                            email: prefs.emailAddress,
                            productTitle: watchlist[0]?.product?.title || 'سماعة أنكر ساوند كور Life Q30',
                            oldPrice: 3250,
                            newPrice: 3050,
                            priceDiff: 200,
                            percentChange: 6,
                            competitorName: 'أمازون مصر (Amazon.eg)',
                            platformName: 'أمازون',
                            currency: 'ج.م',
                            trend: 'down',
                          });
                          if (onShowToast) onShowToast(res.message);
                        }}
                        className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition shrink-0 cursor-pointer"
                      >
                        تجربة الإرسال ✉️
                      </button>
                    </div>
                    <span className="text-[10px] text-slate-500 block">
                      يعمل عبر Firebase Cloud Functions (`onWatchlistPriceChangeTrigger`) مع دعم Nodemailer و SendGrid API.
                    </span>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-800 bg-slate-950 flex items-center justify-between gap-3 shrink-0">
          <div className="text-[11px] text-slate-400 font-bold flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-400" />
            <span>متوافق مع كروم، سفاري، وفايرفوكس بدون الحاجة إلى اتصال دائم بالخادم</span>
          </div>
          <button
            onClick={onClose}
            className="px-5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs transition cursor-pointer"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
};
