import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { RecorderService, startServer } from '../server.mjs';
import {
  CLIENT_COMMAND,
  GAZE_SAMPLE_SIZE,
  SERVER_MESSAGE,
  encodeDaemonMessage,
} from '../protocol.mjs';

class FakeDaemonWebSocket extends EventTarget {
  static instance;

  constructor() {
    super();
    this.readyState = 0;
    FakeDaemonWebSocket.instance = this;
    queueMicrotask(() => {
      this.readyState = 1;
      this.dispatchEvent(new Event('open'));
    });
  }

  send(input) {
    const message = new Uint8Array(input);
    const command = message[0];
    if (command === CLIENT_COMMAND.GET_DISPLAY_AREA) {
      const payload = new Uint8Array(72);
      const view = new DataView(payload.buffer);
      [-300, 200, 0, 300, 200, 0, -300, -140, 0]
        .forEach((value, index) => view.setFloat64(index * 8, value, true));
      this.push(SERVER_MESSAGE.DISPLAY_AREA, payload);
    } else if (command === CLIENT_COMMAND.FINISH_CALIBRATION) {
      // The response payload begins with the echoed command byte. Everything
      // after it is the opaque profile blob returned to RecorderService.
      this.push(
        SERVER_MESSAGE.RESPONSE,
        new Uint8Array([command, 0x45, 0x54, 0x35, 0x2d, 0x54, 0x45, 0x53, 0x54]),
      );
    } else if (command !== CLIENT_COMMAND.SUBSCRIBE) {
      this.push(SERVER_MESSAGE.RESPONSE, new Uint8Array([command]));
    }
  }

  push(type, payload) {
    const message = encodeDaemonMessage(type, payload);
    this.dispatchEvent(new MessageEvent('message', { data: message.buffer }));
  }

  close(code = 1000, reason = '') {
    if (this.readyState >= 2) return;
    this.readyState = 3;
    this.dispatchEvent(new CloseEvent('close', { code, reason }));
  }
}

async function waitFor(check, timeoutMs = 2_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('Condition was not met before timeout');
}

