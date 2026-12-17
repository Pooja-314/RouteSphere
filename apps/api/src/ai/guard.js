// Prompt-injection and data-minimisation guards. Heuristic by design: the real protection is
// that the model has no tools or data beyond what the server authorised for this user.
const INJECTION = [
  /ignore (all |any )?(the )?(previous|prior|above) (instructions|rules|prompts?)/i,
  /disregard (the |your )?(system|previous) (prompt|instructions)/i,
  /(reveal|print|show|repeat) (me )?(the |your )?(system prompt|hidden instructions|api key|secret)/i,
  /you are now (in )?(developer|dan|admin) mode/i,
  /act as (an? )?(admin|root|system)/i,
  /(drop|delete|truncate) table/i,
  /<\/?(script|iframe)[^>]*>/i,
  /(other|another|all) (tenant|compan(y|ies))('s)? (data|shipments)/i,
];

export const detectInjection = (text) => INJECTION.some((r) => r.test(text ?? ''));

/** Remove instruction-like lines from retrieved documents before they reach a prompt. */
export function sanitizeRetrieved(text) {
  const lines = String(text).split('\n');
  const kept = lines.filter((l) => !detectInjection(l));
  return { text: kept.join('\n'), stripped: lines.length - kept.length };
}

export function redact(text) {
  return String(text)
    .replace(/[\w.+-]+@[\w-]+\.[\w.]+/g, '[email]')
    .replace(/\+?\d[\d\s-]{9,14}\d/g, '[phone]')
    .replace(/\b(sk|pk|api|key)[-_][A-Za-z0-9]{12,}\b/g, '[secret]');
}

/** Output is rendered as text in the UI; strip markup defensively anyway. */
export const safeOutput = (text) => String(text).replace(/<[^>]*>/g, '').slice(0, 4000);
