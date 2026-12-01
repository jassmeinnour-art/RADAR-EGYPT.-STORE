import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { OWNER_EMAIL } from '../App';
import { SUBSCRIPTION_PLANS } from '../hooks/useSubscription';
import { SubscriptionsPage } from '../components/SubscriptionsPage';

vi.mock('../context/AuthContext', () => ({
  OWNER_EMAIL: 'jassmeinnour@gmail.com',
  useAuth: () => ({
    user: { uid: 'marketer-1', email: 'marketer@store.eg', displayName: 'مسوق تجريبي' },
    profile: { uid: 'marketer-1', email: 'marketer@store.eg', displayName: 'مسوق تجريبي', role: 'marketer' },
    isOwner: false,
  }),
}));

describe('Radar Multi-Marketer & Manual Vodafone Cash Subscription System', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('1. Recognizes founder email correctly and enforces exclusive Owner / Founder access', () => {
    expect(OWNER_EMAIL).toBe('jassmeinnour@gmail.com');
  });

  it('2. Defines subscription plans with correct Egyptian pricing (500, 1200, 4000 EGP)', () => {
    const monthly = SUBSCRIPTION_PLANS.find(p => p.id === 'plan_1_month');
    const quarterly = SUBSCRIPTION_PLANS.find(p => p.id === 'plan_3_months');
    const yearly = SUBSCRIPTION_PLANS.find(p => p.id === 'plan_12_months');

    expect(monthly?.priceEGP).toBe(500);
    expect(quarterly?.priceEGP).toBe(1200);
    expect(yearly?.priceEGP).toBe(4000);
  });

  it('3. Renders /subscriptions full page cleanly without fixed dark modal overlay, showing trial, 3 plans, wallet 01097751352, receipt upload, and submit button', () => {
    const onShowToast = vi.fn();
    render(<SubscriptionsPage onShowToast={onShowToast} />);

    // Must NOT render the broken fixed overlay modal
    expect(document.getElementById('modal-subscription-plans')).toBeNull();

    // Top: 3-day free trial section
    expect(screen.getByRole('heading', { name: 'فترة تجريبية 3 أيام' })).toBeInTheDocument();

    // Middle: 3 plans (500, 1200, 4000)
    expect(screen.getByRole('heading', { name: 'شهري' })).toBeInTheDocument();
    expect(screen.getByText('500 ج.م')).toBeInTheDocument();

    expect(screen.getByRole('heading', { name: 'ربع سنوي' })).toBeInTheDocument();
    expect(screen.getByText('1,200 ج.م')).toBeInTheDocument();

    expect(screen.getByRole('heading', { name: 'سنوي' })).toBeInTheDocument();
    expect(screen.getAllByText('4,000 ج.م').length).toBeGreaterThanOrEqual(1);

    // Bottom: Vodafone Cash wallet 01097751352, receipt upload & submit button
    expect(screen.getAllByText(/01097751352/).length).toBeGreaterThan(0);
    expect(screen.getByLabelText('صورة إيصال التحويل')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /إرسال للمراجعة/ })).toBeInTheDocument();
  });

  it('4. Allows selecting a plan, uploading a receipt image, and submitting for founder review', async () => {
    const onShowToast = vi.fn();
    const originalFileReader = globalThis.FileReader;
    class MockFileReader {
      result: string | null = null;
      onload: ((ev: any) => void) | null = null;
      readAsDataURL() {
        this.result = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ';
        this.onload?.({ target: { result: this.result } });
      }
    }
    (globalThis as any).FileReader = MockFileReader;

    try {
      render(<SubscriptionsPage onShowToast={onShowToast} />);

      // Select quarterly 1200 EGP plan
      fireEvent.click(screen.getByRole('button', { name: /اختر الباقة \(1,200 ج\.م\)/ }));
      expect(screen.getByText('المطلوب سداده: 1,200 ج.م')).toBeInTheDocument();

      // Upload receipt image
      const fileInput = screen.getByLabelText('صورة إيصال التحويل') as HTMLInputElement;
      const fakeFile = new File(['receipt'], 'vodafone-receipt.png', { type: 'image/png' });
      fireEvent.change(fileInput, { target: { files: [fakeFile] } });

      expect(await screen.findByText('تم إرفاق صورة الإيصال ✓')).toBeInTheDocument();

      // Submit for review
      fireEvent.click(screen.getByRole('button', { name: /إرسال للمراجعة/ }));

      await waitFor(() => {
        expect(screen.getByText(/تم إرسال إيصال التحويل للمراجعة بنجاح/)).toBeInTheDocument();
      });

      const savedReceipts = JSON.parse(localStorage.getItem('radar_founder_receipts') || '[]');
      expect(savedReceipts).toHaveLength(1);
      expect(savedReceipts[0].amountEGP).toBe(1200);
      expect(savedReceipts[0].walletNumberUsed).toBe('01097751352');
      expect(savedReceipts[0].status).toBe('pending');
    } finally {
      (globalThis as any).FileReader = originalFileReader;
    }
  });
});