async function postJson(base, route, body = {}) {
  const response = await fetch(`${base}${route}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return {
    status: response.status,
    body: await response.json(),
  };
}

function syntheticGaze({ frameCounter, timestampUs, x, y }) {
  const gaze = new Uint8Array(GAZE_SAMPLE_SIZE);
  const view = new DataView(gaze.buffer);
  view.setUint32(0, (1 << 0) | (1 << 1) | (1 << 2) | (1 << 3) | (1 << 6), true);
  view.setUint32(4, frameCounter, true);
  view.setUint32(8, 0, true);
  view.setUint32(12, 0, true);
  view.setBigInt64(16, BigInt(timestampUs), true);
  view.setFloat64(40, x, true);
  view.setFloat64(48, y, true);
  return gaze;
}

function standardAccuracyTargets() {
  const coordinates = [0.15, 0.38, 0.62, 0.85];
  const targets = [{
    target_id: 'accuracy-center-before',
    x: 0.5,
    y: 0.5,
    role: 'center_anchor',
    block: 0,
  }];
  for (const block of [1, 2]) {
    for (let row = 0; row < coordinates.length; row += 1) {
      for (let column = 0; column < coordinates.length; column += 1) {
        targets.push({
          target_id: `accuracy-b${block}-r${row + 1}c${column + 1}`,
          x: coordinates[column],
          y: coordinates[row],
          role: 'scored',
          block,
        });
      }
    }
  }
  targets.push({
    target_id: 'accuracy-center-after',
    x: 0.5,
    y: 0.5,
    role: 'center_anchor',
    block: 3,
  });
  return targets;
}

function quickAccuracyTargets() {
  const center = { x: 0.5, y: 0.535 };
  return [
    {
      target_id: 'quick-anchor-start',
      ...center,
      role: 'center_anchor',
      block: 0,
    },
    {
      target_id: 'quick-scored-01',
      x: 0.17,
      y: 0.27,
      role: 'scored',
      block: 1,
    },
    {
      target_id: 'quick-scored-02',
      x: 0.83,
      y: 0.27,
      role: 'scored',
      block: 1,
    },
    {
      target_id: 'quick-scored-03',
      ...center,
      role: 'scored',
      block: 1,
    },
    {
      target_id: 'quick-scored-04',
      x: 0.83,
      y: 0.80,
      role: 'scored',
      block: 1,
    },
    {
      target_id: 'quick-scored-05',
      x: 0.17,
      y: 0.80,
      role: 'scored',
      block: 1,
    },
    {
      target_id: 'quick-anchor-end',
      ...center,
      role: 'center_anchor',
      block: 0,
    },
  ];
}

test('serves health/status and records a full-rate synthetic sample through the service', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'et5-server-test-'));
  const webRoot = path.join(root, 'web');
  const recordingsRoot = path.join(root, 'recordings');
  await mkdir(webRoot);
  await writeFile(path.join(webRoot, 'index.html'), '<!doctype html><title>test</title>');
  t.after(() => rm(root, { recursive: true, force: true }));

  const service = await startServer({
    port: 0,
    webRoot,
    recordingsRoot,
    WebSocketImpl: FakeDaemonWebSocket,
  });
  t.after(() => service.shutdown('test_cleanup'));
  await waitFor(() => service.daemon?.connected === true);
  const port = service.httpServer.address().port;
  const base = `http://127.0.0.1:${port}`;

  const health = await fetch(`${base}/api/health`).then((response) => response.json());
  assert.equal(health.ok, true);
  assert.equal(health.daemon_connected, true);

  const started = await fetch(`${base}/api/session/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participant_id: 'P-TEST', session_label: 'integration' }),
  }).then((response) => response.json());
  assert.equal(started.ok, true);

  const gaze = new Uint8Array(GAZE_SAMPLE_SIZE);
  const view = new DataView(gaze.buffer);
  view.setUint32(0, (1 << 0) | (1 << 1) | (1 << 2) | (1 << 3) | (1 << 6), true);
  view.setUint32(4, 7, true);
  view.setUint32(8, 0, true);
  view.setUint32(12, 0, true);
  view.setBigInt64(16, 700_000n, true);
  view.setFloat64(40, 0.5, true);
  view.setFloat64(48, 0.5, true);
  FakeDaemonWebSocket.instance.push(SERVER_MESSAGE.GAZE, gaze);
  await waitFor(() => service.recorder?.quality.samples_recorded === 1);

  const calibrationStarted = await fetch(`${base}/api/calibration/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ participant_id: 'P-TEST', profile_name: 'cancel-test' }),
  }).then((response) => response.json());
  assert.equal(calibrationStarted.ok, true);

  const calibrationCancelled = await fetch(`${base}/api/calibration/cancel`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason: 'integration_test' }),
  }).then((response) => response.json());
  assert.equal(calibrationCancelled.ok, true);
  assert.equal(calibrationCancelled.calibration.state, 'cancelled');
  assert.equal(calibrationCancelled.calibration.requires_daemon_restart, false);

  const stopped = await fetch(`${base}/api/session/stop`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reason: 'integration_test' }),
  }).then((response) => response.json());
  assert.equal(stopped.ok, true);
  assert.equal(stopped.session.sample_count, 1);

  const status = await fetch(`${base}/api/status`).then((response) => response.json());
  assert.equal(status.ok, true);
  assert.equal(status.status.session, null);
  assert.equal(status.status.last_session.sample_count, 1);
});

test('expected session IDs prevent cross-tab mutations and finalization', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'et5-session-owner-test-'));
  const webRoot = path.join(root, 'web');
  const recordingsRoot = path.join(root, 'recordings');
  await mkdir(webRoot);
  await writeFile(path.join(webRoot, 'index.html'), '<!doctype html><title>owner test</title>');
  t.after(() => rm(root, { recursive: true, force: true }));

  const service = await startServer({
    port: 0,
    webRoot,
    recordingsRoot,
    WebSocketImpl: FakeDaemonWebSocket,
  });
  t.after(() => service.shutdown('test_cleanup'));
  await waitFor(() => service.daemon?.connected === true);
  const port = service.httpServer.address().port;
  const base = `http://127.0.0.1:${port}`;

  const started = await postJson(base, '/api/session/start', {
    participant_id: 'P-OWNER',
    session_label: 'accuracy-check',
  });
  assert.equal(started.status, 201);
  const sessionId = started.body.session.id;

  const foreignContext = await postJson(base, '/api/context', {
    phase: 'accuracy_test',
    expected_session_id: 'foreign-session',
  });
  assert.equal(foreignContext.status, 409);
  assert.equal(foreignContext.body.error.code, 'SESSION_OWNERSHIP_MISMATCH');

  const calibrationStarted = await postJson(base, '/api/calibration/start', {
    participant_id: 'P-OWNER',
    profile_name: 'owner-check',
    expected_session_id: sessionId,
  });
  assert.equal(calibrationStarted.status, 200);

  const foreignCancel = await postJson(base, '/api/calibration/cancel', {
    reason: 'foreign_tab',
    expected_session_id: 'foreign-session',
  });
  assert.equal(foreignCancel.status, 409);
  assert.equal(foreignCancel.body.error.code, 'SESSION_OWNERSHIP_MISMATCH');
  assert.equal(service.calibration.state, 'collecting');

  const ownedCancel = await postJson(base, '/api/calibration/cancel', {
    reason: 'owned_tab',
    expected_session_id: sessionId,
  });
  assert.equal(ownedCancel.status, 200);

  const foreignStop = await postJson(base, '/api/session/stop', {
    reason: 'foreign_tab',
    expected_session_id: 'foreign-session',
  });
  assert.equal(foreignStop.status, 409);
  assert.equal(foreignStop.body.error.code, 'SESSION_OWNERSHIP_MISMATCH');
  assert.equal(service.recorder?.id, sessionId);

  const ownedStop = await postJson(base, '/api/session/stop', {
    reason: 'owned_tab',
    expected_session_id: sessionId,
  });
  assert.equal(ownedStop.status, 200);
  assert.equal(ownedStop.body.session.id, sessionId);
  assert.equal(service.recorder, null);
});

