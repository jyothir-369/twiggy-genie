'use client';

import React, { useState, useRef, useEffect } from 'react';
import { useChat } from '@ai-sdk/react';
import { DefaultChatTransport } from 'ai';
import { ToolTrace } from './ToolTrace';
import { PreviewCard } from './PreviewCard';
import { createOrderDeduplicator } from '@/domain/orderDeduplication';

export function getMessageParts(m: any) {
  if (Array.isArray(m?.parts)) return m.parts;
  if (typeof m?.content === 'string') return [{ type: 'text', text: m.content }];
  if (Array.isArray(m?.content)) return m.content;
  return [{ type: 'text', text: String(m?.content || '') }];
}

export function getToolInvocations(m: any) {
  const list: any[] = [];
  if (Array.isArray(m?.toolInvocations)) {
    list.push(...m.toolInvocations);
  }
  if (Array.isArray(m?.parts)) {
    for (const p of m.parts) {
      if (p && (
        (p.type && (p.type.startsWith('tool-') || p.type === 'tool-call' || p.type === 'tool-result' || p.type === 'tool-invocation')) ||
        p.toolInvocation ||
        p.toolName ||
        p.name ||
        p.args ||
        p.input
      )) {
        const inv = p.toolInvocation || p;
        let resolvedToolName = inv.toolName || p.toolName || inv.name || p.name;
        if (!resolvedToolName && typeof p.type === 'string' && p.type.startsWith('tool-') && p.type !== 'tool-invocation' && p.type !== 'tool-call' && p.type !== 'tool-result') {
          resolvedToolName = p.type.replace(/^tool-/, '');
        }

        const args = inv.args || inv.input || p.args || p.input;
        const result = inv.result || inv.output || p.result || p.output;
        const state = inv.state || p.state || (result !== undefined ? 'result' : 'call');

        list.push({
          toolCallId: inv.toolCallId || p.toolCallId || p.id || inv.id,
          toolName: resolvedToolName,
          args,
          input: args,
          result,
          output: result,
          state,
        });
      }
    }
  }
  return list;
}

export function evaluateToolSideEffects(
  messages: any[],
  processedToolCalls: Set<string>,
  triggerCartRefresh: () => void,
  triggerOrderPlacement: (orderId: string) => void
) {
  for (const m of messages) {
    const toolInvocations = getToolInvocations(m);
    for (const toolInvocation of toolInvocations) {
      const { toolName, result, output, state, toolCallId } = toolInvocation;
      const effectiveResult = result !== undefined ? result : output;
      const isFinished = state === 'result' || state === 'output-available' || effectiveResult !== undefined;

      if (isFinished && toolCallId && !processedToolCalls.has(toolCallId)) {
        const baseName = toolName ? toolName.replace(/^tool-/, '') : '';
        if (['add_to_cart', 'place_order', 'cancel_order'].includes(baseName)) {
          processedToolCalls.add(toolCallId);
          triggerCartRefresh();
        }
      }

      const orderData = (toolName === 'place_order' || toolName === 'tool-place_order' || (toolName && toolName.includes('place_order'))) && effectiveResult?.data ? effectiveResult.data : null;
      if (orderData && orderData.order_id) {
        const orderKey = `order_${orderData.order_id}`;
        if (!processedToolCalls.has(orderKey)) {
          processedToolCalls.add(orderKey);
          triggerOrderPlacement(orderData.order_id);
        }
      }
    }
  }
}

