/// <reference types="@testing-library/jest-dom" />
import { render, screen, waitFor } from '@testing-library/react';
import { vi, describe, it, expect, beforeEach } from 'vitest';
import React from 'react';
import * as AsyncOps from '../context/AsyncOperationsContext';
import { StatsMonitor } from '../components/StatsMonitor';
import { SalesDashboard } from '../components/SalesDashboard';
import DashboardOverviewPage from '../components/DashboardOverviewPage';
import { setSupabaseActiveEmail, setSupabaseActiveUserId } from '../lib/supabase';

// Mock Contexts
vi.mock('../context/AuthContext', () => ({
  OWNER_EMAIL: 'jassmeinnour@gmail.com',
  useAuth: () => ({
    user: { email: 'jassmeinnour@gmail.com', uid: '123' },
    profile: { storeName: 'Test Store', email: 'jassmeinnour@gmail.com' },
    isLoading: false,
    isAuthenticated: true,
    isOwner: true,
    sessionData: { lastLoginAt: '12:00' },
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('../context/ThemeContext', () => ({
  useTheme: () => ({
    currentTheme: { primaryHex: '#FF6B00', chartPrimary: '#FF6B00', name: 'Default' },
    toggleColorMode: vi.fn(),
    resolvedColorMode: 'dark',
  }),
  ThemeProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('../context/LanguageContext', () => ({
  useLanguage: () => ({
    language: 'ar',
    t: (key: string) => key,
    toggleLanguage: vi.fn(),
  }),
  LanguageProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('../context/AudioNotificationContext', () => ({
  useAudioNotifications: () => ({
    playSuccess: vi.fn(),
    playError: vi.fn(),
    playTick: vi.fn(),
  }),
  AudioNotificationProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('../context/VisualCustomizerContext', () => ({
  useVisualCustomizer: () => ({
    isEditMode: false,
    toggleCustomizer: vi.fn(),
    toggleEditMode: vi.fn(),
    positions: {},
    updatePosition: vi.fn(),
    resetAll: vi.fn(),
  }),
  VisualCustomizerProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

vi.mock('../context/AsyncOperationsContext', () => ({
  useAsyncOperations: vi.fn(() => ({
    activeOperations: [],
    recentCompleted: null,
    isPlatformSyncing: false,
    isCsvExporting: false,
    isDatabaseBusy: false,
    isAnyBusy: false,
    startOperation: vi.fn(),
    runWithLoading: vi.fn(),
    clearCompleted: vi.fn(),
  })),
  triggerGlobalAsyncStart: vi.fn(() => 'op-mock-123'),
  triggerGlobalAsyncEnd: vi.fn(),
  AsyncOperationsProvider: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  ASYNC_OP_START_EVENT: 'ais_async_op_start',
  ASYNC_OP_END_EVENT: 'ais_async_op_end',
}));

vi.mock('../components/MaintenanceModeControl', () => ({
  MaintenanceModeToggleCard: () => null,
}));
vi.mock('../components/SmartPriceAlertsPanel', () => ({
  SmartPriceAlertsPanel: () => null,
}));
vi.mock('../components/NotificationRadarCard', () => ({
  NotificationRadarCard: () => null,
}));

describe('KPI Dashboard Rendering', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setSupabaseActiveEmail('jassmeinnour@gmail.com');
    setSupabaseActiveUserId('123');
  });

  it('renders all KPI overview cards correctly', async () => {
    render(
      <>
        <StatsMonitor />
        <DashboardOverviewPage />
        <SalesDashboard />
      </>
    );

    await waitFor(() => {
      expect(screen.getByText('المنتجات النشطة')).toBeInTheDocument();
    });
    expect(screen.getByText('إجمالي التجار المسجلين')).toBeInTheDocument();
    expect(screen.getByText('إجمالي المنتجات')).toBeInTheDocument();
    expect(screen.getByText('إجمالي المبيعات والفواتير')).toBeInTheDocument();
  }, 10000);

  it('shows loading state in StatsMonitor when a KPI operation is active', async () => {
    vi.mocked(AsyncOps.useAsyncOperations).mockReturnValue({
      activeOperations: [
        { id: '1', category: 'platform_sync', title: 'تحديث KPI', startedAt: Date.now() }
      ],
      recentCompleted: null,
      isPlatformSyncing: true,
      isCsvExporting: false,
      isDatabaseBusy: false,
      isAnyBusy: true,
      startOperation: vi.fn(),
      runWithLoading: vi.fn(),
      clearCompleted: vi.fn(),
    });

    render(<StatsMonitor />);

    expect(await screen.findByText(/جاري تحديث تحديث KPI/, {}, { timeout: 5000 })).toBeInTheDocument();
  }, 10000);

  it('shows success message when KPI operation completes', async () => {
    vi.mocked(AsyncOps.useAsyncOperations).mockReturnValue({
      activeOperations: [],
      recentCompleted: { id: '1', category: 'platform_sync', title: 'تحديث KPI', success: true, completedAt: Date.now() },
      isPlatformSyncing: false,
      isCsvExporting: false,
      isDatabaseBusy: false,
      isAnyBusy: false,
      startOperation: vi.fn(),
      runWithLoading: vi.fn(),
      clearCompleted: vi.fn(),
    });

    render(<StatsMonitor />);

    expect(await screen.findByText('تزامن ناجح', {}, { timeout: 5000 })).toBeInTheDocument();
  }, 10000);

  it('shows error alert when KPI operation fails', async () => {
    vi.mocked(AsyncOps.useAsyncOperations).mockReturnValue({
      activeOperations: [],
      recentCompleted: { id: '1', category: 'platform_sync', title: 'تحديث KPI', success: false, completedAt: Date.now() },
      isPlatformSyncing: false,
      isCsvExporting: false,
      isDatabaseBusy: false,
      isAnyBusy: false,
      startOperation: vi.fn(),
      runWithLoading: vi.fn(),
      clearCompleted: vi.fn(),
    });

    render(<StatsMonitor />);

    expect(await screen.findByText('فشل في التزامن', {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText(/تعطل التزامن التلقائي للبيانات/)).toBeInTheDocument();
  }, 10000);

  it('triggers email notification alert when sync fails 3 consecutive times', async () => {
    localStorage.setItem('radar_kpi_sync_failures', '3');
    vi.mocked(AsyncOps.useAsyncOperations).mockReturnValue({
      activeOperations: [],
      recentCompleted: { id: '3', category: 'platform_sync', title: 'تحديث KPI', success: false, completedAt: Date.now() },
      isPlatformSyncing: false,
      isCsvExporting: false,
      isDatabaseBusy: false,
      isAnyBusy: false,
      startOperation: vi.fn(),
      runWithLoading: vi.fn(),
      clearCompleted: vi.fn(),
    });

    render(<StatsMonitor />);

    expect(await screen.findByText(/إرسال تنبيه بالبريد الإلكتروني/, { exact: false }, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getAllByText(/jassmeinnour@gmail.com/)[0]).toBeInTheDocument();
  }, 10000);
});
