import { useSyncExternalStore } from 'react';

export interface StreamingState {
  videoId: string;
  title: string;
  error?: string;
}

let current: StreamingState | null = null;
const listeners = new Set<() => void>();

const emit = (): void => listeners.forEach((listener) => listener());

export const beginStream = (videoId: string, title: string): void => {
  current = { videoId, title };
  emit();
};

export const finishStream = (error?: string): void => {
  current = error ? { ...(current ?? { videoId: '', title: '' }), error } : null;
  emit();
};

export const dismissStream = (): void => {
  current = null;
  emit();
};

export const isStreaming = (videoId: string): boolean =>
  current?.videoId === videoId && !current.error;

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);

  return () => listeners.delete(listener);
};

const snapshot = (): StreamingState | null => current;

export const useStreamingState = (): StreamingState | null =>
  useSyncExternalStore(subscribe, snapshot, snapshot);