export function ChatPane({ onOrderPlaced }: { onOrderPlaced: (orderId: string) => void }) {
  const [userId, setUserId] = useState<string | null>(null);
  const [threadId, setThreadId] = useState<string | undefined>(undefined);
  const [restoredMessages, setRestoredMessages] = useState<any[] | undefined>(undefined);
  const [isReady, setIsReady] = useState(false);

  // Authenticated identity resolution before thread restoration
  useEffect(() => {
    let mounted = true;
    async function initIdentityAndThread() {
      try {
        const meRes = await fetch('/api/me');
        if (!meRes.ok) {
          if (mounted) setIsReady(true);
          return;
        }
        const meData = await meRes.json();
        const curUserId = meData.id;
        if (!curUserId) {
          if (mounted) setIsReady(true);
          return;
        }
        if (mounted) setUserId(curUserId);

        // User-scoped storage key only (no legacy global key)
        const storageKey = `twiggy_genie_thread_id_${curUserId}`;
        const savedThreadId = localStorage.getItem(storageKey);
        if (savedThreadId) {
          const chatRes = await fetch(`/api/chat?threadId=${savedThreadId}`);
          if (chatRes.ok) {
            const chatData = await chatRes.json();
            if (chatData && chatData.threadId && mounted) {
              setThreadId(chatData.threadId);
              if (Array.isArray(chatData.messages) && chatData.messages.length > 0) {
                setRestoredMessages(chatData.messages);
              }
            }
          } else {
            // Stale or invalid thread ID for this user - remove key
            localStorage.removeItem(storageKey);
          }
        }
      } catch (err) {
        console.error('Failed to resolve user or restore thread:', err);
      } finally {
        if (mounted) setIsReady(true);
      }
    }

    initIdentityAndThread();
    return () => {
      mounted = false;
    };
  }, []);

  if (!isReady) {
    return (
      <div className="flex flex-col h-[calc(100vh-70px)] bg-white rounded-2xl border border-gray-200 shadow-sm items-center justify-center p-6">
        <div className="text-gray-500 text-sm font-medium animate-pulse">Loading Genie Assistant...</div>
      </div>
    );
  }

  return (
    <ActiveChatPane
      userId={userId}
      initialThreadId={threadId}
      initialMessages={restoredMessages}
      onOrderPlaced={onOrderPlaced}
    />
  );
}

