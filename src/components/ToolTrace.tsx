import React, { useState } from 'react';

export function ToolTrace({ toolInvocation }: { toolInvocation: any }) {
  const [open, setOpen] = useState(false);
  const { toolName, args, state, result } = toolInvocation;
  const isError = result?.isError || result?.error || (result?.data && result.data.error);

  let summary = `Called ${toolName}`;
  if (toolName === 'search_restaurants') summary = `Searched restaurants${args?.cuisine ? ` (${args.cuisine})` : ''}${args?.query ? ` for "${args.query}"` : ''}`;
  if (toolName === 'get_menu') summary = `Loaded menu for restaurant ${args?.restaurant_id || ''}`;
  if (toolName === 'add_to_cart') summary = `Added item to cart (qty: ${args?.quantity || 1})`;
  if (toolName === 'preview_order') summary = `Previewed order & calculated total`;
  if (toolName === 'place_order') summary = `Placed order`;
  if (toolName === 'track_order') summary = `Checked order status`;
  if (toolName === 'cancel_order') summary = `Cancelled order`;

  const errorCode = isError ? (result?.error?.code || result?.data?.error?.code || 'GUARDRAIL_BLOCKED') : null;
  const latency = result?.latencyMs ?? toolInvocation.latencyMs;

  return (
    <div className={`my-1.5 text-xs rounded-lg border ${isError ? 'bg-red-50 border-red-200 text-red-900' : 'bg-gray-50 border-gray-200 text-gray-800'}`}>
      <div
        onClick={() => setOpen(!open)}
        className="px-3 py-2 flex items-center justify-between cursor-pointer select-none font-medium hover:bg-gray-100/50 rounded-lg"
      >
        <div className="flex items-center space-x-2">
          <span className={`w-2 h-2 rounded-full ${isError ? 'bg-red-500 animate-pulse' : state === 'result' ? 'bg-green-500' : 'bg-yellow-500 animate-spin'}`} />
          <span className="font-semibold">{summary}</span>
          {errorCode && <span className="bg-red-200 text-red-800 px-1.5 py-0.5 rounded text-[10px] font-bold">{errorCode}</span>}
          {latency !== undefined && <span className="text-gray-400 text-[10px]">({latency}ms)</span>}
        </div>
        <span className="text-gray-400 text-[10px]">{open ? '▲ Hide details' : '▼ View details'}</span>
      </div>

      {open && (
        <div className="px-3 pb-2 pt-1 border-t border-gray-200/60 font-mono text-[11px] space-y-1 overflow-x-auto">
          <div><strong className="text-gray-500">Arguments:</strong> {JSON.stringify(args, null, 2)}</div>
          {state === 'result' && (
            <div><strong className="text-gray-500">Result:</strong> {JSON.stringify(result, null, 2)}</div>
          )}
        </div>
      )}
    </div>
  );
}
