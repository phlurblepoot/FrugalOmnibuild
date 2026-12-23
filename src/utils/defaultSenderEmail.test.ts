import { describe, expect, it, vi } from 'vitest';
import { getDefaultSenderEmail } from './defaultSenderEmail';
import { getMailAccounts } from './store';

vi.mock('./store', () => ({ getMailAccounts: vi.fn() }));

describe('getDefaultSenderEmail', () => {
  const connected = {
    id: 'a', status: 'syncing', provider: 'imap', emailAddress: 'one@example.com',
    displayName: null, isDefault: 0, unreadCount: 0,
  };
  const preferred = { ...connected, id: 'b', emailAddress: 'two@example.com', isDefault: 1 };
  it('uses the current user’s preferred account and skips inaccessible accounts', async () => {
    vi.mocked(getMailAccounts).mockResolvedValueOnce([connected, preferred]);
    expect(await getDefaultSenderEmail()).toBe('two@example.com');
    vi.mocked(getMailAccounts).mockResolvedValueOnce([connected, { ...preferred, status: 'auth_error' }]);
    expect(await getDefaultSenderEmail()).toBe('one@example.com');
  });

  it('leaves the company fallback available when disconnected or offline', async () => {
    vi.mocked(getMailAccounts).mockResolvedValueOnce([]);
    expect(await getDefaultSenderEmail()).toBe('');
    vi.mocked(getMailAccounts).mockRejectedValueOnce(new Error('offline'));
    expect(await getDefaultSenderEmail()).toBe('');
  });
});
