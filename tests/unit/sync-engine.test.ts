import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert';
import {
  recordSyncAction,
  markSyncActionStatus,
  getLocalSyncLog,
  saveLocalSyncLog,
  setSyncAuthStatus,
  isSyncAuthenticated,
} from '../../src/lib/syncEngine';

// Mock storage for Node.js environment
class MockStorage implements Storage {
  private store: Record<string, string> = {};
  get length() {
    return Object.keys(this.store).length;
  }
  clear(): void {
    this.store = {};
  }
  getItem(key: string): string | null {
    return this.store[key] ?? null;
  }
  key(index: number): string | null {
    return Object.keys(this.store)[index] ?? null;
  }
  removeItem(key: string): void {
    delete this.store[key];
  }
  setItem(key: string, value: string): void {
    this.store[key] = String(value);
  }
}

if (typeof window === 'undefined') {
  (globalThis as any).localStorage = new MockStorage();
  (globalThis as any).sessionStorage = new MockStorage();
  (globalThis as any).window = globalThis;
  (globalThis as any).dispatchEvent = () => true;
}

describe('Sync Engine & Outbox State Machine', () => {
  beforeEach(() => {
    saveLocalSyncLog([]);
  });

  it('cloud sync is strictly locked when unauthenticated', () => {
    setSyncAuthStatus(false);
    assert.strictEqual(isSyncAuthenticated(), false);
  });

  it('signing in unlocks sync authentication', () => {
    setSyncAuthStatus(true);
    assert.strictEqual(isSyncAuthenticated(), true);
  });

  it('outbox queue records and updates sync action state', () => {
    saveLocalSyncLog([]);
    const action = recordSyncAction('SAVE_SETTINGS', { fontSize: 20 }, 'pending');
    assert.strictEqual(action.action, 'SAVE_SETTINGS');
    assert.strictEqual(action.status, 'pending');

    markSyncActionStatus(action.id, 'synced', undefined, 42);
    const actions = getLocalSyncLog();
    const found = actions.find((a) => a.id === action.id);
    assert.ok(found !== undefined, 'Action should be present in outbox');
    assert.strictEqual(found?.status, 'synced');
    assert.strictEqual(found?.durationMs, 42);
  });

  it('outbox maintains strict 50-item FIFO cap', () => {
    saveLocalSyncLog([]);
    for (let i = 1; i <= 60; i++) {
      recordSyncAction('UPDATE_PROGRESS', { bookId: 'b1', step: i });
    }
    const actions = getLocalSyncLog();
    assert.strictEqual(actions.length, 50, 'Outbox must cap at exactly 50 items');
    assert.strictEqual(actions[0].payload.step, 11, 'Oldest retained item must be step 11');
    assert.strictEqual(actions[49].payload.step, 60, 'Newest item must be step 60');

    // Reset auth lock
    setSyncAuthStatus(false);
  });
});
