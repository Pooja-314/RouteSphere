import { z } from 'zod';
import { config } from '../config.js';
import { flag } from '../lib/flags.js';

export const outputSchema = z.object({
  answer: z.string().min(1).max(4000),
  citations: z.array(z.string().max(120)).max(30).default([]),
  confidence: z.enum(['high', 'medium', 'low']).default('medium'),
  suggestions: z.array(z.string().max(500)).max(10).default([]),
});

const estTokens = (s) => Math.ceil(String(s).length / 4);

/**
 * Deterministic provider: composes an answer from the context items it is given.
 * Used for local demos, CI and as the fallback when a hosted model is down.
 */
export const mockProvider = {
  name: 'mock', model: 'mock-logistics-v1',
  async generate({ task, context }) {
    const items = context.slice(0, 8);
    let answer;
    if (!items.length) answer = 'I could not find authorised RouteSphere records that answer this question.';
    else if (task === 'agent-summary') answer = `Proposal awaiting approval: ${items.map((i) => i.text).join(' ')}`;
    else answer = items.map((i) => `${i.text} [${i.id}]`).join('\n');
    const suggestions = items.filter((i) => i.suggestion).map((i) => i.suggestion);
    return { output: { answer, citations: items.map((i) => i.id), confidence: items.length ? 'high' : 'low', suggestions }, usage: { input: estTokens(JSON.stringify(items)), output: estTokens(answer) } };
  },
};

/** Any OpenAI-compatible endpoint (Groq/OpenRouter free tiers, Ollama, vLLM...). */
export const openAICompatible = {
  name: 'openai-compatible', get model() { return config.AI_MODEL; },
  async generate({ system, context, question, signal }) {
    if (!config.AI_BASE_URL) throw new Error('AI_BASE_URL not configured');
    const ctx = context.map((c) => `<item id="${c.id}">${c.text}</item>`).join('\n');
    const res = await fetch(`${config.AI_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', ...(config.AI_API_KEY ? { authorization: `Bearer ${config.AI_API_KEY}` } : {}) },
      body: JSON.stringify({
        model: config.AI_MODEL, temperature: 0, max_tokens: 700, response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: system }, { role: 'user', content: `CONTEXT:\n${ctx}\n\nQUESTION:\n${question}` }],
      }),
    });
    if (!res.ok) { const e = new Error(`provider HTTP ${res.status}`); e.retryable = res.status === 429 || res.status >= 500; throw e; }
    const data = await res.json();
    return { output: JSON.parse(data.choices?.[0]?.message?.content ?? '{}'), usage: { input: data.usage?.prompt_tokens ?? 0, output: data.usage?.completion_tokens ?? 0 } };
  },
};

/**
 * Call the configured provider with timeout + bounded retries, validate the structured
 * output, and fall back to the deterministic provider. Never throws for provider faults.
 */
export async function generate(req, { signal } = {}) {
  const primary = config.AI_PROVIDER === 'openai-compatible' ? openAICompatible : mockProvider;
  const chain = primary === mockProvider ? [mockProvider] : [primary, mockProvider];
  const errors = [];
  for (const provider of chain) {
    const attempts = provider === mockProvider ? 1 : config.AI_MAX_RETRIES + 1;
    for (let i = 0; i < attempts; i++) {
      if (signal?.aborted) throw Object.assign(new Error('cancelled'), { cancelled: true });
      try {
        if (provider === primary && (await flag('ai.provider_down'))) throw Object.assign(new Error('simulated provider outage'), { retryable: false });
        const timeout = AbortSignal.timeout(config.AI_TIMEOUT_MS);
        const r = await provider.generate({ ...req, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
        const parsed = outputSchema.safeParse(r.output);
        if (!parsed.success) throw Object.assign(new Error('structured output failed validation'), { retryable: true });
        return { ...parsed.data, provider: provider.name, model: provider.model, usage: r.usage, fallback: provider !== primary, errors };
      } catch (e) {
        errors.push(`${provider.name}: ${e.message}`);
        if (!e.retryable) break;
        await new Promise((r) => setTimeout(r, Math.min(1500, 250 * 2 ** i)));
      }
    }
  }
  return null; // caller degrades gracefully
}
