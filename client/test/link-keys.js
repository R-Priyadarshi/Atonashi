import { createLinkNonce, deriveLinkSecret, deriveTransferKey } from '../crypto.js';

// Fewer rounds than in the app: the tests are about which keys match, not how slow they are made.
export const FAST = { iterations: 10_000 };

/** The keys of one connection as its two ends make them, each seeing the nonces from its own side. */
export async function linkKeys(passphraseA, passphraseB = passphraseA) {
  const nonceA = createLinkNonce();
  const nonceB = createLinkNonce();
  const secretA = await deriveLinkSecret(passphraseA, nonceA, nonceB, FAST);
  const secretB = await deriveLinkSecret(passphraseB, nonceB, nonceA, FAST);
  return {
    a: {
      outbound: (id) => deriveTransferKey(secretA, nonceA, nonceB, id),
      inbound: (id) => deriveTransferKey(secretA, nonceB, nonceA, id),
    },
    b: {
      outbound: (id) => deriveTransferKey(secretB, nonceB, nonceA, id),
      inbound: (id) => deriveTransferKey(secretB, nonceA, nonceB, id),
    },
  };
}
