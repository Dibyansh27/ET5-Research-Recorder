import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

async function projectFile(relativePath) {
  return readFile(path.join(projectRoot, relativePath), 'utf8');
}

function htmlIds(source) {
  return [...source.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]);
}

test('the default page is the single beginner recording workflow', async () => {
  const source = await projectFile('web/index.html');
  const ids = htmlIds(source);
  const duplicates = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];

  assert.deepEqual(duplicates, [], 'every HTML id must be unique');
  assert.match(source, /<link[^>]+href="\/simple\.css"/);
  assert.match(source, /<script[^>]+src="\/simple\.js"/);
  assert.doesNotMatch(
    source,
    /<script[^>]+src="\/app\.js"/,
    'the advanced dashboard client must not run on the beginner page',
  );

  for (const requiredId of [
    'participantForm',
    'participantId',
    'startWorkflowButton',
    'startAccuracyTestButton',
    'setupView',
    'targetView',
    'targetDots',
    'cancelWorkflowButton',
    'recordingView',
    'liveGazeCanvas',
    'recordingTimer',
    'stopSaveButton',
    'accuracyResultView',
    'accuracyResultTitle',
    'accuracyVerdict',
    'accuracyMedianError',
    'accuracyWorstError',
    'accuracyPrecision',
    'accuracyValidity',
    'accuracyCenterDrift',
    'accuracyPointCount',
    'accuracyVisualReport',
    'accuracyPlotCanvas',
    'accuracyReportParticipant',
    'accuracyReportDate',
    'accuracyReportDuration',
    'accuracyReportTestId',
    'accuracyReportInterpretation',
    'accuracyPointTableBody',
    'accuracyResultPath',
    'downloadAccuracyPngButton',
    'accuracyDownloadStatus',
    'rerunAccuracyButton',
    'backFromAccuracyButton',
    'savingOverlay',
    'savingTitle',
    'savingMessage',
    'saveDialog',
    'savedFilePath',
    'errorDialog',
    'workflowAnnouncement',
  ]) {
    assert.ok(ids.includes(requiredId), `missing required simple-workflow element #${requiredId}`);
  }

  assert.match(
    source,
    /<input(?=[^>]*\bid="participantId")(?=[^>]*\bmaxlength="64")(?=[^>]*\brequired\b)[^>]*>/,
    'participant ID must be required and remain within the server 64-character limit',
  );
  assert.match(
    source,
    /<button(?=[^>]*\bid="startWorkflowButton")(?=[^>]*\btype="submit")[^>]*>/,
  );
  assert.match(
    source,
    /<button(?=[^>]*\bid="stopSaveButton")(?=[^>]*\btype="button")[^>]*>/,
  );
  assert.match(
    source,
    /<button(?=[^>]*\bid="startAccuracyTestButton")(?=[^>]*\btype="button")(?=[^>]*\baria-describedby="accuracyTestDescription")[^>]*>/,
  );

  const targets = [...source.matchAll(
    /<div[^>]*class="[^"]*\btarget-dot\b[^"]*"[^>]*data-target-index="(\d+)"[^>]*data-x="([0-9.]+)"[^>]*data-y="([0-9.]+)"[^>]*>/g,
  )].map((match) => ({
    index: Number(match[1]),
    x: Number(match[2]),
    y: Number(match[3]),
  }));

  assert.equal(targets.length, 9, 'the simple workflow must present exactly nine dots');
  assert.deepEqual(
    targets.map((target) => target.index).sort((left, right) => left - right),
    [0, 1, 2, 3, 4, 5, 6, 7, 8],
    'dot indexes must cover each of the nine workflow positions once',
  );
  assert.equal(
    new Set(targets.map((target) => `${target.x},${target.y}`)).size,
    9,
    'all nine dot positions must be unique',
  );
  for (const target of targets) {
    assert.ok(
      Number.isFinite(target.x)
        && Number.isFinite(target.y)
        && target.x >= 0.1
        && target.x <= 0.9
        && target.y >= 0.1
        && target.y <= 0.9,
      `target ${target.index} must stay inside the fullscreen safe area`,
    );
  }

  assert.match(source, /aria-live="(?:polite|assertive)"/);
  assert.match(source, /Stop &amp; save/i);
  assert.match(source, /Advanced tools/i);
});

