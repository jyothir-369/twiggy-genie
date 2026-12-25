// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, waitFor, act } from '@testing-library/react';
import { CartPanel } from '@/components/CartPanel';
import { PreviewCard } from '@/components/PreviewCard';

describe('Phase 3 Batch 3 Corrections Regression Suite', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  afterEach(() => {
    global.fetch = originalFetch;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('1. CartPanel concurrency test: newer response resolves before older response, ensuring older response does not overwrite newer cart, and refresh event triggers new request', async () => {
    let callCount = 0;
    let resolveFirst: (val: Response) => void = () => {};
    let resolveSecond: (val: Response) => void = () => {};

    const firstPromise = new Promise<Response>(resolve => { resolveFirst = resolve; });
    const secondPromise = new Promise<Response>(resolve => { resolveSecond = resolve; });

    global.fetch = vi.fn(async (url: RequestInfo | URL): Promise<Response> => {
      if (url.toString().includes('/api/cart')) {
        callCount++;
        if (callCount === 1) {
          return firstPromise;
        } else {
          return secondPromise;
        }
      }
      return new Response('Not Found', { status: 404 });
    });

    render(<CartPanel onOrderPlaced={() => {}} />);
    expect(callCount).toBe(1);

    // Dispatch refresh event before first request resolves
    act(() => {
      window.dispatchEvent(new CustomEvent('twiggy-cart-refresh'));
    });
    expect(callCount).toBe(2);

    // Resolve newer (second) request first with Cart B
    act(() => {
      resolveSecond(new Response(JSON.stringify({
        subtotalPaise: 2000,
        items: [{ dishId: 'd2', name: 'Cart B Item', quantity: 2, pricePaise: 1000 }]
      }), { status: 200, headers: { 'content-type': 'application/json' } }));
    });

    await waitFor(() => {
      expect(screen.getByText('Cart B Item')).toBeDefined();
    });

    // Now resolve older (first) request with Cart A
    act(() => {
      resolveFirst(new Response(JSON.stringify({
        subtotalPaise: 1000,
        items: [{ dishId: 'd1', name: 'Cart A Item', quantity: 1, pricePaise: 1000 }]
      }), { status: 200, headers: { 'content-type': 'application/json' } }));
    });

    // Cart B Item should remain displayed (older response cannot overwrite newer cart)
    expect(screen.getByText('Cart B Item')).toBeDefined();
    expect(screen.queryByText('Cart A Item')).toBeNull();
  });

  it('2. PreviewCard expiry tests: future expiresAt countdown, decreases with time, disables at expiry, and resets on new preview timestamp', async () => {
    vi.useFakeTimers();
    const now = Date.now();
    vi.setSystemTime(now);

    const futureExpiresAt1 = new Date(now + 60000).toISOString(); // 60 seconds
    const previewData1 = {
      confirmation_id: 'cnf_1',
      summary: {
        total_inr: 500,
        subtotal_inr: 450,
        delivery_fee_inr: 30,
        taxes_inr: 20,
        expires_at: futureExpiresAt1,
        lines: [{ name: 'Dish A', quantity: 1, unit_price_inr: 450 }]
      },
      requires_acks: []
    };

    const { rerender } = render(<PreviewCard previewData={previewData1} onConfirm={() => {}} />);

    // Verify initial countdown display (1:00)
    expect(screen.getByText('1:00')).toBeDefined();

    // Advance time by 10 seconds
    act(() => {
      vi.advanceTimersByTime(10000);
    });

    // Verify countdown decreased to 0:50
    expect(screen.getByText('0:50')).toBeDefined();

    // Advance time past expiry (another 55 seconds)
    act(() => {
      vi.advanceTimersByTime(55000);
    });

    // Verify expired state and disabled confirmation button
    expect(screen.getAllByText(/Expired/i).length).toBeGreaterThan(0);
    const confirmButton = screen.getByRole('button', { name: /^Expired$/i });
    expect(confirmButton.hasAttribute('disabled')).toBe(true);

    // Replace preview with new expiresAt (120 seconds in future)
    const futureExpiresAt2 = new Date(Date.now() + 120000).toISOString(); // 120 seconds from current fake time
    const previewData2 = {
      confirmation_id: 'cnf_2',
      summary: {
        total_inr: 800,
        subtotal_inr: 720,
        delivery_fee_inr: 50,
        taxes_inr: 30,
        expires_at: futureExpiresAt2,
        lines: [{ name: 'Dish B', quantity: 1, unit_price_inr: 720 }]
      },
      requires_acks: []
    };

    rerender(<PreviewCard previewData={previewData2} onConfirm={() => {}} />);

    // Verify countdown reset to 2:00
    expect(screen.getByText('2:00')).toBeDefined();
    const newConfirmButton = screen.getByRole('button', { name: /Confirm & Place/i });
    expect(newConfirmButton.hasAttribute('disabled')).toBe(false);

    vi.useRealTimers();
  });
});
