// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react';
import { ChatPane } from '@/components/ChatPane';

describe('Chat Thread Persistence & Lifecycle Regression Suite', () => {
  const originalFetch = global.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    cleanup();
    global.fetch = originalFetch;
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('1. Restored threadId is included in POST payload', async () => {
    localStorage.setItem('twiggy_genie_thread_id_user_123', 'thread_restored_abc');

    let requestBodies: any[] = [];
    global.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = url.toString();
      if (urlStr.includes('/api/me')) {
        return new Response(JSON.stringify({ id: 'user_123', email: 'test@example.com' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (urlStr.includes('/api/chat?threadId=thread_restored_abc')) {
        return new Response(
          JSON.stringify({
            threadId: 'thread_restored_abc',
            messages: [{ id: 'm1', role: 'assistant', content: 'Welcome back' }],
            state: {},
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (urlStr.includes('/api/chat') && init?.method === 'POST') {
        if (init.body) {
          try {
            requestBodies.push(JSON.parse(init.body as string));
          } catch {}
        }
        return new Response('data: {"type":"start"}\ndata: [DONE]\n', {
          status: 200,
          headers: { 'content-type': 'text/event-stream', 'x-thread-id': 'thread_restored_abc' },
        });
      }
      return new Response('Not Found', { status: 404 });
    });

    render(<ChatPane onOrderPlaced={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText('Welcome back')).toBeDefined();
    });

    const input = screen.getByPlaceholderText(/Ask Genie/i);
    fireEvent.change(input, { target: { value: 'Hello' } });
    const sendButton = screen.getByRole('button', { name: /Send/i });
    fireEvent.click(sendButton);

    await waitFor(() => {
      expect(requestBodies.length).toBeGreaterThan(0);
      expect(requestBodies[0].threadId).toBe('thread_restored_abc');
    });
  });

  it('2. First response x-thread-id header is reused on the next POST', async () => {
    let requestBodies: any[] = [];
    let callIndex = 0;

    global.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = url.toString();
      if (urlStr.includes('/api/me')) {
        return new Response(JSON.stringify({ id: 'user_xyz' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (urlStr.includes('/api/chat') && init?.method === 'POST') {
        callIndex++;
        if (init.body) {
          try {
            requestBodies.push(JSON.parse(init.body as string));
          } catch {}
        }
        const assignedThreadId = 'thread_new_111';
        return new Response('data: {"type":"start"}\ndata: [DONE]\n', {
          status: 200,
          headers: { 'content-type': 'text/event-stream', 'x-thread-id': assignedThreadId },
        });
      }
      return new Response('Not Found', { status: 404 });
    });

    render(<ChatPane onOrderPlaced={() => {}} />);

    await waitFor(() => {
      expect(screen.getByPlaceholderText(/Ask Genie/i)).toBeDefined();
    });

    const input = screen.getByPlaceholderText(/Ask Genie/i);
    fireEvent.change(input, { target: { value: 'First message' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/i }));

    await waitFor(() => {
      expect(requestBodies.length).toBe(1);
      expect(requestBodies[0].threadId).toBeUndefined();
    });

    fireEvent.change(input, { target: { value: 'Second message' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/i }));

    await waitFor(() => {
      expect(requestBodies.length).toBe(2);
      expect(requestBodies[1].threadId).toBe('thread_new_111');
    });

    expect(localStorage.getItem('twiggy_genie_thread_id_user_xyz')).toBe('thread_new_111');
  });

  it('3. New Chat clears active thread ID and localStorage key', async () => {
    localStorage.setItem('twiggy_genie_thread_id_user_abc', 'thread_to_clear');

    global.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = url.toString();
      if (urlStr.includes('/api/me')) {
        return new Response(JSON.stringify({ id: 'user_abc' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (urlStr.includes('/api/chat?threadId=thread_to_clear')) {
        return new Response(
          JSON.stringify({
            threadId: 'thread_to_clear',
            messages: [{ id: 'm1', role: 'assistant', content: 'History message' }],
            state: {},
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (urlStr.includes('/api/chat') && init?.method === 'POST') {
        let bodyObj: any = {};
        if (init.body) {
          try { bodyObj = JSON.parse(init.body as string); } catch {}
        }
        return new Response('data: {"type":"start"}\ndata: [DONE]\n', {
          status: 200,
          headers: { 'content-type': 'text/event-stream', 'x-thread-id': bodyObj.threadId || 'thread_new_assigned' },
        });
      }
      return new Response('Not Found', { status: 404 });
    });

    render(<ChatPane onOrderPlaced={() => {}} />);

    await waitFor(() => {
      expect(screen.getByText('History message')).toBeDefined();
    });

    const newChatBtn = screen.getByRole('button', { name: /New Chat/i });
    fireEvent.click(newChatBtn);

    expect(localStorage.getItem('twiggy_genie_thread_id_user_abc')).toBeNull();

    let requestBodies: any[] = [];
    const originalFetchFn = global.fetch;
    global.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      if (url.toString().includes('/api/chat') && init?.method === 'POST') {
        if (init.body) {
          try { requestBodies.push(JSON.parse(init.body as string)); } catch {}
        }
        return new Response('data: {"type":"start"}\ndata: [DONE]\n', {
          status: 200,
          headers: { 'content-type': 'text/event-stream', 'x-thread-id': 'thread_brand_new' },
        });
      }
      return originalFetchFn(url, init);
    });

    const input = screen.getByPlaceholderText(/Ask Genie/i);
    fireEvent.change(input, { target: { value: 'New chat message' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/i }));

    await waitFor(() => {
      expect(requestBodies.length).toBe(1);
      expect(requestBodies[0].threadId).toBeUndefined();
    });
  });
});
