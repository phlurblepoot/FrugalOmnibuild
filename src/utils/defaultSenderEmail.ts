import { getMailAccounts } from './store';
import { pickSendableAccount } from '../../shared/mailSender';

/** The active user's address. Offline or disconnected documents can still
 *  use the company contact provided by their own document settings. */
export async function getDefaultSenderEmail(): Promise<string> {
  try {
    return pickSendableAccount(await getMailAccounts())?.emailAddress.trim() || '';
  } catch {
    return '';
  }
}
