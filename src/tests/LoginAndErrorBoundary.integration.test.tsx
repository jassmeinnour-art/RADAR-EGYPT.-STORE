import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { ErrorBoundary } from '../components/ErrorBoundary';
import LoginPage from '../components/LoginPage';
import { VirtualProductGrid } from '../components/VirtualProductGrid';
import App, { OWNER_EMAIL } from '../App';

// Shared mocks for AuthContext state
const mockSignInWithEmail = vi.fn();
const mockSignUpWithEmail = vi.fn();
const mockClearLoginError = vi.fn();
const mockSignOut = vi.fn();
const mockClearPasswordRecovery = vi.fn();

const mockUpdateUser = vi.fn();
const mockResetPasswordForEmail = vi.fn();
const mockGetSession = vi.fn();
const mockSetSession = vi.fn();
let authStateChangeCallback: ((event: string, session: any) => void) | null = null;

const mockAuthState: {
  user: any;
  profile: any;
  isOwner: boolean;
  isLoading: boolean;
  authInitError: string | null;
  isPasswordRecovery: boolean;
} = {
  user: null,
  profile: null,
  isOwner: false,
  isLoading: false,
  authInitError: null,
  isPasswordRecovery: false,
};

vi.mock('../context/AuthContext', () => ({
  OWNER_EMAIL: 'jassmeinnour@gmail.com',
  FOUNDER_EMAIL: 'jassmeinnour@gmail.com',
  useAuth: () => ({
    user: mockAuthState.user,
    profile: mockAuthState.profile,
    sessionData: mockAuthState.user ? { lastLoginAt: '12:00', isOnline: true } : null,
    isLoading: mockAuthState.isLoading,
    isDbConnected: true,
    isOwner: mockAuthState.isOwner,
    loginError: null,
    authInitError: mockAuthState.authInitError,
    authErrorCode: null,
    isUnauthorizedDomain: false,
    currentDomain: 'localhost',
    domainInfo: { currentHost: 'localhost', isPreviewDomain: false },
    signInWithEmail: mockSignInWithEmail,
    signUpWithEmail: mockSignUpWithEmail,
    sendPasswordReset: vi.fn(),
    signOut: mockSignOut,
    isFounderMode: false,
    toggleFounderMode: vi.fn(),
    updateStoreProfile: vi.fn(),
    refreshProfile: vi.fn(),
    clearLoginError: mockClearLoginError,
    isPasswordRecovery: mockAuthState.isPasswordRecovery,
    clearPasswordRecovery: mockClearPasswordRecovery,
  }),
  AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('../context/ThemeContext', () => ({
  useTheme: () => ({
    currentTheme: { primaryHex: '#F97316', chartPrimary: '#F97316', name: 'RadarDark' },
    toggleColorMode: vi.fn(),
    resolvedColorMode: 'dark',
  }),
  ThemeProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('../context/LanguageContext', () => ({
  useLanguage: () => ({
    language: 'ar',
    t: (key: string) => key,
    toggleLanguage: vi.fn(),
  }),
  LanguageProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('../context/AudioNotificationContext', () => ({
  useAudioNotifications: () => ({
    playSuccess: vi.fn(),
    playError: vi.fn(),
    playTick: vi.fn(),
  }),
  AudioNotificationProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('../context/AsyncOperationsContext', () => ({
  useAsyncOperations: () => ({
    activeOperations: [],
    recentCompleted: null,
    isPlatformSyncing: false,
    isCsvExporting: false,
    isDatabaseBusy: false,
    isAnyBusy: false,
    startOperation: vi.fn(),
    runWithLoading: vi.fn(),
    clearCompleted: vi.fn(),
  }),
  AsyncOperationsProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('../context/VisualCustomizerContext', () => ({
  useVisualCustomizer: () => ({
    isEditMode: false,
    toggleEditMode: vi.fn(),
    positions: {},
    updatePosition: vi.fn(),
    resetAll: vi.fn(),
  }),
  VisualCustomizerProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabaseClient: {
    auth: {
      onAuthStateChange: vi.fn((cb: (event: string, session: any) => void) => {
        authStateChangeCallback = cb;
        return { data: { subscription: { unsubscribe: vi.fn() } } };
      }),
      updateUser: (...args: any[]) => mockUpdateUser(...args),
      resetPasswordForEmail: (...args: any[]) => mockResetPasswordForEmail(...args),
      getSession: (...args: any[]) => mockGetSession(...args),
      setSession: (...args: any[]) => mockSetSession(...args),
    },
  },
  supabase: {
    from: () => ({
      select: () => ({
        order: () => Promise.resolve({ data: [], error: null }),
        eq: () => Promise.resolve({ data: [], error: null }),
      }),
    }),
  },
  getActiveSupabaseSession: vi.fn(() => Promise.resolve(null)),
  getActiveSupabaseAccessToken: vi.fn(() => Promise.resolve(null)),
  setSupabaseActiveEmail: vi.fn(),
  setSupabaseSession: vi.fn(),
  signInWithSupabasePassword: vi.fn(),
  signOutSupabase: vi.fn(() => Promise.resolve()),
  isDemoOrOrphanProduct: vi.fn(() => false),
}));

// Helper component that conditionally throws an error for ErrorBoundary testing
const ThrowOnCommand: React.FC<{ shouldThrow: boolean; label: string }> = ({
  shouldThrow,
  label,
}) => {
  if (shouldThrow) {
    throw new Error(`Simulated failure in ${label}`);
  }
  return <div data-testid="healthy-child">{label}</div>;
};

describe('Integration Tests: Login Flow, Core App Components & ErrorBoundary Resilience', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    window.history.replaceState({}, '', '/');
    mockAuthState.user = null;
    mockAuthState.profile = null;
    mockAuthState.isOwner = false;
    mockAuthState.isLoading = false;
    mockAuthState.authInitError = null;
    mockAuthState.isPasswordRecovery = false;
    authStateChangeCallback = null;
    mockUpdateUser.mockReset();
    mockResetPasswordForEmail.mockReset();
    mockGetSession.mockResolvedValue({ data: { session: null }, error: null });
    mockSetSession.mockResolvedValue({ data: { session: null }, error: null });
  });

  describe('1. Login Flow Integration (LoginPage inside ErrorBoundary)', () => {
    it('renders LoginPage inside ErrorBoundary cleanly with all 4 feature cards and radar effects', () => {
      render(
        <ErrorBoundary sectionName="login-test" sectionTitle="صفحة تسجيل الدخول">
          <LoginPage />
        </ErrorBoundary>
      );

      expect(screen.getByTestId('radar-background-effect')).toBeInTheDocument();
      expect(screen.getByText('تتبع الأسعار')).toBeInTheDocument();
      expect(screen.getByText('إدارة كل التجار')).toBeInTheDocument();
      expect(screen.getByText('سحب كامل للمخزون')).toBeInTheDocument();
      expect(screen.getByText('تنبيهات فورية')).toBeInTheDocument();
      expect(screen.getAllByText(/RADAR EGYPT/).length).toBeGreaterThan(0);
      expect(screen.getByText(/صُنع في مصر/)).toBeInTheDocument();
      expect(screen.queryByText(/تعذر تحميل/)).not.toBeInTheDocument();
    });

    it('allows any marketer email to log in and supports switching to Sign Up tab', async () => {
      mockSignInWithEmail.mockResolvedValueOnce(undefined);
      mockSignUpWithEmail.mockResolvedValueOnce({ needsEmailConfirmation: false });

      render(
        <ErrorBoundary sectionName="login-test" sectionTitle="صفحة تسجيل الدخول">
          <LoginPage />
        </ErrorBoundary>
      );

      const emailInput = screen.getByLabelText('البريد الإلكتروني للمسوق');
      const passwordInput = screen.getByLabelText('كلمة المرور');
      const submitBtn = screen.getByRole('button', { name: /دخول/ });

      fireEvent.change(emailInput, { target: { value: 'marketer@example.com' } });
      fireEvent.change(passwordInput, { target: { value: 'SecretPass123!' } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(mockSignInWithEmail).toHaveBeenCalledWith('marketer@example.com', 'SecretPass123!');
      });

      // Switch to Sign Up tab and register a new marketer account
      fireEvent.click(screen.getByTestId('auth-tab-signup'));
      fireEvent.change(screen.getByLabelText(/اسم المسوق/), { target: { value: 'أحمد المسوق' } });
      fireEvent.change(screen.getByLabelText(/اسم الوكالة/), { target: { value: 'وكالة النجاح' } });
      fireEvent.click(screen.getByRole('button', { name: /إنشاء حساب مسوق/ }));

      await waitFor(() => {
        expect(mockSignUpWithEmail).toHaveBeenCalledWith('marketer@example.com', 'SecretPass123!', {
          displayName: 'أحمد المسوق',
          storeName: 'وكالة النجاح',
        });
      });
    });

    it('validates minimum password length before calling signInWithEmail', async () => {
      render(
        <ErrorBoundary sectionName="login-test" sectionTitle="صفحة تسجيل الدخول">
          <LoginPage />
        </ErrorBoundary>
      );

      const emailInput = screen.getByLabelText('البريد الإلكتروني للمسوق');
      const passwordInput = screen.getByLabelText('كلمة المرور');
      const submitBtn = screen.getByRole('button', { name: /دخول/ });

      fireEvent.change(emailInput, { target: { value: OWNER_EMAIL } });
      fireEvent.change(passwordInput, { target: { value: '123' } });
      fireEvent.click(submitBtn);

      expect(
        await screen.findByText('كلمة المرور يجب أن تتكون من 6 أحرف أو أرقام على الأقل')
      ).toBeInTheDocument();
      expect(mockSignInWithEmail).not.toHaveBeenCalled();
    });

    it('executes founder/marketer login flow and triggers onLoginSuccess upon valid credentials', async () => {
      mockSignInWithEmail.mockResolvedValueOnce(undefined);
      const onLoginSuccess = vi.fn();

      render(
        <ErrorBoundary sectionName="login-test" sectionTitle="صفحة تسجيل الدخول">
          <LoginPage onLoginSuccess={onLoginSuccess} />
        </ErrorBoundary>
      );

      const emailInput = screen.getByLabelText('البريد الإلكتروني للمسوق');
      const passwordInput = screen.getByLabelText('كلمة المرور');
      const submitBtn = screen.getByRole('button', { name: /دخول/ });

      fireEvent.change(emailInput, { target: { value: OWNER_EMAIL } });
      fireEvent.change(passwordInput, { target: { value: 'FounderPass2026!' } });
      fireEvent.click(submitBtn);

      await waitFor(() => {
        expect(mockSignInWithEmail).toHaveBeenCalledWith(OWNER_EMAIL, 'FounderPass2026!');
        expect(onLoginSuccess).toHaveBeenCalledTimes(1);
      });
    });

    it('displays error message smoothly inside LoginPage if authentication rejects', async () => {
      mockSignInWithEmail.mockRejectedValueOnce(new Error('الإيميل أو كلمة المرور غلط'));

      render(
        <ErrorBoundary sectionName="login-test" sectionTitle="صفحة تسجيل الدخول">
          <LoginPage />
        </ErrorBoundary>
      );

      const emailInput = screen.getByLabelText('البريد الإلكتروني للمسوق');
      const passwordInput = screen.getByLabelText('كلمة المرور');
      const submitBtn = screen.getByRole('button', { name: /دخول/ });

      fireEvent.change(emailInput, { target: { value: 'marketer@example.com' } });
      fireEvent.change(passwordInput, { target: { value: 'wrongpassword' } });
      fireEvent.click(submitBtn);

      expect(await screen.findByText('الإيميل أو كلمة المرور غلط')).toBeInTheDocument();
    });

    it('detects type=recovery in URL hash immediately and displays Reset Password form instead of login', () => {
      window.history.replaceState({}, '', '/login#access_token=tok123&type=recovery');

      render(
        <ErrorBoundary sectionName="login-test" sectionTitle="صفحة تسجيل الدخول">
          <LoginPage />
        </ErrorBoundary>
      );

      expect(screen.getByText('إعادة تعيين كلمة المرور')).toBeInTheDocument();
      expect(screen.getByText('أدخل كلمة مرور جديدة لحسابك')).toBeInTheDocument();
      expect(screen.getByLabelText('كلمة المرور الجديدة')).toBeInTheDocument();
      expect(screen.getByLabelText('تأكيد كلمة المرور')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /حفظ كلمة المرور الجديدة/ })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /دخول/ })).not.toBeInTheDocument();
    });

    it('detects type=recovery in URL search and /reset-password route immediately', () => {
      window.history.replaceState({}, '', '/login?type=recovery');
      const { unmount } = render(<LoginPage />);
      expect(screen.getByText('إعادة تعيين كلمة المرور')).toBeInTheDocument();
      unmount();

      window.history.replaceState({}, '', '/reset-password');
      render(<LoginPage />);
      expect(screen.getByText('إعادة تعيين كلمة المرور')).toBeInTheDocument();
    });

    it('switches to Reset Password form when Supabase onAuthStateChange emits PASSWORD_RECOVERY', async () => {
      window.history.replaceState({}, '', '/login');
      render(<LoginPage />);

      expect(screen.getByRole('button', { name: /دخول/ })).toBeInTheDocument();
      expect(authStateChangeCallback).toBeTruthy();

      authStateChangeCallback?.('PASSWORD_RECOVERY', null);

      expect(await screen.findByText('إعادة تعيين كلمة المرور')).toBeInTheDocument();
    });

    it('validates password mismatch and updates password via supabase.auth.updateUser cleanly', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      window.history.replaceState({}, '', '/login#type=recovery');
      mockUpdateUser.mockResolvedValueOnce({ data: { user: { email: OWNER_EMAIL } }, error: null });

      render(<LoginPage />);

      const newPassInput = screen.getByLabelText('كلمة المرور الجديدة');
      const confirmPassInput = screen.getByLabelText('تأكيد كلمة المرور');
      const saveBtn = screen.getByRole('button', { name: /حفظ كلمة المرور الجديدة/ });

      fireEvent.change(newPassInput, { target: { value: 'NewSecret123!' } });
      fireEvent.change(confirmPassInput, { target: { value: 'Different123!' } });

      expect(screen.getByText('كلمتا المرور غير متطابقتين')).toBeInTheDocument();

      fireEvent.change(confirmPassInput, { target: { value: 'NewSecret123!' } });
      fireEvent.click(saveBtn);

      await waitFor(() => {
        expect(mockUpdateUser).toHaveBeenCalledWith({ password: 'NewSecret123!' });
      });

      expect(await screen.findByText('تم تغيير كلمة المرور بنجاح - سجل دخول الآن')).toBeInTheDocument();
      expect(window.location.hash).toBe('');

      await vi.advanceTimersByTimeAsync(2100);

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /دخول/ })).toBeInTheDocument();
        expect(screen.getByLabelText('البريد الإلكتروني للمسوق')).toBeInTheDocument();
      });
      vi.useRealTimers();
    });

    it('displays Supabase real error.message if updateUser fails', async () => {
      window.history.replaceState({}, '', '/login#type=recovery');
      mockUpdateUser.mockResolvedValueOnce({
        data: { user: null },
        error: { message: 'New password should be different from the old password.' },
      });

      render(<LoginPage />);

      fireEvent.change(screen.getByLabelText('كلمة المرور الجديدة'), { target: { value: 'SameOld123!' } });
      fireEvent.change(screen.getByLabelText('تأكيد كلمة المرور'), { target: { value: 'SameOld123!' } });
      fireEvent.click(screen.getByRole('button', { name: /حفظ كلمة المرور الجديدة/ }));

      expect(
        await screen.findByText('New password should be different from the old password.')
      ).toBeInTheDocument();
    });

    it('sends reset password email via forgot password button with redirectTo /login', async () => {
      window.history.replaceState({}, '', '/login');
      mockResetPasswordForEmail.mockResolvedValueOnce({ data: {}, error: null });

      render(<LoginPage />);

      fireEvent.change(screen.getByLabelText('البريد الإلكتروني للمسوق'), {
        target: { value: 'marketer@example.com' },
      });
      const forgotBtn = screen.getByRole('button', { name: 'نسيت كلمة المرور؟' });
      fireEvent.click(forgotBtn);

      await waitFor(() => {
        expect(mockResetPasswordForEmail).toHaveBeenCalledWith('marketer@example.com', {
          redirectTo: `${window.location.origin}/login`,
        });
      });

      expect(await screen.findByText('تم إرسال لينك إعادة التعيين لإيميلك')).toBeInTheDocument();
    });
  });

  describe('2. App Core Components Loading Inside ErrorBoundary', () => {
    it('routes unauthenticated users to /login and mounts LoginPage without errors', () => {
      window.history.replaceState({}, '', '/');

      render(
        <ErrorBoundary sectionName="root-app" sectionTitle="تطبيق رادار مصر">
          <App />
        </ErrorBoundary>
      );

      expect(window.location.pathname).toBe('/login');
      expect(screen.getByLabelText('البريد الإلكتروني للمسوق')).toBeInTheDocument();
      expect(screen.queryByText(/تعذر تحميل شاشة تسجيل دخول المسوق/)).not.toBeInTheDocument();
    });

    it('keeps Reset Password form mounted inside App even if Supabase sets temporary recovery session on /reset-password', () => {
      mockAuthState.user = { uid: 'founder-1', email: OWNER_EMAIL, isAnonymous: false };
      mockAuthState.profile = { uid: 'founder-1', email: OWNER_EMAIL, role: 'founder' };
      mockAuthState.isOwner = true;
      mockAuthState.isPasswordRecovery = true;
      window.history.replaceState({}, '', '/reset-password#access_token=abc&type=recovery');

      render(
        <ErrorBoundary sectionName="root-app" sectionTitle="تطبيق رادار مصر">
          <App />
        </ErrorBoundary>
      );

      expect(screen.getByText('إعادة تعيين كلمة المرور')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /حفظ كلمة المرور الجديدة/ })).toBeInTheDocument();
    });

    it('mounts authenticated founder home workspace (DashboardHome + Shell) cleanly with zero ErrorBoundary fallbacks', async () => {
      mockAuthState.user = { uid: 'founder-1', email: OWNER_EMAIL, isAnonymous: false };
      mockAuthState.profile = { uid: 'founder-1', email: OWNER_EMAIL, role: 'founder' };
      mockAuthState.isOwner = true;
      window.history.replaceState({}, '', '/');

      render(
        <ErrorBoundary sectionName="root-app" sectionTitle="تطبيق رادار مصر">
          <App />
        </ErrorBoundary>
      );

      // DashboardHome renders static hero & sections immediately without awaiting network
      expect(await screen.findByText(/لماذا رادار/)).toBeInTheDocument();
      expect(screen.getByText(/كيفية الاستخدام/)).toBeInTheDocument();
      // Ensure NO ErrorBoundary fallback UI appeared
      expect(screen.queryByText(/قسم آمن معزول/)).not.toBeInTheDocument();
    });

    it('redirects /super-admin automatically to /founder for founder and shows Go Home guard for regular marketer', async () => {
      mockAuthState.user = { uid: 'founder-1', email: OWNER_EMAIL, isAnonymous: false };
      mockAuthState.profile = { uid: 'founder-1', email: OWNER_EMAIL, role: 'founder' };
      mockAuthState.isOwner = true;
      window.history.replaceState({}, '', '/super-admin');

      const { unmount } = render(
        <ErrorBoundary sectionName="root-app" sectionTitle="تطبيق رادار مصر">
          <App />
        </ErrorBoundary>
      );

      await waitFor(() => {
        expect(window.location.pathname).toBe('/founder');
      });
      unmount();

      // Non-founder marketer cannot view founder panel and gets Go Home button
      mockAuthState.user = { uid: 'marketer-1', email: 'marketer@example.com', isAnonymous: false };
      mockAuthState.profile = { uid: 'marketer-1', email: 'marketer@example.com', role: 'marketer' };
      mockAuthState.isOwner = false;
      window.history.replaceState({}, '', '/founder');

      render(
        <ErrorBoundary sectionName="root-app" sectionTitle="تطبيق رادار مصر">
          <App />
        </ErrorBoundary>
      );

      expect(await screen.findByText(/لوحة المؤسس مخصصة لمالكة النظام فقط/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'ارجع للرئيسية' })).toBeInTheDocument();
    });
  });

  describe('3. Section ErrorBoundary Fallback & Recovery Isolation', () => {
    it('isolates crashes to the failing section and keeps sibling sections completely intact', () => {
      const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      render(
        <div>
          <ErrorBoundary
            sectionName="products-price-heatmap"
            sectionTitle="خريطة النطاقات السعرية"
            sectionDescription="تعذر رسم الخريطة الحرارية مؤقتاً."
          >
            <ThrowOnCommand shouldThrow={true} label="Heatmap" />
          </ErrorBoundary>

          <ErrorBoundary sectionName="products-grid" sectionTitle="كتالوج المنتجات">
            <ThrowOnCommand shouldThrow={false} label="كتالوج المنتجات سليم" />
          </ErrorBoundary>
        </div>
      );

      // Failing section shows tailored Arabic fallback & Go Home button
      expect(screen.getByText('تعذر تحميل خريطة النطاقات السعرية')).toBeInTheDocument();
      expect(screen.getByText('تعذر رسم الخريطة الحرارية مؤقتاً.')).toBeInTheDocument();
      expect(screen.getByText('قسم آمن معزول')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /ارجع للرئيسية/ })).toBeInTheDocument();

      // Sibling section remains completely operational
      expect(screen.getByText('كتالوج المنتجات سليم')).toBeInTheDocument();

      consoleWarnSpy.mockRestore();
      consoleErrorSpy.mockRestore();
    });

    it('recovers and re-renders section content when clicking the retry button', () => {
      const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      let shouldFail = true;
      const FlakyComponent = () => {
        if (shouldFail) throw new Error('Transient network parse error');
        return <div>تمت استعادة القسم بنجاح</div>;
      };

      const onRetry = vi.fn(() => {
        shouldFail = false;
      });

      render(
        <ErrorBoundary
          sectionName="drawer-sync-history"
          sectionTitle="سجل المزامنة"
          compact
          onRetry={onRetry}
        >
          <FlakyComponent />
        </ErrorBoundary>
      );

      expect(screen.getByText('تعذر عرض سجل المزامنة')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: /إعادة المحاولة/ }));

      expect(onRetry).toHaveBeenCalledTimes(1);
      expect(screen.getByText('تمت استعادة القسم بنجاح')).toBeInTheDocument();

      consoleWarnSpy.mockRestore();
      consoleErrorSpy.mockRestore();
    });
  });

  describe('4. Virtual Scrolling Grid (VirtualProductGrid) Performance Windowing', () => {
    it('renders only visible + overscan products when given 500 items', () => {
      const mockProducts = Array.from({ length: 500 }, (_, i) => ({
        id: `prod-${i}`,
        title: `منتج رقم ${i}`,
      }));

      render(
        <ErrorBoundary sectionName="products-grid" sectionTitle="شبكة المنتجات">
          <VirtualProductGrid
            items={mockProducts}
            keyExtractor={(item) => item.id}
            estimatedRowHeight={200}
            rowGap={20}
            overscanRows={1}
            maxViewportHeight={440}
            renderItem={(item) => <div data-testid="virtual-card">{item.title}</div>}
          />
        </ErrorBoundary>
      );

      const grid = screen.getByTestId('virtual-product-grid');
      const renderedCards = screen.getAllByTestId('virtual-card');

      expect(grid).toHaveAttribute('data-total-items', '500');
      // With viewportHeight=440, rowStride=220 (2 visible rows + 1 overscan * columns), far fewer than 500 render in DOM
      expect(renderedCards.length).toBeGreaterThan(0);
      expect(renderedCards.length).toBeLessThan(30);
    });
  });
});
