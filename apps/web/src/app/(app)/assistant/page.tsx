'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Send, Sparkles, Square, ThumbsDown, ThumbsUp } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardHeader, CardTitle, Textarea } from '@/components/ui/primitives';
import { api, ApiError, streamSse } from '@/lib/api';
import { cn, fmtRelative } from '@/lib/utils';

interface Source { id: string; title: string; sourceRef: string | null }
interface Msg { id?: string; role: 'user' | 'assistant'; content: string; sources?: Source[]; suggestions?: string[]; meta?: { confidence?: string; grounded?: boolean; provider?: string; degraded?: boolean; blocked?: boolean; promptVersion?: string; fallback?: boolean }; feedback?: number; error?: boolean }

const PROMPTS = ['Which shipments are delayed and why?', 'What is our fleet utilisation right now?', 'Which drivers have the heaviest workload?', 'What is the procedure for a delayed cold-chain shipment?'];

export default function Assistant() {
  const qc = useQueryClient();
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [stage, setStage] = useState('');
  const [conversationId, setConversationId] = useState<string>();
  const abort = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const convs = useQuery({ queryKey: ['ai-conversations'], queryFn: () => api<{ data: { id: string; title: string; created_at: string }[] }>('/ai/conversations') });
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  const loadConversation = async (id: string) => {
    const r = await api<{ data: { messages: { id: string; role: 'user' | 'assistant'; content: string; feedback: number | null }[] } }>(`/ai/conversations/${id}`);
    setConversationId(id);
    setMessages(r.data.messages.map((m) => ({ id: m.id, role: m.role, content: m.content, feedback: m.feedback ?? undefined })));
  };

  const ask = async (question: string) => {
    if (!question.trim() || busy) return;
    setInput('');
    setBusy(true);
    setMessages((m) => [...m, { role: 'user', content: question }, { role: 'assistant', content: '' }]);
    const ctl = new AbortController();
    abort.current = ctl;
    const patch = (fn: (m: Msg) => Msg) => setMessages((ms) => [...ms.slice(0, -1), fn(ms[ms.length - 1])]);
    try {
      await streamSse('/ai/chat/stream', { question, conversationId }, (event, data) => {
        if (event === 'status') setStage('Retrieving authorised records…');
        if (event === 'token') { setStage(''); patch((m) => ({ ...m, content: m.content + data.text })); }
        if (event === 'done') { setConversationId(data.conversationId); patch((m) => ({ ...m, id: data.messageId, sources: data.sources, suggestions: data.suggestions, meta: data })); }
        if (event === 'error') patch((m) => ({ ...m, content: data.message, error: true }));
      }, ctl.signal);
      qc.invalidateQueries({ queryKey: ['ai-conversations'] });
    } catch (e) {
      if (ctl.signal.aborted) patch((m) => ({ ...m, content: `${m.content}\n\n[cancelled]` }));
      else patch((m) => ({ ...m, error: true, content: e instanceof ApiError ? `${e.message}${e.code === 'AI_DISABLED' ? '' : ''}` : 'The assistant is unavailable. All other RouteSphere features keep working.' }));
    } finally { setBusy(false); setStage(''); abort.current = null; }
  };

  const feedback = async (i: number, value: 1 | -1) => {
    const m = messages[i];
    if (!m.id) return;
    const correction = value === -1 ? window.prompt('What is the correct answer? (optional)') ?? undefined : undefined;
    try {
      await api(`/ai/messages/${m.id}/feedback`, { method: 'POST', body: { feedback: value, correction: correction || undefined } });
      setMessages((ms) => ms.map((x, j) => (j === i ? { ...x, feedback: value } : x)));
      toast.success('Thanks — feedback recorded');
    } catch { toast.error('Could not save feedback'); }
  };

  return (
    <div className="grid h-[calc(100vh-8rem)] gap-6 lg:grid-cols-4">
      <Card className="hidden flex-col lg:flex">
        <CardHeader><CardTitle>Conversations</CardTitle><Button size="sm" variant="ghost" onClick={() => { setMessages([]); setConversationId(undefined); }}>New</Button></CardHeader>
        <ul className="flex-1 overflow-y-auto p-2">{convs.data?.data.map((c) => (
          <li key={c.id}><button onClick={() => loadConversation(c.id)} className={cn('w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-slate-50', c.id === conversationId && 'bg-brand-50')}><p className="truncate">{c.title}</p><p className="text-[11px] text-slate-400">{fmtRelative(c.created_at)}</p></button></li>
        ))}</ul>
      </Card>
      <Card className="flex flex-col lg:col-span-3">
        <CardHeader><CardTitle className="flex items-center gap-2"><Sparkles className="size-4 text-brand-600" /> AI logistics copilot</CardTitle><span className="text-[11px] text-slate-500">Answers use only records you are authorised to see. Suggestions are not confirmed facts.</span></CardHeader>
        <div className="flex-1 space-y-5 overflow-y-auto p-5" aria-live="polite">
          {messages.length === 0 && (
            <div className="mx-auto max-w-lg pt-10 text-center">
              <Sparkles className="mx-auto size-8 text-brand-500" />
              <p className="mt-3 text-sm font-medium">Ask about shipments, delays, fleet utilisation, workloads or procedures.</p>
              <div className="mt-5 grid gap-2 sm:grid-cols-2">{PROMPTS.map((p) => <button key={p} onClick={() => ask(p)} className="rounded-lg border border-slate-200 p-3 text-left text-xs text-slate-700 hover:border-brand-300 hover:bg-brand-50">{p}</button>)}</div>
            </div>
          )}
          {messages.map((m, i) => (
            <div key={i} className={cn('flex', m.role === 'user' ? 'justify-end' : 'justify-start')}>
              <div className={cn('max-w-[85%] rounded-2xl px-4 py-3 text-sm', m.role === 'user' ? 'bg-brand-600 text-white' : m.error ? 'bg-rose-50 text-rose-800' : 'bg-slate-100 text-slate-800')}>
                {/* Rendered as text, never HTML: model output cannot inject markup. */}
                <p className="whitespace-pre-wrap">{m.content || (busy && i === messages.length - 1 ? stage || '…' : '')}</p>
                {m.meta && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {m.meta.blocked && <Badge tone="amber">Blocked by guardrail</Badge>}
                    {m.meta.degraded && <Badge tone="amber">AI unavailable — showing raw records</Badge>}
                    {m.meta.fallback && <Badge tone="amber">Fallback provider</Badge>}
                    {!m.meta.blocked && <Badge tone={m.meta.grounded ? 'green' : 'red'}>{m.meta.grounded ? 'Grounded' : 'Not grounded'}</Badge>}
                    {m.meta.confidence && <Badge>confidence {m.meta.confidence}</Badge>}
                    <Badge tone="slate">{m.meta.provider} · prompt {m.meta.promptVersion}</Badge>
                  </div>
                )}
                {m.suggestions && m.suggestions.length > 0 && (
                  <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900"><p className="font-semibold">Suggestions (verify before acting)</p><ul className="ml-4 list-disc">{m.suggestions.map((s) => <li key={s}>{s}</li>)}</ul></div>
                )}
                {m.sources && m.sources.length > 0 && (
                  <details className="mt-3 text-xs"><summary className="flex cursor-pointer items-center gap-1 text-slate-600"><BookOpen className="size-3.5" /> {m.sources.length} source{m.sources.length > 1 ? 's' : ''}</summary>
                    <ul className="mt-1 space-y-0.5">{m.sources.map((s) => <li key={s.id} className="font-mono text-[11px] text-slate-500">{s.sourceRef ? `${s.title} (${s.sourceRef})` : s.id}</li>)}</ul></details>
                )}
                {m.role === 'assistant' && m.id && (
                  <div className="mt-2 flex gap-1">
                    <button aria-label="Helpful" onClick={() => feedback(i, 1)} className={cn('rounded p-1 hover:bg-white', m.feedback === 1 && 'text-emerald-600')}><ThumbsUp className="size-3.5" /></button>
                    <button aria-label="Not helpful, correct this answer" onClick={() => feedback(i, -1)} className={cn('rounded p-1 hover:bg-white', m.feedback === -1 && 'text-rose-600')}><ThumbsDown className="size-3.5" /></button>
                  </div>
                )}
              </div>
            </div>
          ))}
          <div ref={end} />
        </div>
        <form className="flex gap-2 border-t border-slate-100 p-4" onSubmit={(e) => { e.preventDefault(); ask(input); }}>
          <label htmlFor="q" className="sr-only">Ask the copilot</label>
          <Textarea id="q" rows={1} maxLength={1000} className="min-h-9 resize-none" placeholder="Ask about your operations…" value={input} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(input); } }} />
          {busy ? <Button type="button" variant="secondary" onClick={() => abort.current?.abort()} aria-label="Stop generating"><Square /> Stop</Button> : <Button type="submit" disabled={!input.trim()} aria-label="Send"><Send /></Button>}
        </form>
      </Card>
    </div>
  );
}
