/**
 * What two devices can do together
 *
 * Each says which versions it knows, what it can do and what it needs. They work together where the
 * versions overlap and each has what the other needs; nonsense counts as nothing.
 */

import {
  buildLocalCapabilities,
  sanitizeCapabilities,
  evaluateCapabilityCompatibility,
  peerSupportsFeature,
  FEATURE_CALL,
  FEATURE_LIVE_RELAY,
  FEATURE_GROUP,
  FEATURE_BOARD,
  FEATURE_HOWL,
} from '../capabilities.js';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

export async function runCapabilitiesNegotiationTest() {
  console.log('--- STARTING CAPABILITIES NEGOTIATION TEST ---');

  const local = buildLocalCapabilities();
  const peer = sanitizeCapabilities(buildLocalCapabilities());

  assert(!!peer, 'Expected peer capabilities to sanitize');

  const ok = evaluateCapabilityCompatibility(local, peer);
  assert(ok.ok === true, `Expected compatible result, got ${JSON.stringify(ok)}`);
  assert(ok.negotiatedVersion === 1, 'Expected negotiated version 1');

  // A build without connection-bound keys is refused in both directions. If
  // the binding were optional, whoever relays the capability messages could remove it.
  assert(local.features.includes('link-binding-v1'), 'Expected link-binding-v1 to be advertised');
  assert(local.requiredFeatures.includes('link-binding-v1'), 'Expected link-binding-v1 to be required');
  const olderBuild = sanitizeCapabilities({
    v: 1,
    protocolVersion: 1,
    minSupported: 1,
    features: ['capabilities-v1', 'ready-v1', 'receipt-v2', 'secure-passphrase-v1', 'flow-v1'],
    requiredFeatures: ['capabilities-v1'],
  });
  const seenFromNew = evaluateCapabilityCompatibility(local, olderBuild);
  assert(seenFromNew.ok === false && seenFromNew.code === 'peer_missing_required',
    `Expected an older build to be refused, got ${JSON.stringify(seenFromNew)}`);
  assert(seenFromNew.reason.includes('link-binding-v1'), 'Expected the reason to name the missing feature');
  const seenFromOld = evaluateCapabilityCompatibility(olderBuild, local);
  assert(seenFromOld.ok === false && seenFromOld.code === 'local_missing_required',
    `Expected the older build to see itself as incompatible, got ${JSON.stringify(seenFromOld)}`);

  // Calls through the relay and calls of several are extras. A build from before them
  // is met as before, and is called, but not in those two ways.
  // So are the page for everybody and the guard against a howl.
  const extras = [FEATURE_LIVE_RELAY, FEATURE_GROUP, FEATURE_BOARD, FEATURE_HOWL];
  const before49 = sanitizeCapabilities({
    ...local,
    features: local.features.filter((name) => !extras.includes(name)),
  });
  assert(evaluateCapabilityCompatibility(local, before49).ok && evaluateCapabilityCompatibility(before49, local).ok,
    'Expected a build without calls through the relay to be met as before');
  assert(peerSupportsFeature(before49, FEATURE_CALL), 'Expected it to be called');
  for (const extra of extras) {
    assert(peerSupportsFeature(peer, extra), `Expected ${extra} to be advertised`);
    assert(!peerSupportsFeature(before49, extra), `Expected ${extra} to be missing from the older build`);
  }

  const versionMismatch = evaluateCapabilityCompatibility(
    buildLocalCapabilities({ protocolVersion: 3, minSupported: 3 }),
    sanitizeCapabilities({
      v: 1,
      protocolVersion: 1,
      minSupported: 1,
      features: ['capabilities-v1'],
      requiredFeatures: ['capabilities-v1'],
    })
  );
  assert(versionMismatch.ok === false, 'Expected version mismatch');
  assert(versionMismatch.code === 'version_mismatch', `Unexpected code: ${versionMismatch.code}`);

  const peerMissingRequired = evaluateCapabilityCompatibility(
    buildLocalCapabilities({
      requiredFeatures: ['capabilities-v1', 'receipt-v1'],
      features: ['capabilities-v1', 'receipt-v1'],
    }),
    sanitizeCapabilities({
      v: 1,
      protocolVersion: 1,
      minSupported: 1,
      features: ['capabilities-v1'],
      requiredFeatures: ['capabilities-v1'],
    })
  );
  assert(peerMissingRequired.ok === false, 'Expected peer missing required feature mismatch');
  assert(peerMissingRequired.code === 'peer_missing_required', `Unexpected code: ${peerMissingRequired.code}`);

  const localMissingRequired = evaluateCapabilityCompatibility(
    buildLocalCapabilities({
      features: ['capabilities-v1'],
      requiredFeatures: ['capabilities-v1'],
    }),
    sanitizeCapabilities({
      v: 1,
      protocolVersion: 1,
      minSupported: 1,
      features: ['capabilities-v1', 'ready-v1'],
      requiredFeatures: ['capabilities-v1', 'ready-v1'],
    })
  );
  assert(localMissingRequired.ok === false, 'Expected local missing required feature mismatch');
  assert(localMissingRequired.code === 'local_missing_required', `Unexpected code: ${localMissingRequired.code}`);

  // A device of December 2026 reads the first 32 names only. All it knows is among them, and
  // what it does not know is asked for by nobody.
  const names = local.features;
  const added = ['print-v1', 'print-pdf-v1', 'call-ways-v1', 'circle-v1', 'call-goes-on-v1'];
  assert(added.every((name) => names.indexOf(name) >= names.length - added.length), 'New names come last');
  assert(names.length - added.length <= 32, `An older device misses ${names.slice(32).filter((name) => !added.includes(name))}`);
  assert(!local.requiredFeatures.some((name) => added.includes(name)), 'And are not required');
  const many = Array.from({ length: 80 }, (_, i) => `feature-${i}`);
  const read = sanitizeCapabilities({ v: 1, protocolVersion: 1, minSupported: 1, features: many, requiredFeatures: [] });
  assert(read.features.length === 64 && read.features[63] === 'feature-63', `This one reads 64: ${read.features.length}`);

  const invalid = sanitizeCapabilities({
    v: 1,
    protocolVersion: 1,
    minSupported: 2,
    features: [],
    requiredFeatures: [],
  });
  assert(invalid === null, 'Expected invalid capabilities payload to sanitize to null');

  const pending = evaluateCapabilityCompatibility(local, null);
  assert(pending.ok === false, 'Expected pending result for null peer');
  assert(pending.code === 'pending', `Unexpected pending code: ${pending.code}`);

  console.log('--- CAPABILITIES NEGOTIATION TEST PASSED ---');
}

if (typeof window !== 'undefined') {
  runCapabilitiesNegotiationTest().catch(console.error);
}

