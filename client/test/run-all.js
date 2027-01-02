/**
 * All unit tests, one after another
 *
 * The first one that fails ends the run.
 */

import { runConcurrencyTest } from './concurrency.test.js';
import { runAbortTest } from './abort.test.js';
import { runChannelDeathTest } from './channel-death.test.js';
import { runMemoryTest } from './memory.test.js';
import { runReceiverBackpressureOverflowTest } from './receiver-backpressure-overflow.test.js';
import { runFairnessTest } from './fairness.equal-weights.test.js';
import { runWeightedPriorityFairnessTest } from './fairness.weighted-priority.test.js';
import { runPassphraseEncryptionTest } from './encryption.passphrase.test.js';
import { runCryptoNonceDomainTest } from './crypto.nonce-domains.test.js';
import { runMetadataTest } from './metadata.test.js';
import { runInvitePackageParsingTest } from './invite-package.test.js';
import { runInviteQrPayloadTest } from './invite-qr.test.js';
import { runSchedulerLivenessTest } from './scheduler.liveness.test.js';
import { runTransportBackpressureTest } from './transport.backpressure.test.js';
import { runFlowControlTest } from './flow-control.test.js';
import { runFlowTest } from './flow.test.js';
import { runDownloadSinkTest } from './download-sink.test.js';
import { runHandshakeDomainTest } from './handshake-domain.test.js';
import { runCapabilitiesNegotiationTest } from './capabilities.negotiation.test.js';
import { runLinkBindingTest } from './link-binding.test.js';
import { runResumeTest } from './resume.test.js';
import { runWakeLockTest } from './wake-lock.test.js';
import { runTallyTest } from './tally.test.js';
import { runRouteTest } from './route.test.js';
import { runNearbyTest } from './nearby.test.js';
import { runOfferTest } from './offer.test.js';
import { runLivenessTest } from './liveness.test.js';
import { runTransportStartOverTest } from './transport.start-over.test.js';
import { runCpaceTest } from './cpace.test.js';
import { runJoinCodeTest } from './join-code.test.js';
import { runMediaDetailsTest } from './media-details.test.js';
import { runAlertsTest } from './alerts.test.js';
import { runOfflineCodeTest } from './offline-code.test.js';
import { runMlkemTest } from './mlkem.test.js';
import { runPqLinkTest } from './pq-link.test.js';
import { runRelayTest } from './relay.test.js';
import { runFingerprintTest } from './fingerprint.test.js';
import { runPdfDetailsTest } from './pdf-details.test.js';
import { runOfficeDetailsTest } from './office-details.test.js';
import { runFileCheckTest } from './file-check.test.js';
import { runSpokenCodeTest } from './spoken-code.test.js';
import { runColoursTest } from './colors.test.js';
import { runPausePaceTest } from './pause-pace.test.js';
import { runI18nTest } from './i18n.test.js';
import { runZipTest } from './zip.test.js';
import { runSealedTest } from './sealed.test.js';
import { runSealedNoteTest } from './sealed-note.test.js';
import { runSplitWordsTest } from './split-words.test.js';
import { runBoardTest } from './board.test.js';
import { runLiveRelayTest } from './live-relay.test.js';
import { runEvenSoundTest } from './even-sound.test.js';
import { runMicrophoneTest } from './microphone.test.js';
import { runHowlTest } from './howl.test.js';
import { runScanTest } from './scan.test.js';
import { runLightTest } from './light.test.js';
import { runCircleTest } from './circle.test.js';
import { runDisguiseTest } from './disguise.test.js';
import { runHelperTest } from './helper.test.js';
import { runButtonAnswerTest } from './button-answer.test.js';
import { runHoldButtonTest } from './hold-button.test.js';
import { runPrintOnlyTest } from './print-only.test.js';
import { runRoomWatchTest } from './room-watch.test.js';
import { runSmallWindowTest } from './small-window.test.js';
import { runSubtitlesTest } from './subtitles.test.js';
import { runMarksTest } from './marks.test.js';
import { runThreadTest } from './thread.test.js';

async function main() {
  await runConcurrencyTest();
  await runAbortTest();
  await runChannelDeathTest();
  await runMemoryTest();
  await runReceiverBackpressureOverflowTest();

  await runFairnessTest();
  await runWeightedPriorityFairnessTest();

  await runPassphraseEncryptionTest();
  await runCryptoNonceDomainTest();
  await runCapabilitiesNegotiationTest();
  await runInvitePackageParsingTest();
  await runInviteQrPayloadTest();
  await runMetadataTest();
  await runHandshakeDomainTest();
  await runSchedulerLivenessTest();
  await runTransportBackpressureTest();
  await runFlowControlTest();
  await runFlowTest();
  await runDownloadSinkTest();
  await runLinkBindingTest();
  await runResumeTest();
  await runWakeLockTest();
  await runTallyTest();
  await runRouteTest();
  await runNearbyTest();
  await runOfferTest();
  await runLivenessTest();
  await runTransportStartOverTest();
  await runCpaceTest();
  await runJoinCodeTest();
  await runMediaDetailsTest();
  await runAlertsTest();
  await runOfflineCodeTest();
  await runMlkemTest();
  await runPqLinkTest();
  await runRelayTest();
  await runFingerprintTest();
  await runPdfDetailsTest();
  await runOfficeDetailsTest();
  await runFileCheckTest();
  await runSpokenCodeTest();
  await runColoursTest();
  await runPausePaceTest();
  await runI18nTest();
  await runZipTest();
  await runSealedTest();
  await runSealedNoteTest();
  await runSplitWordsTest();
  await runBoardTest();
  await runLiveRelayTest();
  await runEvenSoundTest();
  await runMicrophoneTest();
  await runHowlTest();
  await runScanTest();
  await runLightTest();
  await runCircleTest();
  await runDisguiseTest();
  await runHelperTest();
  await runButtonAnswerTest();
  await runHoldButtonTest();
  await runPrintOnlyTest();
  await runRoomWatchTest();
  await runSmallWindowTest();
  await runSubtitlesTest();
  await runMarksTest();
  await runThreadTest();
}

// Only a run that came to its end has passed: one that waits for something that never comes ends
// without a word.
process.exitCode = 1;
main().then(() => { process.exitCode = 0; }, (err) => { console.error(err); });
