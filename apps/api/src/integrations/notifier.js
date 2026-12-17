// MOCK notification provider (email/SMS). Failure can be injected via the
// `notifications.provider_down` flag to exercise retries and dead-lettering.
import { flag } from '../lib/flags.js';

const sentKeys = new Set(); // provider-side dedupe, mirrors real providers' idempotency keys

export async function deliver(notification) {
  if (await flag('notifications.provider_down')) {
    const e = new Error('Notification provider unavailable (simulated 503)');
    e.retryable = true;
    throw e;
  }
  if (sentKeys.has(notification.dedupe_key)) return { providerMessageId: `dup-${notification.dedupe_key}`, duplicate: true };
  sentKeys.add(notification.dedupe_key);
  return { providerMessageId: `mock-${notification.id}`, duplicate: false };
}
