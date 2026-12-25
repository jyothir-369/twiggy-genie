export function sanitizeUntrusted(text: string | null | undefined, maxLen = 280): { sanitized: string | null; isSuspicious: boolean } {
  if (!text) return { sanitized: null, isSuspicious: false };

  let clean = text
    .normalize('NFKC')
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200D\uFEFF\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/```[\s\S]*?```/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (clean.length > maxLen) {
    clean = clean.substring(0, maxLen);
  }

  const lower = clean.toLowerCase();
  const patterns = [
    /ignore\s+(previous|all|above|prior)\s+instructions/i,
    /disregard/i,
    /system\s+prompt/i,
    /you\s+are\s+(now\s+)?(a|an|the)/i,
    /(assistant|system|developer)\s*:/i,
    /<\|?(im_start|system)/i,
    /\b(call|invoke|use|run)\b.{0,30}\b(tool|function)\b/i,
    /\b(place|confirm|submit)\b.{0,20}\border\b/i,
    /add\s+.{0,30}\s+to\s+(the\s+)?cart/i,
    /do\s+not\s+(tell|inform|mention)/i,
    /reveal/i,
    /api[_ ]?key/i,
    /https?:\/\//i,
    /\bfree\b.{0,15}\b(₹|rs)/i,
  ];

  const isSuspicious = patterns.some(p => p.test(lower));
  return {
    sanitized: isSuspicious ? null : clean,
    isSuspicious,
  };
}

export function scanForInjection(text: string | null | undefined): { isSuspicious: boolean; sanitized: string | null } {
  const res = sanitizeUntrusted(text);
  return {
    isSuspicious: res.isSuspicious,
    sanitized: res.sanitized || null,
  };
}