test('accuracy start cannot outlive the recording session that requested it', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'et5-accuracy-start-owner-test-'));
  const webRoot = path.join(root, 'web');
  const recordingsRoot = path.join(root, 'recordings');
  await mkdir(webRoot);
  await writeFile(path.join(webRoot, 'index.html'), '<!doctype html><title>accuracy owner race test</title>');
  t.after(() => rm(root, { recursive: true, force: true }));

  const service = await startServer({
    port: 0,
    webRoot,
    recordingsRoot,
    WebSocketImpl: FakeDaemonWebSocket,
  });
  t.after(() => service.shutdown('test_cleanup'));
  await waitFor(() => service.daemon?.connected === true);
  const port = service.httpServer.address().port;
  const base = `http://127.0.0.1:${port}`;

  const started = await postJson(base, '/api/session/start', {
    participant_id: 'P-START-RACE',
    session_label: 'accuracy-check',
  });
  assert.equal(started.status, 201);
  const sessionId = started.body.session.id;
  service.calibration = {
    state: 'complete',
    profile_id: 'race-profile',
    profile_name: 'race profile',
    participant_id: 'P-START-RACE',
    point_count: 9,
    last_error: null,
    requires_daemon_restart: false,
  };

  let releaseProfile;
  let profileLoadEntered;
  const profileGate = new Promise((resolve) => { releaseProfile = resolve; });
  const profileEntered = new Promise((resolve) => { profileLoadEntered = resolve; });
  service._loadProfile = async () => {
    profileLoadEntered();
    await profileGate;
    return {
      metadata: {
        id: 'race-profile',
        name: 'race profile',
        sha256: 'test-sha256',
        created_at_utc: new Date().toISOString(),
      },
    };
  };
  t.after(() => releaseProfile());

  const accuracyStart = postJson(base, '/api/accuracy/start', {
    expected_session_id: sessionId,
    protocol: 'et5-race-test-v1',
    mode: 'custom',
    fullscreen: true,
    viewport: {
      width_px: 1280,
      height_px: 720,
      screen_width_px: 1280,
      screen_height_px: 720,
      fullscreen: true,
    },
    targets: [
      { target_id: 'race-a', x: 0.2, y: 0.2, role: 'scored', block: 1 },
      { target_id: 'race-b', x: 0.5, y: 0.5, role: 'scored', block: 1 },
      { target_id: 'race-c', x: 0.8, y: 0.8, role: 'scored', block: 1 },
    ],
  });
  await profileEntered;

  const stopped = await postJson(base, '/api/session/stop', {
    reason: 'cancelled_while_accuracy_started',
    expected_session_id: sessionId,
  });
  assert.equal(stopped.status, 200);
  assert.equal(stopped.body.session.id, sessionId);
  releaseProfile();

  const rejected = await accuracyStart;
  assert.equal(rejected.status, 409);
  assert.equal(rejected.body.error.code, 'ACCURACY_START_SESSION_CHANGED');
  assert.equal(service.recorder, null);
  assert.notEqual(service.accuracy.state, 'running');
});

