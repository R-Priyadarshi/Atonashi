/**
 * All server tests, one after another
 */

const { runSignalingTestSuite } = require('./signaling.test');
const { runSignalingStressTestSuite } = require('./signaling.stress.test');
const { runSignalingFuzzTestSuite } = require('./signaling.fuzz.test');
const { runRelayTestSuite } = require('./relay.test');
const { runServeTestSuite } = require('./serve.test');
const { runStaticTestSuite } = require('./static.test');
const { runVerifyLiveTestSuite } = require('./verify-live.test');

async function main() {
  console.log('--- STARTING SIGNALING TESTS ---');
  await runSignalingTestSuite();
  console.log('--- SIGNALING TESTS PASSED ---');

  console.log('--- STARTING SIGNALING STRESS TESTS ---');
  await runSignalingStressTestSuite();
  console.log('--- SIGNALING STRESS TESTS PASSED ---');

  console.log('--- STARTING SIGNALING FUZZ TESTS ---');
  await runSignalingFuzzTestSuite();
  console.log('--- SIGNALING FUZZ TESTS PASSED ---');

  console.log('--- STARTING RELAY TESTS ---');
  await runRelayTestSuite();
  console.log('--- RELAY TESTS PASSED ---');

  console.log('--- STARTING STATIC FILE TESTS ---');
  runStaticTestSuite();
  console.log('--- STATIC FILE TESTS PASSED ---');

  console.log('--- STARTING LIVE CHECK TESTS ---');
  await runVerifyLiveTestSuite();
  console.log('--- LIVE CHECK TESTS PASSED ---');

  console.log('--- STARTING APP SERVER TESTS ---');
  await runServeTestSuite();
  console.log('--- APP SERVER TESTS PASSED ---');
}

// Only a run that came to its end has passed: one that waits for something that never comes ends
// without a word.
process.exitCode = 1;
main().then(
  () => { process.exitCode = 0; },
  // Tests are allowed to print errors; the signaling server itself stays silent.
  (err) => { console.error(err); },
);