function ActiveChatPane({
  userId,
  initialThreadId,
  initialMessages,
  onOrderPlaced,
}: {
  userId: string | null;
  initialThreadId?: string;
  initialMessages?: any[];
  onOrderPlaced: (orderId: string) => void;
}) {
  const [threadId, setThreadId] = useState<string | undefined>(initialThreadId);
  const threadIdRef = useRef<string | undefined>(initialThreadId);

  useEffect(() => {
    threadIdRef.current = threadId;
  }, [threadId]);

  const chat = useChat({
    api: '/api/chat',
    messages: initialMessages,
    body: {
      threadId,
    },
    transport: new DefaultChatTransport({
      api: '/api/chat',
      fetch: async (input, init) => {
        let bodyObj: any = {};
        if (init?.body) {
          try {
            bodyObj = JSON.parse(init.body as string);
          } catch {}
        }
        if (threadIdRef.current) {
          bodyObj.threadId = threadIdRef.current;
        }
        const newInit = {
          ...init,
          body: JSON.stringify(bodyObj),
        };
        const res = await globalThis.fetch(input, newInit);
        const newThreadId = res.headers.get('x-thread-id');
        if (newThreadId) {
          threadIdRef.current = newThreadId;
          setThreadId(newThreadId);
          if (userId) {
            localStorage.setItem(`twiggy_genie_thread_id_${userId}`, newThreadId);
          }
        }
        return res;
      },
    }),
  } as any) as Record<string, any>;

  const deduplicatorRef = useRef(createOrderDeduplicator(onOrderPlaced));
  const processedToolCallsRef = useRef(new Set<string>());
  const messages = chat.messages || [];
  const sendMessage = chat.sendMessage || (() => {});
  const setMessages = chat.setMessages || (() => {});
  const status = chat.status || 'idle';
  const chatError = chat.error;

  useEffect(() => {
    evaluateToolSideEffects(
      messages,
      processedToolCallsRef.current,
      () => {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('twiggy-cart-refresh'));
        }
      },
      (orderId) => {
        deduplicatorRef.current.checkAndTrigger(orderId);
      }
    );
  }, [messages]);

  const [input, setInput] = useState('');
  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => setInput(e.target.value);
  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (input?.trim() && status !== 'streaming' && status !== 'submitted') {
      sendMessage({ text: input.trim() });
      setInput('');
    }
  };

  const handleNewChat = () => {
    if (chat.stop) {
      try { chat.stop(); } catch {}
    }
    setMessages([]);
    setThreadId(undefined);
    threadIdRef.current = undefined;
    if (typeof window !== 'undefined' && userId) {
      localStorage.removeItem(`twiggy_genie_thread_id_${userId}`);
    }
  };

  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const append = (msg: any) => {
    if (status !== 'streaming' && status !== 'submitted') {
      sendMessage(msg);
    }
  };

  const handlePreviewConfirm = async (acknowledged: string[]) => {
    const content = acknowledged.length > 0 ? `yes, I acknowledge ${acknowledged.join(' and ')}` : 'yes';
    await append({
      role: 'user',
      content,
    });
  };

  const samplePrompts = [
    "Spicy veg meal under ₹300, 30 min",
    "Show me safe North Indian restaurants with rating > 4",
    "Order a delicious South Indian meal",
  ];

  return (
    <div className="flex flex-col h-[calc(100vh-70px)] bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
      <div className="bg-gray-50 border-b border-gray-200 px-5 py-3 flex items-center justify-between">
        <div className="flex items-center space-x-2">
          <span className="text-xl">🧞</span>
          <div>
            <h2 className="font-bold text-gray-900 text-sm">Genie AI Assistant</h2>
            <p className="text-[11px] text-gray-500">Your secure Swiggy ordering companion</p>
          </div>
        </div>
        {messages?.length > 0 && (
          <button
            onClick={handleNewChat}
            className="text-xs text-gray-500 hover:text-gray-800 font-medium bg-white border border-gray-200 px-2.5 py-1 rounded-lg"
          >
            New Chat
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-4">
        {chatError && (
          <div className="bg-red-50 border border-red-200 text-red-800 text-xs p-3 rounded-xl mb-3 flex items-center justify-between">
            <span>Error: {chatError.message || 'Chat stream encountered an error.'}</span>
            {chat.reload && (
              <button
                onClick={() => chat.reload()}
                className="bg-red-600 hover:bg-red-700 text-white px-2.5 py-1 rounded-lg text-xs font-semibold transition"
              >
                Retry
              </button>
            )}
          </div>
        )}
        {(!messages || messages.length === 0) && (
          <div className="text-center py-12 space-y-4">
            <div className="text-5xl">🍔</div>
            <h3 className="font-bold text-gray-800 text-base">What are you craving today?</h3>
            <p className="text-xs text-gray-500 max-w-sm mx-auto">
              Genie checks safety rules, dietary restrictions, and local restaurant menus instantly.
            </p>
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              {samplePrompts.map((p, idx) => (
                <button
                  key={idx}
                  onClick={() => append({ role: 'user', content: p })}
                  className="bg-orange-50 hover:bg-orange-100 text-[#ff5200] border border-orange-200 px-3 py-1.5 rounded-full text-xs font-semibold transition"
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages?.map((m: any) => {
          const parts = getMessageParts(m);
          const toolInvocations = getToolInvocations(m);

          return (
            <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
              <div className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${
                m.role === 'user'
                  ? 'bg-[#ff5200] text-white rounded-br-none shadow-sm'
                  : 'bg-gray-100 text-gray-900 rounded-bl-none border border-gray-200'
              }`}>
                {parts.map((part: any, pIdx: number) => {
                  if (part.type === 'text') {
                    return <div key={pIdx} className="whitespace-pre-wrap">{part.text}</div>;
                  }
                  return null;
                })}

                {toolInvocations.map((toolInvocation: any, tIdx: number) => {
                  const { toolName, result } = toolInvocation;
                  const previewData = toolName === 'preview_order' && result?.data ? result.data : null;

                  return (
                    <div key={toolInvocation.toolCallId || tIdx}>
                      <ToolTrace toolInvocation={toolInvocation} />
                      {previewData && (
                        <PreviewCard previewData={previewData} onConfirm={handlePreviewConfirm} />
                      )}
                    </div>
                  );
                })}
              </div>
              <span className="text-[10px] text-gray-400 mt-1 px-1">
                {m.role === 'user' ? 'You' : 'Genie'}
              </span>
            </div>
          );
        })}
        <div ref={messagesEndRef} />
      </div>

      <form onSubmit={handleSubmit} className="border-t border-gray-200 p-3 bg-gray-50 flex items-center space-x-2">
        <input
          type="text"
          value={input ?? ''}
          onChange={handleInputChange}
          placeholder="Ask Genie (e.g. 'spicy veg meal under ₹300')..."
          className="flex-1 bg-white border border-gray-300 rounded-xl px-4 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#ff5200]"
        />
        {(status === 'streaming' || status === 'submitted') ? (
          <button
            type="button"
            onClick={() => chat.stop?.()}
            className="bg-gray-600 hover:bg-gray-700 text-white font-bold px-5 py-2.5 rounded-xl text-sm transition shadow-sm"
          >
            Stop
          </button>
        ) : (
          <button
            type="submit"
            disabled={!input?.trim()}
            className="bg-[#ff5200] hover:bg-[#e04800] disabled:bg-gray-300 text-white font-bold px-5 py-2.5 rounded-xl text-sm transition shadow-sm"
          >
            Send
          </button>
        )}
      </form>
    </div>
  );
}
