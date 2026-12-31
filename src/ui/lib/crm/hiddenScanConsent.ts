/** Explicit opt-in for sending a Zalo session to the GoTek roster endpoint. */
import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'zago.crm.gotekRosterConsent.v1';

export interface HiddenScanConsent {
  granted: boolean;
  /** Time of agreeing (ms); null when not agreed / turned off. */
  at: number | null;
}

const OFF: HiddenScanConsent = { granted: false, at: null };
let cached: HiddenScanConsent | null = null;
const listeners = new Set<() => void>();

function readStored(): HiddenScanConsent {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (!raw) return OFF;
    const parsed = JSON.parse(raw) as Partial<HiddenScanConsent> | null;
    return parsed?.granted === true ? { granted: true, at: Number(parsed.at) || null } : OFF;
  } catch {
    return OFF;
  }
}

function notify(): void {
  for (const listener of listeners) listener();
}

export function getHiddenScanConsent(): HiddenScanConsent {
  if (!cached) cached = readStored();
  return cached;
}

/** Agreed to send the Zalo login session to the Zago Care server to scan hidden groups (on this machine). */
export function hasHiddenScanConsent(): boolean {
  return getHiddenScanConsent().granted;
}

/** On (the user just agreed) / off (agreement withdrawn, sending stops at once). */
export function setHiddenScanConsent(granted: boolean, now: number = Date.now()): void {
  cached = granted ? { granted: true, at: now } : OFF;
  try {
    if (granted) globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(cached));
    else globalThis.localStorage?.removeItem(STORAGE_KEY);
  } catch { /* localStorage broken: still applies in this session */ }
  notify();
}

export function subscribeHiddenScanConsent(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

// Another window of the app changed the choice → read it again
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== STORAGE_KEY) return;
    cached = readStored();
    notify();
  });
}

export function useHiddenScanConsent(): HiddenScanConsent {
  return useSyncExternalStore(subscribeHiddenScanConsent, getHiddenScanConsent, () => OFF);
}

/** Test only: forget the value already read. */
export function resetHiddenScanConsentCache(): void {
  cached = null;
}
