import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectionState, reportConnectionFailure, reportConnectionSuccess, retryConnection } from './connection';

describe('connection store', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    reportConnectionSuccess();
  });

  afterEach(() => {
    reportConnectionSuccess();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('ignores non-connectivity HTTP errors and enters offline mode on network failure with backoff', () => {
    reportConnectionFailure(404);
    expect(connectionState.online).toBe(true);

    reportConnectionFailure(0);
    expect(connectionState.online).toBe(false);
    expect(connectionState.failures).toBe(1);
    expect(connectionState.retryInMs).toBe(2000);

    reportConnectionFailure(0);
    expect(connectionState.retryInMs).toBe(2000);
  });

  it('recovers via probe and dispatches aimux:refresh', async () => {
    const refreshSpy = vi.fn();
    window.addEventListener('aimux:refresh', refreshSpy);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true }), { status: 200 })));

    reportConnectionFailure(503);
    expect(connectionState.online).toBe(false);

    await vi.advanceTimersByTimeAsync(2100);
    expect(connectionState.online).toBe(true);
    expect(connectionState.failures).toBe(0);
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    window.removeEventListener('aimux:refresh', refreshSpy);
  });

  it('reschedules with exponential backoff when probe still fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    reportConnectionFailure(0);
    const ok = await retryConnection();
    expect(ok).toBe(false);
    expect(connectionState.online).toBe(false);
    expect(connectionState.retryInMs).toBe(4000);
  });
});