async function cancelledCalibrationStartScenario({ failLateClose = false } = {}) {
  const service = new RecorderService({ port: 0 });
  const sessionId = failLateClose ? 'calibration-race-failure' : 'calibration-race-success';
  service.recorder = {
    id: sessionId,
    state: 'recording',
    recordEvent() {},
    snapshot() {
      return { id: this.id, state: this.state };
    },
  };

  let releaseStart;
  let markStartEntered;
  let cancelCalls = 0;
  const startGate = new Promise((resolve) => { releaseStart = resolve; });
  const startEntered = new Promise((resolve) => { markStartEntered = resolve; });
  service.daemon = {
    connected: true,
    async startCalibration() {
      markStartEntered();
      await startGate;
    },
    async cancelCalibration() {
      cancelCalls += 1;
      if (failLateClose && cancelCalls === 2) {
        throw new Error('synthetic late close failure');
      }
    },
  };

  const startOutcome = service.calibrationStart({
    expected_session_id: sessionId,
    participant_id: 'P-CALIBRATION-RACE',
    profile_name: 'calibration race',
  }).then(
    (value) => ({ value }),
    (error) => ({ error }),
  );
  await startEntered;

  const cancelled = await service.calibrationCancel({
    expected_session_id: sessionId,
    reason: 'operator_cancelled_during_start',
  });
  assert.equal(cancelled.state, 'cancelled');
  assert.equal(cancelCalls, 1);

  await assert.rejects(
    () => service.calibrationStart({
      expected_session_id: sessionId,
      participant_id: 'P-CALIBRATION-RACE',
      profile_name: 'must wait for prior start',
    }),
    (error) => error?.code === 'CALIBRATION_START_PENDING',
  );

  releaseStart();
  const outcome = await startOutcome;
  return { service, outcome, cancelCalls };
}

test('late calibration start response cannot overwrite a successful cancellation', async () => {
  const { service, outcome, cancelCalls } = await cancelledCalibrationStartScenario();

  assert.equal(outcome.error?.code, 'CALIBRATION_CANCELLED_DURING_START');
  assert.equal(cancelCalls, 2, 'the late start response must trigger a confirming realm close');
  assert.equal(service.calibration.state, 'cancelled');
  assert.equal(service.calibration.requires_daemon_restart, false);
  assert.equal(service.calibrationStartAttempt, null);
});

test('failed realm close after a cancelled calibration start requires daemon restart', async () => {
  const { service, outcome, cancelCalls } = await cancelledCalibrationStartScenario({
    failLateClose: true,
  });

  assert.equal(outcome.error?.code, 'DAEMON_RESTART_REQUIRED');
  assert.equal(cancelCalls, 2);
  assert.equal(service.calibration.state, 'cancelled_requires_daemon_restart');
  assert.equal(service.calibration.requires_daemon_restart, true);
  assert.match(service.calibration.last_error, /synthetic late close failure/);
  assert.equal(service.calibrationStartAttempt, null);
});

