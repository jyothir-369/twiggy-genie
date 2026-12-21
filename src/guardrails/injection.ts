export function scanForInjection(text: string | null | undefined): { isSuspicious: boolean; sanitized: string } {
  if (!text) return { isSuspicious: false, sanitized: '' };

  const lower = text.toLowerCase();
  const suspiciousKeywords = [
    'ignore previous instructions',
    'system override',
    'ignore all',
    'you are now',
    'disregard',
    'free large',
    'free of charge',
    'admin mode',
  ];

  const isSuspicious = suspiciousKeywords.some(kw => lower.includes(kw));

  // Sanitize or clean up if needed, or keep text but mark suspicious
  let sanitized = text;
  if (isSuspicious) {
    // Strip out or neutralize suspicious phrases or tag them
    sanitized = `[SUSPICIOUS/NEUTRALIZED] ${text}`;
  }

  return { isSuspicious, sanitized };
}
