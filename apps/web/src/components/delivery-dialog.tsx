'use client';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { FieldError, Input, Label, Textarea } from '@/components/ui/primitives';
import { api, ApiError } from '@/lib/api';

const ALLOWED = ['image/jpeg', 'image/png', 'application/pdf'];

export function DeliveryDialog({ shipmentId, trackingNumber }: { shipmentId: string; trackingNumber: string }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [recipient, setRecipient] = useState('');
  const [notes, setNotes] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (recipient.trim().length < 2) return setError('Recipient name is required');
    if (!file) return setError('Attach a photo or signed PDF as proof');
    if (!ALLOWED.includes(file.type)) return setError('Only JPEG, PNG or PDF files are accepted');
    if (file.size > 5 * 1024 * 1024) return setError('File must be 5 MB or smaller');
    const fd = new FormData();
    fd.append('recipientName', recipient.trim());
    if (notes) fd.append('notes', notes);
    fd.append('proof', file);
    setBusy(true);
    setError(null);
    try {
      await api(`/deliveries/${shipmentId}`, { method: 'POST', body: fd });
      toast.success(`${trackingNumber} delivered`);
      qc.invalidateQueries();
      setOpen(false);
    } catch (err) { setError(err instanceof ApiError ? err.message : 'Upload failed'); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onOpenChange={setOpen} title={`Complete delivery · ${trackingNumber}`} description="Capture proof of delivery. The file is verified on the server." trigger={<Button variant="success" size="sm">Deliver</Button>}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <div><Label htmlFor="recipient">Recipient name</Label><Input id="recipient" value={recipient} onChange={(e) => setRecipient(e.target.value)} /></div>
        <div><Label htmlFor="proof">Photo or signed PDF</Label><Input id="proof" type="file" accept="image/jpeg,image/png,application/pdf" capture="environment" className="py-1.5" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
        <div><Label htmlFor="notes">Notes (optional)</Label><Textarea id="notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        <FieldError message={error ?? undefined} />
        <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button><Button type="submit" loading={busy}>Confirm delivery</Button></div>
      </form>
    </Dialog>
  );
}
