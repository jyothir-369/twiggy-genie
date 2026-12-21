'use client';

import React, { useState, useRef, useEffect } from 'react';
import { useChat } from '@ai-sdk/react';
import { ToolTrace } from './ToolTrace';
import { PreviewCard } from './PreviewCard';

export function ChatPane({ onOrderPlaced }: { onOrderPlaced: (orderId: string) => void }) {
  const chat = useChat({
    api: '/api/chat',
  } as any) as Record<string, any>;

  const messages = chat.messages || [];
  const sendMessage = chat.sendMessage || (() => {});
  const setMessages = chat.setMessages || (() => {});
  const status = chat.status || 'idle';

  const [input, setInput] = useState('');
  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => setInput(e.target.value);
  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (input?.trim()) {
      sendMessage({ text: input.trim() });
      setInput('');
    }
  };

  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const append = (msg: any) => sendMessage(msg);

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
            onClick={() => setMessages([])}
            className="text-xs text-gray-500 hover:text-gray-800 font-medium bg-white border border-gray-200 px-2.5 py-1 rounded-lg"
          >
            New Chat
          </button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto p-5 space-y-4">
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

        {messages?.map((m: any) => (
          <div key={m.id} className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}>
            <div className={`max-w-[85%] rounded-2xl px-4 py-3 text-sm ${
              m.role === 'user'
                ? 'bg-[#ff5200] text-white rounded-br-none shadow-sm'
                : 'bg-gray-100 text-gray-900 rounded-bl-none border border-gray-200'
            }`}>
              <div className="whitespace-pre-wrap">{m.content}</div>

              {m.toolInvocations?.map((toolInvocation: any) => {
                const { toolName, result } = toolInvocation;
                const previewData = toolName === 'preview_order' && result?.data ? result.data : null;
                const orderData = toolName === 'place_order' && result?.data ? result.data : null;

                if (orderData && orderData.order_id) {
                  onOrderPlaced(orderData.order_id);
                }

                return (
                  <div key={toolInvocation.toolCallId}>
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
        ))}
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
        <button
          type="submit"
          disabled={status === 'streaming' || !input?.trim()}
          className="bg-[#ff5200] hover:bg-[#e04800] disabled:bg-gray-300 text-white font-bold px-5 py-2.5 rounded-xl text-sm transition shadow-sm"
        >
          Send
        </button>
      </form>
    </div>
  );
}
