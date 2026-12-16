import { useEffect, useState } from 'react';
import { apiFetch } from './api';

export interface LinkedPlayer {
  username: string;
  minecraftUuid: string;
  sharedIps: number;
  directIps: number;
  activeBans: number;
  activeMutes: number;
  risk: 'Low' | 'Elevated' | 'High';
}
interface Step {
  durationFormatted: string;
  punishmentType: string;
  points: number;
}
export interface Review {
  linkedAccounts: LinkedPlayer[];
  history: Record<string, {duration?: number; unstarted: boolean; pardoned: boolean; active: boolean; effectiveExpiry?: number}>;
  preview?: {
    priorOffenses: number;
    queued: number;
    offenseLevel: 'first' | 'medium' | 'habitual';
    singleSeverity?: Step;
    lenient?: Step;
    regular?: Step;
    aggravated?: Step;
  };
}

export function previewStep(preview: Review['preview'], severity?: string) {
  return preview?.singleSeverity ?? (severity === 'low' ? preview?.lenient : severity === 'severe' ? preview?.aggravated : preview?.regular);
}

export function useReview(uuid?: string | null, ordinal?: number, version = 0) {
  const url = uuid ? '/panel/players/' + encodeURIComponent(uuid) + '/review' +
    (ordinal === undefined ? '' : '?typeOrdinal=' + ordinal) : '';
  const [result, setResult] = useState<{url: string; data?: Review; error?: string}>();
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    apiFetch<Review>(url, {signal: controller.signal})
      .then(data => { if (!controller.signal.aborted) setResult({url, data}); })
      .catch(error => { if (!controller.signal.aborted) setResult({url, error: error.message}); });
    return () => controller.abort();
  }, [url, version]);
  return result?.url === url ? result : undefined;
}
