// The account list must belong to the signed-in user. Never fall back to a
// disconnected default while a usable account is available.
export const isSendable = (account: { status: string }): boolean =>
  account.status === 'ok' || account.status === 'syncing';

export function pickSendableAccount<T extends { status: string; isDefault: number }>(accounts: T[]): T | null {
  return accounts.find(a => a.isDefault && isSendable(a)) ?? accounts.find(isSendable) ?? null;
}