test('the advanced dashboard remains available as an explicit secondary page', async () => {
  const [source, client, styles] = await Promise.all([
    projectFile('web/advanced.html'),
    projectFile('web/app.js'),
    projectFile('web/styles.css'),
  ]);
  const ids = htmlIds(source);

  assert.match(source, /<link[^>]+href="\/styles\.css"/);
  assert.match(source, /<script[^>]+src="\/app\.js"/);
  assert.doesNotMatch(source, /<script[^>]+src="\/simple\.js"/);
  for (const requiredId of [
    'accuracyResultCanvas',
    'accuracyPointTableBody',
    'downloadAccuracyPngButton',
    'downloadAccuracyButton',
    'accuracyDownloadStatus',
  ]) {
    assert.ok(ids.includes(requiredId), `missing advanced-report element #${requiredId}`);
  }
  assert.match(source, /Download visual report \(PNG\)/);
  assert.match(source, /Download JSON/);
  assert.match(source, /CSS viewport pixels/);
  assert.match(source, /stored subset/);
  assert.match(styles, /\.accuracy-download-status\b/);

  assert.match(client, /function drawAccuracyMap\s*\(/);
  assert.match(client, /function containedAspectRect\s*\(/);
  assert.match(client, /function buildAccuracyPng\s*\(/);
  assert.match(client, /function downloadAccuracyPngReport\s*\(/);
  assert.match(client, /width\s*=\s*2400/);
  assert.match(client, /height\s*=\s*1800/);
  assert.match(client, /scoredOnly:\s*true/);
  assert.match(client, /sample_cloud_norm/);
  assert.match(client, /median_gaze_norm/);
  assert.match(client, /target_norm/);
  assert.match(client, /accuracy-test_\$\{report\.test_id\}\.json/);
  assert.match(client, /canvas\.toBlob\s*\(/);
  assert.match(client, /['"]image\/png['"]/);
  assert.match(client, /URL\.createObjectURL\s*\(/);
  assert.match(client, /ET5_accuracy_\$\{participant\}/);
  assert.match(
    client,
    /downloadAccuracyPngButton\.addEventListener\(\s*['"]click['"]\s*,\s*downloadAccuracyPngReport\s*\)/,
  );
  assert.match(client, /CSS viewport px/);
  assert.match(client, /viewport diagonal/);
  assert.match(client, /NOT TOBII CERTIFICATION/);
  assert.match(client, /No target snapping, gaze correction/);
});

test('the beginner presentation supports fullscreen recording and persistent dot states', async () => {
  const source = await projectFile('web/simple.css');

  assert.match(source, /100dvh/);
  assert.match(source, /\.target-view\b/);
  assert.match(source, /\.recording-view\b/);
  assert.match(source, /\.target-dot\.is-active\b/);
  assert.match(source, /\.target-dot\.is-complete\b/);
  assert.match(source, /\.target-dot\.is-excluded\b/);
  assert.match(source, /\.accuracy-result-view\b/);
  assert.match(source, /\.accuracy-verdict\.is-pass\b/);
  assert.match(source, /\.accuracy-verdict\.is-review\b/);
  assert.match(source, /\.accuracy-verdict\.is-incomplete\b/);
  assert.match(source, /@media\s*\(prefers-reduced-motion:\s*reduce\)/);
});

test('the simple client uses the complete, fullscreen, nine-point API workflow', async () => {
  const source = await projectFile('web/simple.js');

  for (const route of [
    '/api/status',
    '/api/stream',
    '/api/session/start',
    '/api/context',
    '/api/calibration/start',
    '/api/calibration/point',
    '/api/calibration/finish',
    '/api/calibration/cancel',
    '/api/accuracy/start',
    '/api/accuracy/point',
    '/api/accuracy/finish',
    '/api/accuracy/cancel',
    '/api/session/stop',
  ]) {
    assert.ok(source.includes(route), `simple client is missing ${route}`);
  }

  assert.match(source, /new\s+EventSource\s*\(\s*['"]\/api\/stream['"]\s*\)/);
  assert.match(source, /requestFullscreen\s*\(/);
  assert.match(
    source,
    /document\.documentElement\.requestFullscreen\s*\(/,
    'the entire document must enter fullscreen so save/error overlays remain visible',
  );
  assert.match(source, /fullscreen\s*:\s*true\b/);
  assert.match(source, /et5-simple-nine-point-v1/);
  assert.match(source, /simple-nine-point-dwell/);
  assert.match(
    source,
    /getBoundingClientRect\s*\(/,
    'API target coordinates must be measured from rendered screen positions',
  );
  assert.match(
    source,
    /pendingSessionStart/,
    'Stop & save must reconcile a session-start request that is still in flight',
  );
  assert.match(
    source,
    /last_session\?\.id\s*!==\s*sessionIdToStop/,
    'a lost stop response must be matched to the exact finalized session',
  );
  assert.match(
    source,
    /state\.workflowState\s*=\s*accuracyReport\s*\?\s*['"]accuracy-result['"]\s*:\s*['"]saved['"]/,
    'successful finalization must leave recording state before status polling resumes',
  );
  assert.match(
    source,
    /expectedSessionId\s*:\s*state\.ownedSessionId/,
    'Stop & save must give cleanup the exact session owned by this tab',
  );
  assert.match(
    source,
    /expectedSessionId\s*===\s*null\s*&&\s*state\.ownedSessionId/,
    'a Stop & save clicked during session creation must adopt the ID created by its pending request',
  );
  const cleanupStart = source.indexOf('async function cleanupActivePhases');
  const firstOwnershipGuard = source.indexOf(
    'assertSessionOwnership(status, expectedSessionId)',
    cleanupStart,
  );
  const accuracyCancel = source.indexOf("api('/api/accuracy/cancel'", cleanupStart);
  const lastOwnershipGuardBeforeCalibration = source.lastIndexOf(
    'assertSessionOwnership(status, expectedSessionId)',
    source.indexOf("api('/api/calibration/cancel'", cleanupStart),
  );
  const calibrationCancel = source.indexOf("api('/api/calibration/cancel'", cleanupStart);
  assert.ok(
    firstOwnershipGuard > cleanupStart && firstOwnershipGuard < accuracyCancel,
    'cleanup must verify ownership before cancelling an accuracy test',
  );
  assert.ok(
    lastOwnershipGuardBeforeCalibration > accuracyCancel
      && lastOwnershipGuardBeforeCalibration < calibrationCancel,
    'cleanup must refresh and verify ownership before cancelling device calibration',
  );

  for (const forbiddenCorrectionTerm of [
    'bias_norm',
    'correction_matrix',
    'correctedGaze',
    'gazeCorrection',
    'warpGaze',
    'homography',
    'affineTransform',
  ]) {
    assert.equal(
      source.toLowerCase().includes(forbiddenCorrectionTerm.toLowerCase()),
      false,
      `simple client must not use ${forbiddenCorrectionTerm} to alter gaze coordinates`,
    );
  }
});

test('the short-test result provides a truthful visual report and downloadable PNG', async () => {
  const [html, css, source] = await Promise.all([
    projectFile('web/index.html'),
    projectFile('web/simple.css'),
    projectFile('web/simple.js'),
  ]);

  assert.match(html, /Target and measured gaze comparison/);
  assert.match(html, /id="accuracyPlotLegend"/);
  assert.match(html, /Scored point details/);
  assert.match(html, /Download report as PNG/);
  assert.match(css, /\.accuracy-visual-report\b/);
  assert.match(css, /\.accuracy-plot-legend\b/);
  assert.match(css, /\.accuracy-point-table\b/);

  assert.match(source, /function drawAccuracyPlot\s*\(/);
  assert.match(source, /function createAccuracyReportCanvas\s*\(/);
  assert.match(source, /sample_cloud_norm/);
  assert.match(source, /median_gaze_norm/);
  assert.match(source, /target_norm/);
  assert.match(
    source,
    /accuracyVisualPoints\(report\)\.filter\(\(visual\)\s*=>\s*!visual\.anchor\)/,
    'the map and table should be based only on independently scored targets',
  );
  assert.match(source, /const viewportAspect\s*=\s*viewportWidth\s*\/\s*viewportHeight/);
  assert.match(source, /const availableAspect\s*=\s*available\.width\s*\/\s*available\.height/);
  assert.match(source, /canvas\.toBlob\s*\(/);
  assert.match(source, /['"]image\/png['"]/);
  assert.match(source, /URL\.createObjectURL\s*\(/);
  assert.match(source, /link\.download\s*=\s*fileName/);
  assert.match(source, /ET5_accuracy_\$\{participant\}/);
  assert.match(
    source,
    /downloadAccuracyPngButton\.addEventListener\(\s*['"]click['"]/,
  );
  assert.match(source, /CSS viewport px/);
  assert.match(source, /viewport diagonal/);
  assert.match(source, /not Tobii certification/i);
  assert.match(source, /Raw gaze (?:was|is) not moved or corrected/i);

  const correctionLikeAssignments = [
    /median_gaze_norm\s*=/,
    /sample_cloud_norm\s*=/,
    /target_norm\s*=/,
  ];
  for (const pattern of correctionLikeAssignments) {
    assert.doesNotMatch(
      source,
      pattern,
      `the report must only read ${pattern.source.replace(/\\s\*=.*$/, '')}`,
    );
  }
});

test('the separate short accuracy test calibrates first, measures without gaze-selection bias, and shows saved results', async () => {
  const source = await projectFile('web/simple.js');
  const standaloneStart = source.indexOf('async function runStandaloneAccuracyWorkflow');
  const standaloneEnd = source.indexOf('async function retryStandaloneAccuracyWorkflow', standaloneStart);
  const quickStart = source.indexOf('async function runQuickAccuracyTest');
  const quickEnd = source.indexOf('function reportFailureMessage', quickStart);

  assert.ok(standaloneStart >= 0 && standaloneEnd > standaloneStart);
  assert.ok(quickStart >= 0 && quickEnd > quickStart);

  const standalone = source.slice(standaloneStart, standaloneEnd);
  const quick = source.slice(quickStart, quickEnd);
  assert.ok(
    standalone.indexOf('runCalibration(') < standalone.indexOf('runQuickAccuracyTest('),
    'the standalone test must always complete a new calibration before measuring accuracy',
  );
  assert.doesNotMatch(
    standalone,
    /beginActualRecording\s*\(/,
    'the accuracy-only path must never enter normal task recording',
  );
  assert.match(standalone, /stopAndSave\s*\(\s*['"]accuracy_test_complete['"]/);
  assert.match(source, /session_label:\s*accuracyOnly\s*\?\s*['"]accuracy-check['"]/);
  assert.match(source, /et5-quick-accuracy-v1/);
  assert.match(source, /five-point-plus-center-drift/);
  assert.match(
    source,
    /summary\.protocol_point_counts/,
    'the result must report every captured measurement, including centre repeats',
  );
  assert.match(
    source,
    /viewport px.*% viewport diagonal/,
    'result units must identify viewport pixels and viewport-diagonal percentage',
  );
  assert.match(
    source,
    /Centre repeat drift is informational and is not (?:a pass criterion|part of the pass\/review verdict)/,
    'centre-repeat drift must not be presented as a pass criterion',
  );
  assert.match(source, /QUICK_ACCURACY_CAPTURE_MS\s*=\s*1_500/);
  assert.match(source, /quick-anchor-start/);
  assert.match(source, /quick-anchor-end/);
  assert.match(quick, /role:\s*presentation\.role/);
  assert.match(quick, /settle_ms:\s*QUICK_ACCURACY_SETTLE_MS/);
  assert.match(quick, /capture_ms:\s*QUICK_ACCURACY_CAPTURE_MS/);
  assert.match(quick, /getBoundingClientRect|measureRenderedDots/);
  assert.doesNotMatch(
    quick,
    /waitForValidationDwell\s*\(/,
    'fixed accuracy capture must not begin only after measured gaze is already near the target',
  );
  assert.match(source, /accuracy_across_points/);
  assert.match(source, /precision_across_points/);
  assert.match(source, /overall_analyzed_binocular_ratio/);
  assert.match(source, /center_drift/);
  assert.match(source, /accuracy-test_\$\{report\.test_id\}\.json/);
  assert.match(source, /expected_session_id:\s*sessionIdToStop/);
});

test('standalone accuracy recovery accepts only a report stored in the exact active session', async () => {
  const source = await projectFile('web/simple.js');
  assert.match(
    source,
    /latest\.report\.raw_session\?\.id\s*===\s*status\.session\.id/,
  );
  assert.match(
    source,
    /activeSessionArtifacts\.some\(\(artifact\)\s*=>\s*artifact\?\.name\s*===\s*reportFile\)/,
  );
  assert.match(source, /&&\s*reportIsInActiveSession/);
});