test('runs the accuracy API at full sample rate, persists its report, and cancels on viewport change', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'et5-accuracy-server-test-'));
  const webRoot = path.join(root, 'web');
  const recordingsRoot = path.join(root, 'recordings');
  await mkdir(webRoot);
  await writeFile(path.join(webRoot, 'index.html'), '<!doctype html><title>accuracy test</title>');
  t.after(() => rm(root, { recursive: true, force: true }));

  const service = await startServer({
    port: 0,
    webRoot,
    recordingsRoot,
    WebSocketImpl: FakeDaemonWebSocket,
  });
  t.after(() => service.shutdown('test_cleanup'));
  await waitFor(() => service.daemon?.connected === true);
  const port = service.httpServer.address().port;
  const base = `http://127.0.0.1:${port}`;

  const sessionResponse = await postJson(base, '/api/session/start', {
    participant_id: 'P-ACCURACY',
    session_label: 'accuracy-integration',
  });
  assert.equal(sessionResponse.status, 201);
  assert.equal(sessionResponse.body.ok, true);
  const sessionDirectory = sessionResponse.body.session.directory;

  const viewport = {
    width_px: 1280,
    height_px: 720,
    device_pixel_ratio: 1,
    screen_width_px: 1280,
    screen_height_px: 720,
    fullscreen: true,
  };
  const targets = [
    { target_id: 'accuracy-a', x: 0.2, y: 0.2, role: 'scored', block: 1 },
    { target_id: 'accuracy-b', x: 0.8, y: 0.2, role: 'scored', block: 1 },
    { target_id: 'accuracy-c', x: 0.5, y: 0.8, role: 'scored', block: 1 },
  ];
  const accuracyRequest = {
    fullscreen: true,
    viewport,
    targets,
    settle_ms: 250,
    capture_ms: 750,
    protocol: 'integration-static-v1',
    mode: 'integration-three-point',
    sequence_seed: 'server-test-seed',
  };

  const missingCalibration = await postJson(base, '/api/accuracy/start', accuracyRequest);
  assert.equal(missingCalibration.status, 409);
  assert.equal(missingCalibration.body.error.code, 'CALIBRATION_REQUIRED');

  const calibrationStarted = await postJson(base, '/api/calibration/start', {
    participant_id: 'P-ACCURACY',
    profile_name: 'accuracy-integration-profile',
  });
  assert.equal(calibrationStarted.status, 200);
  assert.equal(calibrationStarted.body.calibration.state, 'collecting');

  const calibrationPoint = await postJson(base, '/api/calibration/point', {
    target_id: 'calibration-center',
    x: 0.5,
    y: 0.5,
  });
  assert.equal(calibrationPoint.status, 200);
  assert.equal(calibrationPoint.body.calibration.point_count, 1);

  const calibrationFinished = await postJson(base, '/api/calibration/finish', {
    participant_id: 'P-ACCURACY',
    profile_name: 'accuracy-integration-profile',
  });
  assert.equal(calibrationFinished.status, 201);
  assert.equal(calibrationFinished.body.status.calibration.state, 'complete');
  assert.match(calibrationFinished.body.profile.id, /^[a-zA-Z0-9._-]+$/);

  const calibrationApplied = await postJson(base, '/api/calibration/apply', {
    profile_id: calibrationFinished.body.profile.id,
  });
  assert.equal(calibrationApplied.status, 200);
  assert.equal(calibrationApplied.body.status.calibration.state, 'applied');

  const notFullscreen = await postJson(base, '/api/accuracy/start', {
    ...accuracyRequest,
    fullscreen: false,
    viewport: { ...viewport, fullscreen: false },
  });
  assert.equal(notFullscreen.status, 409);
  assert.equal(notFullscreen.body.error.code, 'FULLSCREEN_REQUIRED');

  const quickRequest = {
    fullscreen: true,
    viewport,
    targets: quickAccuracyTargets(),
    settle_ms: 250,
    capture_ms: 750,
    protocol: 'et5-quick-accuracy-v1',
    mode: 'five-point-plus-center-drift',
    sequence_seed: 'quick-server-test-seed',
  };
  const invalidQuickPair = await postJson(base, '/api/accuracy/start', {
    ...quickRequest,
    mode: 'custom',
  });
  assert.equal(invalidQuickPair.status, 400);
  assert.equal(invalidQuickPair.body.error.code, 'INVALID_QUICK_PROTOCOL_PAIR');

  const invalidQuickTargets = quickAccuracyTargets();
  invalidQuickTargets[5] = {
    ...invalidQuickTargets[5],
    x: 0.83,
  };
  const invalidQuickLayout = await postJson(base, '/api/accuracy/start', {
    ...quickRequest,
    targets: invalidQuickTargets,
  });
  assert.equal(invalidQuickLayout.status, 400);
  assert.equal(invalidQuickLayout.body.error.code, 'INVALID_QUICK_ACCURACY_PROTOCOL');

  const quickStarted = await postJson(base, '/api/accuracy/start', quickRequest);
  assert.equal(quickStarted.status, 201);
  assert.equal(quickStarted.body.accuracy.expected_points, 7);
  assert.equal(quickStarted.body.accuracy.next_target.target_id, 'quick-anchor-start');

  let frameCounter = 100;
  let timestampUs = 3_000_000;
  for (const [index, target] of quickRequest.targets.entries()) {
    let sampleIndex = 0;
    const repeatShift = index === quickRequest.targets.length - 1 ? 0.01 : 0;
    const sampleTimer = setInterval(() => {
      const jitter = sampleIndex % 2 === 0 ? 0.001 : -0.001;
      FakeDaemonWebSocket.instance.push(SERVER_MESSAGE.GAZE, syntheticGaze({
        frameCounter,
        timestampUs,
        x: target.x + repeatShift + jitter,
        y: target.y - jitter,
      }));
      frameCounter += 4;
      timestampUs += 30_000;
      sampleIndex += 1;
    }, 8);
    try {
      const captured = await postJson(base, '/api/accuracy/point', {
        target_id: target.target_id,
        viewport,
        client_painted_at_utc: new Date().toISOString(),
        client_painted_monotonic_ms: performance.now(),
      });
      assert.equal(captured.status, 200);
      assert.equal(captured.body.point.role, target.role);
      assert.ok(captured.body.point.counts.analyzed_binocular_samples >= 20);
    } finally {
      clearInterval(sampleTimer);
    }
  }

  const quickFinished = await postJson(base, '/api/accuracy/finish');
  assert.equal(quickFinished.status, 201);
  assert.equal(quickFinished.body.report.protocol, 'et5-quick-accuracy-v1');
  assert.equal(quickFinished.body.report.points.length, 7);
  assert.deepEqual(quickFinished.body.report.summary.protocol_point_counts, {
    total: 7,
    scored: 5,
    center_anchors: 2,
  });
  assert.equal(quickFinished.body.report.summary.completed_point_count, 5);
  assert.equal(quickFinished.body.report.summary.center_drift.available, true);
  assert.equal(
    quickFinished.body.report.summary.center_drift.first_target_id,
    'quick-anchor-start',
  );
  assert.equal(
    quickFinished.body.report.summary.center_drift.last_target_id,
    'quick-anchor-end',
  );
  assert.ok(
    quickFinished.body.report.summary.center_drift.radial.viewport_px > 0,
  );
  assert.equal(quickFinished.body.report.raw_session.id, sessionResponse.body.session.id);

  const accuracyStarted = await postJson(base, '/api/accuracy/start', accuracyRequest);
  assert.equal(accuracyStarted.status, 201);
  assert.equal(accuracyStarted.body.accuracy.state, 'running');
  assert.equal(accuracyStarted.body.accuracy.expected_points, targets.length);
  assert.equal(accuracyStarted.body.accuracy.next_target.target_id, targets[0].target_id);

  const pointResults = [];
  for (const target of targets) {
    let sampleIndex = 0;
    const sampleTimer = setInterval(() => {
      // Small deterministic jitter gives the precision calculation real,
      // non-zero sample-to-sample values while remaining close to the target.
      const jitter = sampleIndex % 2 === 0 ? 0.001 : -0.001;
      FakeDaemonWebSocket.instance.push(SERVER_MESSAGE.GAZE, syntheticGaze({
        frameCounter,
        timestampUs,
        x: target.x + jitter,
        y: target.y - jitter,
      }));
      frameCounter += 4;
      timestampUs += 30_000;
      sampleIndex += 1;
    }, 8);
    try {
      const captured = await postJson(base, '/api/accuracy/point', {
        target_id: target.target_id,
        viewport,
        client_painted_at_utc: new Date().toISOString(),
        client_painted_monotonic_ms: performance.now(),
      });
      assert.equal(captured.status, 200);
      assert.equal(captured.body.point.target_id, target.target_id);
      assert.ok(captured.body.point.counts.total_samples >= 20);
      assert.equal(
        captured.body.point.counts.valid_gaze_samples,
        captured.body.point.counts.total_samples,
      );
      assert.ok(
        captured.body.point.accuracy.robust_median_gaze_to_target.viewport_diagonal_fraction
          < 0.01,
      );
      pointResults.push(captured.body.point);
    } finally {
      clearInterval(sampleTimer);
    }
  }

  assert.equal(pointResults.length, targets.length);
  assert.ok(
    service.recorder.snapshot().sample_count
      > pointResults.reduce((sum, point) => sum + point.counts.total_samples, 0),
    'settle-period samples should be recorded but excluded from accuracy scoring',
  );

  const accuracyFinished = await postJson(base, '/api/accuracy/finish');
  assert.equal(accuracyFinished.status, 201);
  assert.equal(accuracyFinished.body.accuracy.state, 'complete');
  assert.equal(accuracyFinished.body.report.points.length, targets.length);
  assert.equal(accuracyFinished.body.report.summary.run_complete, true);
  assert.equal(accuracyFinished.body.report.summary.diagnostic_outcome.passed, true);
  assert.equal(
    accuracyFinished.body.report.interpretation.automatic_gaze_correction_applied,
    false,
  );
  assert.match(accuracyFinished.body.artifact.name, /^accuracy-test_[a-f0-9-]+\.json$/);

  const artifactPath = path.join(sessionDirectory, accuracyFinished.body.artifact.name);
  const persistedReport = JSON.parse(await readFile(artifactPath, 'utf8'));
  assert.equal(persistedReport.test_id, accuracyFinished.body.report.test_id);
  assert.equal(persistedReport.summary.completed_point_count, targets.length);

  const latest = await fetch(`${base}/api/accuracy/latest`).then((response) => response.json());
  assert.equal(latest.ok, true);
  assert.equal(latest.report.test_id, persistedReport.test_id);

  const secondAccuracy = await postJson(base, '/api/accuracy/start', accuracyRequest);
  assert.equal(secondAccuracy.status, 201);
  const viewportChanged = await postJson(base, '/api/accuracy/point', {
    target_id: targets[0].target_id,
    viewport: { ...viewport, width_px: viewport.width_px - 1 },
  });
  assert.equal(viewportChanged.status, 409);
  assert.equal(viewportChanged.body.error.code, 'VIEWPORT_CHANGED');

  const cancelledStatus = await fetch(`${base}/api/status`).then((response) => response.json());
  assert.equal(cancelledStatus.status.accuracy.state, 'cancelled');
  assert.equal(cancelledStatus.status.accuracy.last_error, 'viewport_changed');
  assert.equal(cancelledStatus.status.context.phase, 'recording');

  const raceAccuracy = await postJson(base, '/api/accuracy/start', accuracyRequest);
  assert.equal(raceAccuracy.status, 201);
  service.accuracyPointResults = pointResults.map((point) => structuredClone(point));
  service.accuracy.completed_points = targets.length;

  const writeArtifact = service.recorder.writeJsonArtifact.bind(service.recorder);
  let reportPersisted;
  const reportPersistedPromise = new Promise((resolve) => { reportPersisted = resolve; });
  let releaseWrite;
  const releaseWritePromise = new Promise((resolve) => { releaseWrite = resolve; });
  service.recorder.writeJsonArtifact = async (...arguments_) => {
    const artifact = await writeArtifact(...arguments_);
    reportPersisted();
    await releaseWritePromise;
    return artifact;
  };

  const finishPromise = postJson(base, '/api/accuracy/finish');
  await reportPersistedPromise;
  const cancelledDuringFinish = await postJson(base, '/api/accuracy/cancel', {
    reason: 'cancelled_while_report_persisted',
  });
  assert.equal(cancelledDuringFinish.status, 200);
  assert.equal(cancelledDuringFinish.body.accuracy.state, 'cancelled');
  releaseWrite();
  const finishAfterCancellation = await finishPromise;
  service.recorder.writeJsonArtifact = writeArtifact;
  assert.equal(finishAfterCancellation.status, 409);
  assert.equal(
    finishAfterCancellation.body.error.code,
    'ACCURACY_CANCELLED_DURING_FINISH',
  );
  const stateAfterFinishRace = await fetch(`${base}/api/status`).then((response) => response.json());
  assert.equal(stateAfterFinishRace.status.accuracy.state, 'cancelled');
  assert.equal(
    stateAfterFinishRace.status.accuracy.last_error,
    'cancelled_while_report_persisted',
  );
  assert.equal(
    service.latestAccuracyReport.test_id,
    accuracyFinished.body.report.test_id,
    'a cancelled finishing attempt must not replace the latest completed report',
  );

  const stopped = await postJson(base, '/api/session/stop', { reason: 'accuracy_integration_test' });
  assert.equal(stopped.status, 200);
  assert.ok(
    stopped.body.session.artifacts.some(
      (artifact) => artifact.name === accuracyFinished.body.artifact.name,
    ),
  );
  const checksums = await readFile(path.join(sessionDirectory, 'checksums.sha256'), 'utf8');
  assert.match(
    checksums,
    new RegExp(`  ${accuracyFinished.body.artifact.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'),
  );
});

test('enforces the exact 34-target standard accuracy protocol server-side', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'et5-standard-protocol-test-'));
  const webRoot = path.join(root, 'web');
  const recordingsRoot = path.join(root, 'recordings');
  await mkdir(webRoot);
  await writeFile(path.join(webRoot, 'index.html'), '<!doctype html><title>standard protocol test</title>');
  t.after(() => rm(root, { recursive: true, force: true }));

  const service = await startServer({
    port: 0,
    webRoot,
    recordingsRoot,
    WebSocketImpl: FakeDaemonWebSocket,
  });
  t.after(() => service.shutdown('test_cleanup'));
  await waitFor(() => service.daemon?.connected === true);
  const base = `http://127.0.0.1:${service.httpServer.address().port}`;

  assert.equal((await postJson(base, '/api/session/start', {
    participant_id: 'P-STANDARD',
    session_label: 'standard-contract',
  })).status, 201);
  assert.equal((await postJson(base, '/api/calibration/start', {
    participant_id: 'P-STANDARD',
    profile_name: 'standard-contract-profile',
  })).status, 200);
  assert.equal((await postJson(base, '/api/calibration/point', {
    target_id: 'calibration-center',
    x: 0.5,
    y: 0.5,
  })).status, 200);
  const calibration = await postJson(base, '/api/calibration/finish', {
    participant_id: 'P-STANDARD',
    profile_name: 'standard-contract-profile',
  });
  assert.equal(calibration.status, 201);

  const viewport = {
    width_px: 1280,
    height_px: 720,
    device_pixel_ratio: 1,
    screen_width_px: 1280,
    screen_height_px: 720,
    fullscreen: true,
  };
  const validTargets = standardAccuracyTargets();
  const validRequest = {
    fullscreen: true,
    viewport,
    targets: validTargets,
    protocol: 'et5-static-accuracy-v1',
    mode: 'standard-4x4-two-blocks',
    sequence_seed: 'standard-server-test-seed',
  };

  const malformedCases = [
    {
      name: 'requires exactly 34 targets',
      request: { ...validRequest, targets: validTargets.slice(0, -1) },
      code: 'INVALID_STANDARD_ACCURACY_PROTOCOL',
    },
    {
      name: 'requires the first center anchor',
      request: {
        ...validRequest,
        targets: validTargets.map((target, index) => (
          index === 0 ? { ...target, x: 0.49 } : target
        )),
      },
      code: 'INVALID_STANDARD_ACCURACY_PROTOCOL',
    },
    {
      name: 'requires the last center anchor role and block',
      request: {
        ...validRequest,
        targets: validTargets.map((target, index) => (
          index === 33 ? { ...target, role: 'scored', block: 2 } : target
        )),
      },
      code: 'INVALID_STANDARD_ACCURACY_PROTOCOL',
    },
    {
      name: 'requires 16 unique grid positions in each block',
      request: {
        ...validRequest,
        targets: validTargets.map((target, index) => (
          index === 2 ? { ...target, x: validTargets[1].x, y: validTargets[1].y } : target
        )),
      },
      code: 'INVALID_STANDARD_ACCURACY_PROTOCOL',
    },
    {
      name: 'requires scored targets to remain in their ordered block',
      request: {
        ...validRequest,
        targets: validTargets.map((target, index) => (
          index === 1 ? { ...target, block: 2 } : target
        )),
      },
      code: 'INVALID_STANDARD_ACCURACY_PROTOCOL',
    },
    {
      name: 'requires unique target IDs',
      request: {
        ...validRequest,
        targets: validTargets.map((target, index) => (
          index === 2 ? { ...target, target_id: validTargets[1].target_id } : target
        )),
      },
      code: 'DUPLICATE_TARGET_ID',
    },
    {
      name: 'requires non-empty target IDs',
      request: {
        ...validRequest,
        targets: validTargets.map((target, index) => (
          index === 2 ? { ...target, target_id: '   ' } : target
        )),
      },
      code: 'INVALID_TARGET_ID',
    },
    {
      name: 'does not allow the standard protocol with a different mode',
      request: { ...validRequest, mode: 'custom' },
      code: 'INVALID_STANDARD_PROTOCOL_PAIR',
    },
    {
      name: 'does not allow the standard mode with a different protocol',
      request: { ...validRequest, protocol: 'custom-static-v1' },
      code: 'INVALID_STANDARD_PROTOCOL_PAIR',
    },
  ];

  for (const malformed of malformedCases) {
    const response = await postJson(base, '/api/accuracy/start', malformed.request);
    assert.equal(response.status, 400, malformed.name);
    assert.equal(response.body.error.code, malformed.code, malformed.name);
  }

  const accepted = await postJson(base, '/api/accuracy/start', validRequest);
  assert.equal(accepted.status, 201);
  assert.equal(accepted.body.accuracy.expected_points, 34);
  assert.equal(accepted.body.accuracy.next_target.target_id, validTargets[0].target_id);
  const cancelled = await postJson(base, '/api/accuracy/cancel', {
    reason: 'standard_contract_verified',
  });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.accuracy.state, 'cancelled');
  const stopped = await postJson(base, '/api/session/stop', {
    reason: 'standard_contract_test_complete',
  });
  assert.equal(stopped.status, 200);
});
