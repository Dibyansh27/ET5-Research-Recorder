import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import {
  mkdir,
  readFile,
  readdir,
  rename,
  stat,
  writeFile,
} from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { DaemonClient } from './daemon-client.mjs';
import { AccuracyTestEngine, aggregateAccuracyTest } from './accuracy.mjs';
import { captureHostClock, ResearchRecorder } from './recorder.mjs';
import { createFrameState, deriveSampleFields } from './protocol.mjs';

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_DIR = path.dirname(MODULE_DIR);
const LOOPBACK_HOST = '127.0.0.1';
const DEFAULT_PORT = 5174;
const MAX_JSON_BODY = 1024 * 1024;
const MAX_CALIBRATION_BLOB_BYTES = 4_000;
const SSE_SAMPLE_INTERVAL_MS = 100;
const MAX_ACCURACY_TARGETS = 40;
const STANDARD_ACCURACY_PROTOCOL = 'et5-static-accuracy-v1';
const STANDARD_ACCURACY_MODE = 'standard-4x4-two-blocks';
const STANDARD_ACCURACY_GRID = Object.freeze([0.15, 0.38, 0.62, 0.85]);
const QUICK_ACCURACY_PROTOCOL = 'et5-quick-accuracy-v1';
const QUICK_ACCURACY_MODE = 'five-point-plus-center-drift';
const QUICK_TARGET_POSITION_EPSILON = 1e-6;
const QUICK_MIN_FIELD_OFFSET = 0.10;

const MIME_TYPES = Object.freeze({
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
});

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function isLoopbackHostname(hostname) {
  return ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(hostname.toLowerCase());
}

function validateDaemonUrl(value) {
  let parsed;
  try { parsed = new URL(value); } catch { throw new Error(`Invalid daemon URL: ${value}`); }
  if (!['ws:', 'wss:'].includes(parsed.protocol) || !isLoopbackHostname(parsed.hostname)) {
    throw new Error('Daemon URL must use ws/wss on localhost, 127.0.0.1, or ::1');
  }
  return parsed.href;
}

function requireLocalOrigin(request) {
  const origin = request.headers.origin;
  if (!origin) return; // Native launchers and local scripts do not send Origin.
  try {
    if (isLoopbackHostname(new URL(origin).hostname)) return;
  } catch {}
  throw new ApiError(403, 'ORIGIN_FORBIDDEN', 'State-changing requests are accepted only from the local recorder UI');
}

function safeText(value, fallback = null, maxLength = 200) {
  if (value == null || value === '') return fallback;
  if (typeof value !== 'string') throw new ApiError(400, 'INVALID_TEXT', 'Expected a text value');
  const text = value.trim();
  if (text.length > maxLength) throw new ApiError(400, 'TEXT_TOO_LONG', `Text exceeds ${maxLength} characters`);
  return text || fallback;
}

function safeProfileId(value) {
  const id = safeText(value, null, 160);
  if (!id || !/^[a-zA-Z0-9._-]+$/.test(id)) {
    throw new ApiError(400, 'INVALID_PROFILE_ID', 'Invalid calibration profile ID');
  }
  return id;
}

function normalized(value, name, nullable = true) {
  if (value == null && nullable) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new ApiError(400, 'INVALID_NORMALIZED_VALUE', `${name} must be a number in [0,1]`);
  }
  return value;
}

function numberInRange(value, name, minimum, maximum, { integer = false, fallback } = {}) {
  if (value == null && fallback !== undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < minimum || value > maximum) {
    throw new ApiError(400, 'INVALID_NUMBER', `${name} must be a finite number from ${minimum} to ${maximum}`);
  }
  if (integer && !Number.isInteger(value)) {
    throw new ApiError(400, 'INVALID_INTEGER', `${name} must be an integer`);
  }
  return value;
}

function accuracyViewport(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ApiError(400, 'INVALID_VIEWPORT', 'Accuracy viewport metadata is required');
  }
  return {
    width_px: numberInRange(input.width_px ?? input.width, 'viewport.width_px', 320, 20_000, { integer: true }),
    height_px: numberInRange(input.height_px ?? input.height, 'viewport.height_px', 240, 20_000, { integer: true }),
    device_pixel_ratio: numberInRange(
      input.device_pixel_ratio ?? input.devicePixelRatio,
      'viewport.device_pixel_ratio',
      0.25,
      8,
      { fallback: 1 },
    ),
    screen_width_px: numberInRange(
      input.screen_width_px ?? input.screenWidth,
      'viewport.screen_width_px',
      320,
      40_000,
      { integer: true, fallback: input.width_px ?? input.width },
    ),
    screen_height_px: numberInRange(
      input.screen_height_px ?? input.screenHeight,
      'viewport.screen_height_px',
      240,
      40_000,
      { integer: true, fallback: input.height_px ?? input.height },
    ),
    fullscreen: input.fullscreen === true,
  };
}

function accuracyGeometry(input) {
  if (input == null) return null;
  if (typeof input !== 'object' || Array.isArray(input)) {
    throw new ApiError(400, 'INVALID_GEOMETRY', 'Measured display geometry must be an object');
  }
  const values = [
    input.screen_width_mm ?? input.display_width_mm,
    input.screen_height_mm ?? input.display_height_mm,
    input.viewing_distance_mm,
  ];
  if (values.every((value) => value == null || value === '')) return null;
  if (values.some((value) => value == null || value === '')) {
    throw new ApiError(400, 'INCOMPLETE_GEOMETRY', 'Provide display width, display height, and viewing distance together, or leave all three empty');
  }
  const numeric = values.map((value) => Number(value));
  if (numeric.some((value) => !Number.isFinite(value))) {
    throw new ApiError(400, 'INVALID_GEOMETRY', 'Display geometry values must be finite numbers');
  }
  return {
    screen_width_mm: numberInRange(numeric[0], 'geometry.screen_width_mm', 50, 5_000),
    screen_height_mm: numberInRange(numeric[1], 'geometry.screen_height_mm', 50, 5_000),
    viewing_distance_mm: numberInRange(numeric[2], 'geometry.viewing_distance_mm', 100, 5_000),
    source: safeText(input.source, 'operator_measured', 80),
  };
}

function accuracyTargets(input) {
  if (!Array.isArray(input) || input.length < 3 || input.length > MAX_ACCURACY_TARGETS) {
    throw new ApiError(400, 'INVALID_ACCURACY_TARGETS', `Accuracy test requires 3-${MAX_ACCURACY_TARGETS} targets`);
  }
  const ids = new Set();
  return input.map((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new ApiError(400, 'INVALID_ACCURACY_TARGET', `Target ${index + 1} must be an object`);
    }
    const targetId = safeText(item.target_id ?? item.id, null, 100);
    if (!targetId) {
      throw new ApiError(400, 'INVALID_TARGET_ID', `Target ${index + 1} requires a non-empty target_id`);
    }
    if (ids.has(targetId)) throw new ApiError(400, 'DUPLICATE_TARGET_ID', `Duplicate target ID: ${targetId}`);
    ids.add(targetId);
    return {
      target_id: targetId,
      point_index: index,
      target_x_norm: normalized(item.target_x_norm ?? item.x, `targets[${index}].x`, false),
      target_y_norm: normalized(item.target_y_norm ?? item.y, `targets[${index}].y`, false),
      block: numberInRange(item.block ?? 0, `targets[${index}].block`, 0, 10, { integer: true }),
      role: safeText(item.role, 'scored', 40),
    };
  });
}

function standardGridKey(target) {
  const x = STANDARD_ACCURACY_GRID.find((value) => Math.abs(value - target.target_x_norm) < 1e-9);
  const y = STANDARD_ACCURACY_GRID.find((value) => Math.abs(value - target.target_y_norm) < 1e-9);
  return x == null || y == null ? null : `${x},${y}`;
}

function sameTargetPosition(first, second, tolerance = QUICK_TARGET_POSITION_EPSILON) {
  return Math.abs(first.target_x_norm - second.target_x_norm) <= tolerance
    && Math.abs(first.target_y_norm - second.target_y_norm) <= tolerance;
}

function validateAccuracyProtocol(protocol, mode, targets) {
  const identifiesStandard = protocol === STANDARD_ACCURACY_PROTOCOL || mode === STANDARD_ACCURACY_MODE;
  if (identifiesStandard) {
    if (protocol !== STANDARD_ACCURACY_PROTOCOL || mode !== STANDARD_ACCURACY_MODE) {
      throw new ApiError(
        400,
        'INVALID_STANDARD_PROTOCOL_PAIR',
        `Protocol ${STANDARD_ACCURACY_PROTOCOL} must use mode ${STANDARD_ACCURACY_MODE}, and that mode must use the standard protocol`,
      );
    }
    const invalid = (message) => {
      throw new ApiError(400, 'INVALID_STANDARD_ACCURACY_PROTOCOL', message);
    };
    if (targets.length !== 34) {
      invalid('The standard accuracy protocol requires exactly 34 ordered targets');
    }

    const first = targets[0];
    const last = targets[33];
    if (
      first.role !== 'center_anchor'
      || first.block !== 0
      || first.target_x_norm !== 0.5
      || first.target_y_norm !== 0.5
    ) {
      invalid('Target 1 must be the pre-test center_anchor at (0.5, 0.5) in block 0');
    }
    if (
      last.role !== 'center_anchor'
      || last.block !== 3
      || last.target_x_norm !== 0.5
      || last.target_y_norm !== 0.5
    ) {
      invalid('Target 34 must be the post-test center_anchor at (0.5, 0.5) in block 3');
    }

    for (const block of [1, 2]) {
      const start = block === 1 ? 1 : 17;
      const blockTargets = targets.slice(start, start + 16);
      const gridPositions = new Set();
      for (const target of blockTargets) {
        if (target.role !== 'scored' || target.block !== block) {
          invalid(`Targets ${start + 1}-${start + 16} must be scored targets identified as block ${block}`);
        }
        const gridKey = standardGridKey(target);
        if (!gridKey) {
          invalid(`Block ${block} targets must use only the 4x4 coordinates 0.15, 0.38, 0.62, and 0.85`);
        }
        if (gridPositions.has(gridKey)) {
          invalid(`Block ${block} contains duplicate grid position ${gridKey}`);
        }
        gridPositions.add(gridKey);
      }
      if (gridPositions.size !== 16) {
        invalid(`Block ${block} must contain every 4x4 grid position exactly once`);
      }
    }
    return;
  }

  const identifiesQuick = protocol === QUICK_ACCURACY_PROTOCOL || mode === QUICK_ACCURACY_MODE;
  if (!identifiesQuick) return;
  if (protocol !== QUICK_ACCURACY_PROTOCOL || mode !== QUICK_ACCURACY_MODE) {
    throw new ApiError(
      400,
      'INVALID_QUICK_PROTOCOL_PAIR',
      `Protocol ${QUICK_ACCURACY_PROTOCOL} must use mode ${QUICK_ACCURACY_MODE}, and that mode must use the quick protocol`,
    );
  }
  const invalidQuick = (message) => {
    throw new ApiError(400, 'INVALID_QUICK_ACCURACY_PROTOCOL', message);
  };
  if (targets.length !== 7) {
    invalidQuick('The quick accuracy protocol requires exactly seven ordered presentations');
  }

  const first = targets[0];
  const scored = targets.slice(1, 6);
  const scoredCenter = targets[3];
  const last = targets[6];
  if (first.role !== 'center_anchor' || first.block !== 0) {
    invalidQuick('Presentation 1 must be the pre-test center_anchor in block 0');
  }
  if (last.role !== 'center_anchor' || last.block !== 0) {
    invalidQuick('Presentation 7 must be the post-test center_anchor in block 0');
  }
  if (!sameTargetPosition(first, last)) {
    invalidQuick('The pre-test and post-test center anchors must use the same rendered position');
  }
  if (
    Math.abs(first.target_x_norm - 0.5) > 0.15
    || Math.abs(first.target_y_norm - 0.5) > 0.15
  ) {
    invalidQuick('The repeated center anchor must be within the central area of the viewport');
  }
  if (scored.some((target) => target.role !== 'scored' || target.block !== 1)) {
    invalidQuick('Presentations 2-6 must be scored targets in block 1');
  }
  if (!sameTargetPosition(first, scoredCenter)) {
    invalidQuick('Presentation 4 must be the scored center target at the repeated anchor position');
  }

  const quadrants = new Set();
  for (const target of [targets[1], targets[2], targets[4], targets[5]]) {
    const deltaX = target.target_x_norm - first.target_x_norm;
    const deltaY = target.target_y_norm - first.target_y_norm;
    if (
      Math.abs(deltaX) < QUICK_MIN_FIELD_OFFSET
      || Math.abs(deltaY) < QUICK_MIN_FIELD_OFFSET
    ) {
      invalidQuick('Each outer scored target must be separated from the center in both axes');
    }
    const quadrant = `${deltaX < 0 ? 'left' : 'right'}-${deltaY < 0 ? 'upper' : 'lower'}`;
    if (quadrants.has(quadrant)) {
      invalidQuick(`The quick accuracy target sequence repeats the ${quadrant} quadrant`);
    }
    quadrants.add(quadrant);
  }
  if (quadrants.size !== 4) {
    invalidQuick('The quick accuracy protocol requires one scored target in each viewport quadrant');
  }
}

function viewportMatches(expected, actual) {
  return expected.width_px === actual.width_px
    && expected.height_px === actual.height_px
    && Math.abs(expected.device_pixel_ratio - actual.device_pixel_ratio) < 0.001
    && actual.fullscreen === true;
}

function sendJson(response, status, body) {
  const json = JSON.stringify(body);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(json),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(json);
}

async function readJson(request) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.byteLength;
    if (size > MAX_JSON_BODY) throw new ApiError(413, 'BODY_TOO_LARGE', 'JSON request body is too large');
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (parsed == null || Array.isArray(parsed) || typeof parsed !== 'object') {
      throw new Error('JSON body must be an object');
    }
    return parsed;
  } catch (error) {
    throw new ApiError(400, 'INVALID_JSON', error.message);
  }
}

function sseWrite(response, event, data) {
  response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export class RecorderService {
  constructor(options = {}) {
    this.port = options.port ?? DEFAULT_PORT;
    this.webRoot = path.resolve(options.webRoot ?? path.join(PROJECT_DIR, 'web'));
    this.recordingsRoot = path.resolve(options.recordingsRoot ?? path.join(PROJECT_DIR, 'recordings'));
    this.profilesRoot = path.join(this.recordingsRoot, 'calibration-profiles');
    this.daemonUrl = validateDaemonUrl(options.daemonUrl ?? 'ws://127.0.0.1:7081');
    this.deviceSerial = options.deviceSerial ? String(options.deviceSerial).trim() : null;
    this.daemonRevision = options.daemonRevision ? String(options.daemonRevision).trim() : null;
    this.WebSocketImpl = options.WebSocketImpl;

    this.startedAtUtc = new Date().toISOString();
    this.state = 'starting';
    this.httpServer = null;
    this.daemon = null;
    this.connectPromise = null;
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
    this.lastDaemonError = null;
    this.lastSampleAtUtc = null;
    this.currentConnectionSamples = 0;
    this.lastDisplayArea = null;
    this.shuttingDown = false;

    this.recorder = null;
    this.sessionStopPromise = null;
    this.lastSession = null;
    this.context = {
      phase: 'idle',
      trial_id: null,
      target_id: null,
      target_x_norm: null,
      target_y_norm: null,
      marker: null,
    };
    this.calibration = {
      state: 'idle',
      profile_id: null,
      point_count: 0,
      last_error: null,
      requires_daemon_restart: false,
    };
    this.calibrationStartAttempt = null;
    this.preCalibrationContext = null;
    this.accuracy = {
      state: 'idle',
      test_id: null,
      profile_id: null,
      completed_points: 0,
      expected_points: 0,
      current_target: null,
      last_error: null,
      report_file: null,
    };
    this.accuracyEngine = null;
    this.accuracyTargets = [];
    this.accuracyPointResults = [];
    this.accuracyOptions = null;
    this.preAccuracyContext = null;
    this.latestAccuracyReport = null;

    this.streamFrameState = createFrameState();
    this.streamStats = {
      samples_received: 0,
      rate_hz: 0,
      last_frame_counter: null,
      dropped_frames: 0,
      duplicate_frames: 0,
      resets: 0,
    };
    this.sampleTimes = [];
    this.lastSseSampleMs = 0;
    this.sseClients = new Set();
    this.statusTimer = null;
  }

  async start() {
    await mkdir(this.recordingsRoot, { recursive: true });
    await mkdir(this.profilesRoot, { recursive: true });
    this.httpServer = createHttpServer((request, response) => {
      this._handleHttp(request, response).catch((error) => this._handleHttpError(response, error));
    });
    this.httpServer.on('clientError', (_error, socket) => socket.end('HTTP/1.1 400 Bad Request\r\n\r\n'));

    await new Promise((resolve, reject) => {
      this.httpServer.once('error', reject);
      this.httpServer.listen(this.port, LOOPBACK_HOST, () => {
        this.httpServer.off('error', reject);
        resolve();
      });
    });
    this.state = 'ready';
    this.statusTimer = setInterval(() => {
      const lastMonotonic = this.sampleTimes.at(-1);
      if (lastMonotonic == null || performance.now() - lastMonotonic > 3_000) {
        this.streamStats.rate_hz = 0;
      }
      this._broadcast('status', this.status());
      for (const response of this.sseClients) response.write(': keepalive\n\n');
    }, 1_000);
    this.statusTimer.unref?.();
    this.connectDaemon().catch(() => undefined);
    return this;
  }

  status() {
    return {
      version: 2,
      server: {
        state: this.state,
        started_at_utc: this.startedAtUtc,
        host: LOOPBACK_HOST,
        port: this.port,
      },
      daemon: {
        state: this.daemon?.state ?? 'disconnected',
        url: this.daemonUrl,
        connected: this.daemon?.connected ?? false,
        reconnect_attempt: this.reconnectAttempt,
        last_error: this.lastDaemonError,
        display_area: clone(this.lastDisplayArea),
        last_sample_at_utc: this.lastSampleAtUtc,
        sample_fresh: this.lastSampleAtUtc != null
          && Date.now() - Date.parse(this.lastSampleAtUtc) <= 3_000,
      },
      stream: { ...this.streamStats },
      session: this.recorder?.snapshot() ?? null,
      last_session: this.lastSession,
      context: { ...this.context },
      calibration: { ...this.calibration },
      accuracy: {
        ...this.accuracy,
        engine: this.accuracyEngine?.snapshot() ?? null,
      },
    };
  }

  async connectDaemon({ force = false } = {}) {
    if (this.shuttingDown) throw new ApiError(503, 'SERVER_STOPPING', 'Server is stopping');
    if (this.daemon?.connected && !force) return this.status();
    if (this.connectPromise) return this.connectPromise;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;

    const client = new DaemonClient(this.daemonUrl, {
      WebSocketImpl: this.WebSocketImpl,
      connectTimeoutMs: 4_000,
    });
    this.daemon = client;
    client.on('sample', (sample) => this._handleSample(sample));
    client.on('disconnect', (details) => this._handleDaemonDisconnect(client, details));
    client.on('fault', (error) => this._notify('warning', error.message, 'DAEMON_PROTOCOL_FAULT'));
    client.on('daemon-error', (error) => this._notify('error', error.message, 'DAEMON_COMMAND_ERROR'));

    this.connectPromise = (async () => {
      try {
        await client.connect();
        if (this.daemon !== client) {
          await client.close('superseded');
          return this.status();
        }
        this.reconnectAttempt = 0;
        this.lastDaemonError = null;
        this.lastSampleAtUtc = null;
        this.currentConnectionSamples = 0;
        this.streamFrameState = createFrameState();
        client.subscribe();
        try {
          this.lastDisplayArea = await client.getDisplayArea();
        } catch (error) {
          this._notify('warning', `Connected, but display area could not be read: ${error.message}`, 'DISPLAY_AREA_READ_FAILED');
        }
        this._notify('info', 'Eye-tracker daemon connected', 'DAEMON_CONNECTED');
        return this.status();
      } catch (error) {
        if (this.daemon === client) {
          this.lastDaemonError = error.message;
          this._scheduleReconnect();
        }
        throw error;
      } finally {
        this.connectPromise = null;
      }
    })();
    return this.connectPromise;
  }

  async startSession(body = {}) {
    if (!this.daemon?.connected) throw new ApiError(409, 'DAEMON_DISCONNECTED', 'Connect the eye tracker before recording');
    if (this.recorder) throw new ApiError(409, 'SESSION_ACTIVE', 'A recording session is already active');
    if (this.sessionStopPromise) await this.sessionStopPromise;

    const participantId = safeText(body.participant_id ?? body.participantId, 'participant', 64);
    const sessionLabel = safeText(body.session_label ?? body.sessionLabel, 'session', 64);
    const trialId = safeText(body.trial_id ?? body.trialId, null, 100);
    const notes = safeText(body.notes, null, 5_000);
    const suppliedMetadata = body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)
      ? body.metadata
      : {};

    this.context = {
      phase: 'recording',
      trial_id: trialId,
      target_id: null,
      target_x_norm: null,
      target_y_norm: null,
      marker: null,
    };
    const recorder = await ResearchRecorder.start({
      outputRoot: this.recordingsRoot,
      participantId,
      sessionLabel,
      daemonUrl: this.daemonUrl,
      deviceSerial: this.deviceSerial,
      daemonRevision: this.daemonRevision,
      displayArea: this.lastDisplayArea,
      metadata: {
        notes,
        user_metadata: suppliedMetadata,
        monitor: body.monitor ?? null,
        calibration_profile_id: safeText(
          body.calibration_profile_id,
          this.calibration.profile_id ?? null,
          160,
        ),
      },
    });
    recorder.on('fatal', (error) => {
      this._notify('error', error.message, 'RECORDER_FATAL');
      void this.stopSession({ complete: false, reason: 'recorder_fatal_error' });
    });
    this.recorder = recorder;
    this._broadcast('status', this.status());
    return recorder.snapshot();
  }

  async stopSession(options = {}) {
    const expectedSessionId = safeText(
      options.expectedSessionId ?? options.expected_session_id,
      null,
      100,
    );
    if (expectedSessionId) {
      const activeSessionId = this.recorder?.id ?? null;
      if (
        (activeSessionId && activeSessionId !== expectedSessionId)
        || (!activeSessionId && !this.sessionStopPromise && this.lastSession?.id !== expectedSessionId)
      ) {
        throw new ApiError(
          409,
          'SESSION_OWNERSHIP_MISMATCH',
          'The active or most recently finalized session does not match the expected session ID',
        );
      }
    }
    if (!this.recorder) {
      if (this.sessionStopPromise) return this.sessionStopPromise;
      return this.lastSession ?? { state: 'idle', sample_count: 0, event_count: 0 };
    }
    if (this.sessionStopPromise) return this.sessionStopPromise;
    if (['running', 'settling', 'capturing', 'finishing'].includes(this.accuracy.state)) {
      this._cancelAccuracy('session_stopped');
    }
    const recorder = this.recorder;
    this.context.phase = 'stopping';
    this.sessionStopPromise = (async () => {
      try {
        const snapshot = await recorder.stop({
          complete: options.complete ?? true,
          reason: safeText(options.reason, 'user_stop', 200),
        });
        this.lastSession = snapshot;
        return snapshot;
      } finally {
        if (this.recorder === recorder) this.recorder = null;
        this.context = {
          phase: 'idle', trial_id: null, target_id: null,
          target_x_norm: null, target_y_norm: null, marker: null,
        };
        this.sessionStopPromise = null;
        this._broadcast('status', this.status());
      }
    })();
    return this.sessionStopPromise;
  }

  recordUserEvent(body = {}) {
    this._requireExpectedSession(body);
    const type = safeText(body.type, 'marker', 100);
    const label = safeText(body.label, type, 200);
    const data = body.data && typeof body.data === 'object' ? body.data : {};
    const clock = captureHostClock();
    this.context.marker = label;
    const event = this.recorder?.recordEvent(type, { label, data }, clock, this.context) ?? {
      type, payload: { label, data }, ...clock,
    };
    this._broadcast('notification', { level: 'info', message: label, code: 'USER_EVENT', at_utc: clock.host_time_utc });
    return event;
  }

  updateContext(body = {}) {
    this._requireExpectedSession(body);
    const previous = { ...this.context };
    if (Object.hasOwn(body, 'phase')) this.context.phase = safeText(body.phase, 'recording', 100);
    if (Object.hasOwn(body, 'trial_id') || Object.hasOwn(body, 'trialId')) {
      this.context.trial_id = safeText(body.trial_id ?? body.trialId, null, 100);
    }
    if (Object.hasOwn(body, 'target_id') || Object.hasOwn(body, 'targetId')) {
      this.context.target_id = safeText(body.target_id ?? body.targetId, null, 100);
    }
    if (Object.hasOwn(body, 'target_x_norm') || Object.hasOwn(body, 'targetXNorm')) {
      this.context.target_x_norm = normalized(body.target_x_norm ?? body.targetXNorm, 'target_x_norm');
    }
    if (Object.hasOwn(body, 'target_y_norm') || Object.hasOwn(body, 'targetYNorm')) {
      this.context.target_y_norm = normalized(body.target_y_norm ?? body.targetYNorm, 'target_y_norm');
    }
    if (Object.hasOwn(body, 'marker')) this.context.marker = safeText(body.marker, null, 200);
    this.recorder?.recordEvent('context_changed', { previous, current: this.context }, captureHostClock(), this.context);
    this._broadcast('status', this.status());
    return { ...this.context };
  }

  async calibrationStart(body = {}) {
    this._requireExpectedSession(body);
    this._requireDaemon();
    if (['running', 'settling', 'capturing', 'finishing'].includes(this.accuracy.state)) {
      throw new ApiError(409, 'ACCURACY_ACTIVE', 'Finish or cancel the active accuracy test before calibrating');
    }
    if (this.calibrationStartAttempt) {
      throw new ApiError(
        409,
        'CALIBRATION_START_PENDING',
        'The previous calibration start command is still settling after cancellation',
      );
    }
    if (!['idle', 'complete', 'error', 'applied', 'cancelled'].includes(this.calibration.state)) {
      throw new ApiError(409, 'CALIBRATION_ACTIVE', `Calibration state is ${this.calibration.state}`);
    }
    if (this.calibration.requires_daemon_restart) {
      throw new ApiError(409, 'DAEMON_RESTART_REQUIRED', 'Restart tobiifreed before starting another calibration');
    }
    const profileName = safeText(body.profile_name ?? body.profileName, 'calibration', 100);
    const participantId = safeText(body.participant_id ?? body.participantId, null, 64);
    this.preCalibrationContext = { ...this.context };
    this.context.phase = 'calibration_starting';
    this.context.target_id = null;
    this.context.target_x_norm = null;
    this.context.target_y_norm = null;
    this.calibration = {
      state: 'starting',
      profile_id: null,
      profile_name: profileName,
      participant_id: participantId,
      point_count: 0,
      last_error: null,
      requires_daemon_restart: false,
    };
    const attempt = this.calibration;
    this.calibrationStartAttempt = attempt;
    this._recordCalibrationEvent('calibration_start_requested', { profile_name: profileName, participant_id: participantId });
    try {
      await this.daemon.startCalibration();
      if (this.calibration !== attempt) {
        this._recordCalibrationEvent('calibration_late_start_cancel_requested', {
          profile_name: profileName,
          cancellation_state: this.calibration.state,
        });
        try {
          await this.daemon.cancelCalibration();
          this.calibration = {
            ...this.calibration,
            state: 'cancelled',
            last_error: null,
            requires_daemon_restart: false,
          };
          this._recordCalibrationEvent('calibration_late_start_cancelled', {
            profile_name: profileName,
            device_realm_closed: true,
          });
          this._notify(
            'info',
            'The late calibration start response was closed safely',
            'CALIBRATION_CANCELLED_DURING_START',
          );
          throw new ApiError(
            409,
            'CALIBRATION_CANCELLED_DURING_START',
            'Calibration was cancelled while its start command was still completing',
          );
        } catch (error) {
          if (error instanceof ApiError && error.code === 'CALIBRATION_CANCELLED_DURING_START') {
            throw error;
          }
          const warning = `The device calibration realm could not be closed safely after a cancelled start (${error.message}). Restart tobiifreed before starting or trusting another calibration.`;
          this.calibration = {
            ...this.calibration,
            state: 'cancelled_requires_daemon_restart',
            last_error: warning,
            requires_daemon_restart: true,
          };
          this._recordCalibrationEvent('calibration_late_start_cancel_failed', {
            profile_name: profileName,
            error: error.message,
            requires_daemon_restart: true,
          });
          this._notify('warning', warning, 'CALIBRATION_DAEMON_RESTART_REQUIRED');
          throw new ApiError(409, 'DAEMON_RESTART_REQUIRED', warning);
        }
      }
      this.calibration.state = 'collecting';
      this.context.phase = 'calibration';
      this._recordCalibrationEvent('calibration_started', { profile_name: profileName });
      this._broadcast('status', this.status());
      return { ...this.calibration };
    } catch (error) {
      if (this.calibration !== attempt) {
        if (this.calibration.requires_daemon_restart) {
          throw new ApiError(
            409,
            'DAEMON_RESTART_REQUIRED',
            this.calibration.last_error || 'Restart tobiifreed before starting another calibration',
          );
        }
        if (
          !(error instanceof ApiError)
          || error.code !== 'CALIBRATION_CANCELLED_DURING_START'
        ) {
          throw new ApiError(
            409,
            'CALIBRATION_CANCELLED_DURING_START',
            'Calibration was cancelled while its start command was still completing',
          );
        }
      } else {
        this.calibration.state = 'error';
        this.calibration.last_error = error.message;
        this.context.phase = 'calibration_error';
        this._recordCalibrationEvent('calibration_start_failed', { error: error.message });
      }
      throw error;
    } finally {
      if (this.calibrationStartAttempt === attempt) this.calibrationStartAttempt = null;
    }
  }

  async calibrationPoint(body = {}) {
    this._requireExpectedSession(body);
    this._requireDaemon();
    if (this.calibration.state !== 'collecting') {
      throw new ApiError(409, 'CALIBRATION_NOT_COLLECTING', 'Start calibration before adding a point');
    }
    const x = normalized(body.x, 'x', false);
    const y = normalized(body.y, 'y', false);
    const targetId = safeText(body.target_id ?? body.targetId, `point-${this.calibration.point_count + 1}`, 100);
    this.context.phase = 'calibration';
    this.context.target_id = targetId;
    this.context.target_x_norm = x;
    this.context.target_y_norm = y;
    this._recordCalibrationEvent('calibration_point_requested', { target_id: targetId, x, y });
    try {
      await this.daemon.addCalibrationPoint(x, y);
      this.calibration.point_count += 1;
      this._recordCalibrationEvent('calibration_point_response', {
        target_id: targetId, x, y, point_number: this.calibration.point_count,
      });
      // USB-response delivery can precede draining the daemon's gaze ring.
      // Keep reception-time target tags for a short, explicit tail window.
      await delay(500);
      this._recordCalibrationEvent('calibration_point_tail_complete', {
        target_id: targetId, x, y, tail_ms: 500,
      });
      this.context.phase = 'calibration_idle';
      this.context.target_id = null;
      this.context.target_x_norm = null;
      this.context.target_y_norm = null;
      this._broadcast('status', this.status());
      return { ...this.calibration, target_id: targetId, x, y };
    } catch (error) {
      this.calibration.last_error = error.message;
      this._recordCalibrationEvent('calibration_point_failed', { target_id: targetId, x, y, error: error.message });
      throw error;
    }
  }

  async calibrationFinish(body = {}) {
    this._requireExpectedSession(body);
    this._requireDaemon();
    if (this.calibration.state !== 'collecting') {
      throw new ApiError(409, 'CALIBRATION_NOT_COLLECTING', 'There is no calibration to finish');
    }
    const profileName = safeText(
      body.profile_name ?? body.profileName,
      this.calibration.profile_name ?? 'calibration',
      100,
    );
    const participantId = safeText(
      body.participant_id ?? body.participantId,
      this.calibration.participant_id,
      64,
    );
    this.calibration.state = 'finishing';
    this.context.phase = 'calibration_finishing';
    this._recordCalibrationEvent('calibration_finish_requested', { profile_name: profileName });
    try {
      const blob = await this.daemon.finishCalibration();
      if (blob.byteLength === 0) throw new Error('Daemon returned an empty calibration profile');
      this._recordCalibrationEvent('calibration_finish_response', {
        blob_size_bytes: blob.byteLength,
        reception_tag_tail_ms: 500,
      });
      // Preserve the calibration phase while any gaze samples queued ahead of
      // the response are delivered. Tags are based on backend reception time.
      await delay(500);
      const profile = await this._saveProfile(blob, {
        name: profileName,
        participantId,
        pointCount: this.calibration.point_count,
      });
      this.calibration = {
        state: 'complete',
        profile_id: profile.id,
        profile_name: profile.name,
        participant_id: participantId,
        point_count: profile.point_count,
        last_error: null,
        requires_daemon_restart: false,
      };
      this._recordCalibrationEvent('calibration_finished', { profile });
      this._restoreContextAfterCalibration();
      this._broadcast('status', this.status());
      return profile;
    } catch (error) {
      this.calibration.state = 'error';
      this.calibration.last_error = error.message;
      this.context.phase = 'calibration_error';
      this._recordCalibrationEvent('calibration_finish_failed', { error: error.message });
      throw error;
    }
  }

  async calibrationCancel(body = {}) {
    this._requireExpectedSession(body);
    if (!['starting', 'collecting', 'error'].includes(this.calibration.state)) {
      throw new ApiError(409, 'CALIBRATION_NOT_ACTIVE', 'There is no active calibration to cancel');
    }
    const reason = safeText(body.reason, 'user_cancelled', 200);
    this._recordCalibrationEvent('calibration_cancel_requested', { reason });
    try {
      await this.daemon.cancelCalibration();
      this.calibration = {
        ...this.calibration,
        state: 'cancelled',
        last_error: null,
        requires_daemon_restart: false,
      };
      this._recordCalibrationEvent('calibration_cancelled', {
        reason,
        device_realm_closed: true,
      });
      this._restoreContextAfterCalibration();
      this._notify('info', 'Calibration cancelled without applying a profile', 'CALIBRATION_CANCELLED');
      return {
        ...this.calibration,
        deviceRealmClosed: true,
        requiresDaemonRestart: false,
      };
    } catch (error) {
      const warning = `The device calibration realm could not be closed safely (${error.message}). Restart tobiifreed before starting or trusting another calibration.`;
      this._recordCalibrationEvent('calibration_cancel_failed', {
        reason,
        error: error.message,
        requires_daemon_restart: true,
      });
      this.calibration = {
        ...this.calibration,
        state: 'cancelled_requires_daemon_restart',
        last_error: warning,
        requires_daemon_restart: true,
      };
      this._restoreContextAfterCalibration();
      this._notify('warning', warning, 'CALIBRATION_DAEMON_RESTART_REQUIRED');
      return { ...this.calibration, warning, requiresDaemonRestart: true };
    }
  }

  async calibrationApply(body = {}) {
    this._requireDaemon();
    if (['running', 'settling', 'capturing', 'finishing'].includes(this.accuracy.state)) {
      throw new ApiError(409, 'ACCURACY_ACTIVE', 'Finish or cancel the active accuracy test before applying a calibration');
    }
    if (['starting', 'collecting', 'finishing'].includes(this.calibration.state)) {
      throw new ApiError(409, 'CALIBRATION_ACTIVE', 'Finish or cancel the active calibration first');
    }
    const profileId = safeProfileId(body.profile_id ?? body.profileId);
    const { metadata, blob } = await this._loadProfile(profileId);
    if (blob.byteLength > MAX_CALIBRATION_BLOB_BYTES) {
      throw new ApiError(
        413,
        'CALIBRATION_BLOB_TOO_LARGE',
        `Profile is ${blob.byteLength} bytes; daemon safety limit is ${MAX_CALIBRATION_BLOB_BYTES}`,
      );
    }
    this._recordCalibrationEvent('calibration_apply_requested', { profile_id: profileId, sha256: metadata.sha256 });
    await this.daemon.applyCalibration(blob);
    this.calibration = {
      state: 'applied',
      profile_id: profileId,
      profile_name: metadata.name,
      participant_id: metadata.participant_id,
      point_count: metadata.point_count,
      last_error: null,
      requires_daemon_restart: false,
    };
    this._recordCalibrationEvent('calibration_applied', { profile_id: profileId, sha256: metadata.sha256 });
    this._broadcast('status', this.status());
    return metadata;
  }

  async accuracyStart(body = {}) {
    this._requireExpectedSession(body);
    this._requireDaemon();
    if (!this.recorder) {
      throw new ApiError(409, 'SESSION_REQUIRED', 'Start a recording before the accuracy test');
    }
    const recorder = this.recorder;
    if (!['complete', 'applied'].includes(this.calibration.state) || !this.calibration.profile_id) {
      throw new ApiError(409, 'CALIBRATION_REQUIRED', 'Complete or explicitly apply a calibration before the accuracy test');
    }
    if (['running', 'settling', 'capturing', 'finishing'].includes(this.accuracy.state)) {
      throw new ApiError(409, 'ACCURACY_ACTIVE', `Accuracy test state is ${this.accuracy.state}`);
    }

    const viewport = accuracyViewport(body.viewport);
    if (!viewport.fullscreen || body.fullscreen !== true) {
      throw new ApiError(409, 'FULLSCREEN_REQUIRED', 'Accuracy scoring requires the test overlay to be in fullscreen mode');
    }
    const protocol = safeText(body.protocol, STANDARD_ACCURACY_PROTOCOL, 100);
    const mode = safeText(
      body.mode,
      protocol === STANDARD_ACCURACY_PROTOCOL ? STANDARD_ACCURACY_MODE : 'custom',
      40,
    );
    const targets = accuracyTargets(body.targets);
    validateAccuracyProtocol(protocol, mode, targets);
    const geometry = accuracyGeometry(body.geometry);
    const settleMs = numberInRange(body.settle_ms, 'settle_ms', 250, 2_500, { integer: true, fallback: 900 });
    const captureMs = numberInRange(body.capture_ms, 'capture_ms', 750, 5_000, { integer: true, fallback: 1_800 });
    const warmupMs = numberInRange(body.warmup_ms, 'warmup_ms', 0, 1_000, { integer: true, fallback: 200 });
    const criteria = body.criteria && typeof body.criteria === 'object' && !Array.isArray(body.criteria)
      ? clone(body.criteria)
      : undefined;
    const { metadata: profile } = await this._loadProfile(this.calibration.profile_id);
    if (this.recorder !== recorder || recorder.state !== 'recording') {
      throw new ApiError(
        409,
        'ACCURACY_START_SESSION_CHANGED',
        'The recording session changed or began stopping while the accuracy test was starting',
      );
    }
    const testId = randomUUID();
    const startedAtUtc = new Date().toISOString();

    this.preAccuracyContext = { ...this.context };
    this.accuracyTargets = targets;
    this.accuracyPointResults = [];
    this.accuracyEngine = new AccuracyTestEngine({
      test_id: testId,
      expected_point_count: targets.length,
      criteria,
      cloud_limit: 320,
      max_analysis_samples: 1_500,
      warmup_ms: warmupMs,
    });
    this.accuracyOptions = {
      protocol,
      mode,
      sequence_seed: safeText(body.sequence_seed, null, 100),
      viewport,
      geometry,
      criteria,
      settle_ms: settleMs,
      capture_ms: captureMs,
      warmup_ms: warmupMs,
      profile: {
        id: profile.id,
        name: profile.name,
        sha256: profile.sha256,
        created_at_utc: profile.created_at_utc,
      },
      started_at_utc: startedAtUtc,
    };
    this.accuracy = {
      state: 'running',
      test_id: testId,
      profile_id: profile.id,
      completed_points: 0,
      expected_points: targets.length,
      current_target: null,
      last_error: null,
      report_file: null,
      started_at_utc: startedAtUtc,
    };
    this.context = {
      ...this.context,
      phase: 'accuracy_test',
      target_id: null,
      target_x_norm: null,
      target_y_norm: null,
      marker: null,
    };
    this._recordAccuracyEvent('accuracy_test_started', {
      test_id: testId,
      protocol,
      mode: this.accuracyOptions.mode,
      sequence_seed: this.accuracyOptions.sequence_seed,
      calibration_profile: this.accuracyOptions.profile,
      viewport,
      geometry,
      criteria: criteria ?? null,
      settle_ms: settleMs,
      capture_ms: captureMs,
      warmup_ms: warmupMs,
      targets,
      full_rate_backend_collection: true,
      live_gaze_hidden_during_scoring: true,
    });
    this._broadcast('status', this.status());
    return {
      ...this.accuracy,
      next_target: targets[0],
      viewport,
      geometry,
    };
  }

  async accuracyPoint(body = {}) {
    this._requireExpectedSession(body);
    if (this.accuracy.state !== 'running' || !this.accuracyEngine || !this.recorder) {
      throw new ApiError(409, 'ACCURACY_NOT_RUNNING', 'Start an accuracy test before capturing a point');
    }
    const target = this.accuracyTargets[this.accuracy.completed_points];
    if (!target) throw new ApiError(409, 'NO_ACCURACY_TARGET', 'All configured accuracy targets are already complete');
    const requestedId = safeText(body.target_id ?? body.targetId, target.target_id, 100);
    if (requestedId !== target.target_id) {
      throw new ApiError(409, 'TARGET_ORDER_MISMATCH', `Expected target ${target.target_id}, received ${requestedId}`);
    }
    const viewport = accuracyViewport(body.viewport);
    if (!viewportMatches(this.accuracyOptions.viewport, viewport)) {
      this._recordAccuracyEvent('accuracy_viewport_changed', {
        test_id: this.accuracy.test_id,
        expected: this.accuracyOptions.viewport,
        actual: viewport,
      });
      this._cancelAccuracy('viewport_changed');
      throw new ApiError(409, 'VIEWPORT_CHANGED', 'Fullscreen or viewport dimensions changed; this accuracy attempt is invalid and was cancelled');
    }

    const testId = this.accuracy.test_id;
    const settleMs = this.accuracyOptions.settle_ms;
    const captureMs = this.accuracyOptions.capture_ms;
    this.accuracy.state = 'settling';
    this.accuracy.current_target = { ...target };
    this.context = {
      ...this.context,
      phase: 'accuracy_settle',
      target_id: target.target_id,
      target_x_norm: target.target_x_norm,
      target_y_norm: target.target_y_norm,
      marker: null,
    };
    this._recordAccuracyEvent('accuracy_target_shown', {
      test_id: testId,
      target,
      client_painted_at_utc: safeText(body.client_painted_at_utc, null, 80),
      client_painted_monotonic_ms: typeof body.client_painted_monotonic_ms === 'number'
        ? body.client_painted_monotonic_ms
        : null,
      settle_ms: settleMs,
      capture_ms: captureMs,
    });
    this._broadcast('status', this.status());

    try {
      await delay(settleMs);
      if (this.accuracy.test_id !== testId || this.accuracy.state !== 'settling') {
        throw new ApiError(409, 'ACCURACY_CANCELLED', 'Accuracy test was cancelled during settling');
      }

      this.context.phase = 'accuracy_capture';
      this.accuracyEngine.startPoint({
        target_id: target.target_id,
        point_index: target.point_index,
        target_x_norm: target.target_x_norm,
        target_y_norm: target.target_y_norm,
        viewport_width_px: viewport.width_px,
        viewport_height_px: viewport.height_px,
        geometry: this.accuracyOptions.geometry,
      });
      this.accuracy.state = 'capturing';
      this._recordAccuracyEvent('accuracy_capture_started', {
        test_id: testId,
        target,
        capture_ms: captureMs,
      });
      this._broadcast('status', this.status());

      await delay(captureMs);
      if (this.accuracy.test_id !== testId || this.accuracy.state !== 'capturing') {
        throw new ApiError(409, 'ACCURACY_CANCELLED', 'Accuracy test was cancelled during capture');
      }
      const measured = this.accuracyEngine.finishPoint({ complete: true });
      const point = {
        ...measured,
        target: {
          x: target.target_x_norm,
          y: target.target_y_norm,
        },
        role: target.role,
        block: target.block,
      };
      this.accuracyPointResults.push(point);
      this.accuracy.completed_points = this.accuracyPointResults.length;
      this.accuracy.current_target = null;
      this.accuracy.state = 'running';
      this.context = {
        ...this.context,
        phase: 'accuracy_transition',
        target_id: null,
        target_x_norm: null,
        target_y_norm: null,
        marker: null,
      };
      const { sample_cloud_norm: _sampleCloud, ...eventPoint } = point;
      this._recordAccuracyEvent('accuracy_point_result', {
        test_id: testId,
        point: eventPoint,
      });
      this._broadcast('status', this.status());
      return {
        point,
        accuracy: { ...this.accuracy },
        next_target: this.accuracyTargets[this.accuracy.completed_points] ?? null,
      };
    } catch (error) {
      if (this.accuracyEngine?.snapshot()?.point_active) {
        try { this.accuracyEngine.cancelPoint(error.message || 'point_failed'); } catch {}
      }
      if (
        !(error instanceof ApiError && error.code === 'ACCURACY_CANCELLED')
        && ['running', 'settling', 'capturing', 'finishing'].includes(this.accuracy.state)
      ) {
        this.accuracy.last_error = error.message;
        this._recordAccuracyEvent('accuracy_point_failed', {
          test_id: testId,
          target,
          error: error.message,
        });
        this._cancelAccuracy('point_failed');
      }
      throw error;
    }
  }

  async accuracyFinish(body = {}) {
    this._requireExpectedSession(body);
    if (this.accuracy.state !== 'running' || !this.accuracyEngine || !this.recorder) {
      throw new ApiError(409, 'ACCURACY_NOT_RUNNING', 'There is no accuracy test ready to finish');
    }
    if (this.accuracy.completed_points !== this.accuracyTargets.length) {
      throw new ApiError(
        409,
        'ACCURACY_INCOMPLETE',
        `Completed ${this.accuracy.completed_points} of ${this.accuracyTargets.length} accuracy targets`,
      );
    }
    this.accuracy.state = 'finishing';
    this._broadcast('status', this.status());

    const testId = this.accuracy.test_id;
    const recorder = this.recorder;
    const endedAtUtc = new Date().toISOString();
    const scoredPoints = this.accuracyPointResults.filter((point) => point.role === 'scored');
    const summary = aggregateAccuracyTest(scoredPoints, {
      expected_point_count: scoredPoints.length,
      criteria: this.accuracyOptions.criteria,
      drift_points: this.accuracyPointResults,
      test_id: testId,
      started_at_utc: this.accuracyOptions.started_at_utc,
    });
    summary.protocol_point_counts = {
      total: this.accuracyPointResults.length,
      scored: scoredPoints.length,
      center_anchors: this.accuracyPointResults.length - scoredPoints.length,
    };
    const report = {
      schema_version: 1,
      report_type: 'et5_accuracy_precision_test',
      experimental_nonvalidated_pipeline: true,
      test_id: testId,
      protocol: this.accuracyOptions.protocol,
      mode: this.accuracyOptions.mode,
      started_at_utc: this.accuracyOptions.started_at_utc,
      ended_at_utc: endedAtUtc,
      sequence_seed: this.accuracyOptions.sequence_seed,
      calibration_profile: this.accuracyOptions.profile,
      viewport: this.accuracyOptions.viewport,
      geometry: this.accuracyOptions.geometry,
      timings: {
        settle_ms: this.accuracyOptions.settle_ms,
        capture_ms: this.accuracyOptions.capture_ms,
        warmup_ms: this.accuracyOptions.warmup_ms ?? 0,
      },
      target_order: this.accuracyTargets,
      summary,
      points: this.accuracyPointResults,
      interpretation: {
        local_criteria_only: true,
        manufacturer_certification: false,
        automatic_gaze_correction_applied: false,
        note: 'Failed criteria require setup review, recalibration, and an independent retest. Raw gaze is never snapped to targets.',
      },
      raw_session: {
        id: recorder.id,
        samples: 'samples.jsonl / samples.csv rows tagged with accuracy phase and target_id',
        events: 'events.jsonl',
      },
    };
    const fileName = `accuracy-test_${testId}.json`;
    const artifact = await recorder.writeJsonArtifact(fileName, report);
    if (
      this.accuracy.test_id !== testId
      || this.accuracy.state !== 'finishing'
      || this.recorder !== recorder
    ) {
      throw new ApiError(
        409,
        'ACCURACY_CANCELLED_DURING_FINISH',
        'The accuracy test was cancelled while its report was being persisted; cancellation remains authoritative',
      );
    }
    this._recordAccuracyEvent('accuracy_test_summary', {
      test_id: testId,
      summary,
      artifact,
    });
    this.latestAccuracyReport = report;
    this.accuracy = {
      ...this.accuracy,
      state: 'complete',
      current_target: null,
      last_error: null,
      report_file: fileName,
      ended_at_utc: endedAtUtc,
      outcome: summary.diagnostic_outcome ?? null,
    };
    this._restoreContextAfterAccuracy();
    this._broadcast('status', this.status());
    return { report, artifact, accuracy: { ...this.accuracy } };
  }

  accuracyCancel(body = {}) {
    this._requireExpectedSession(body);
    if (!['running', 'settling', 'capturing', 'finishing'].includes(this.accuracy.state)) {
      throw new ApiError(409, 'ACCURACY_NOT_ACTIVE', 'There is no active accuracy test to cancel');
    }
    const reason = safeText(body.reason, 'operator_cancelled', 200);
    return this._cancelAccuracy(reason);
  }

  async listCalibrationProfiles() {
    const entries = await readdir(this.profilesRoot, { withFileTypes: true });
    const profiles = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      try {
        const metadata = JSON.parse(await readFile(path.join(this.profilesRoot, entry.name), 'utf8'));
        profiles.push(metadata);
      } catch {}
    }
    profiles.sort((a, b) => String(b.created_at_utc).localeCompare(String(a.created_at_utc)));
    return profiles;
  }

  async shutdown(reason = 'server_shutdown') {
    if (this.shuttingDown) return;
    this.shuttingDown = true;
    this.state = 'stopping';
    clearTimeout(this.reconnectTimer);
    clearInterval(this.statusTimer);
    if (this.recorder) {
      try { await this.stopSession({ complete: false, reason }); } catch (error) {
        console.error('[server] failed to finalize active session:', error);
      }
    }
    try { await this.daemon?.close(reason); } catch {}
    for (const response of this.sseClients) response.end();
    this.sseClients.clear();
    if (this.httpServer?.listening) {
      await new Promise((resolve) => this.httpServer.close(resolve));
    }
    this.state = 'stopped';
  }

  _handleSample(sample) {
    const clock = captureHostClock();
    this.lastSampleAtUtc = clock.host_time_utc;
    this.currentConnectionSamples += 1;
    const derived = deriveSampleFields(sample, this.streamFrameState);
    this.streamStats.samples_received += 1;
    this.streamStats.last_frame_counter = sample.frame_counter ?? this.streamStats.last_frame_counter;
    this.streamStats.dropped_frames += derived.dropped_frames ?? 0;
    if (derived.duplicate_frame) this.streamStats.duplicate_frames += 1;
    if (derived.frame_reset || derived.timestamp_reset) this.streamStats.resets += 1;
    this.sampleTimes.push(clock.host_monotonic_ms);
    const cutoff = clock.host_monotonic_ms - 3_000;
    while (this.sampleTimes.length && this.sampleTimes[0] < cutoff) this.sampleTimes.shift();
    if (this.sampleTimes.length >= 2) {
      const elapsed = this.sampleTimes.at(-1) - this.sampleTimes[0];
      this.streamStats.rate_hz = elapsed > 0 ? ((this.sampleTimes.length - 1) * 1_000) / elapsed : 0;
    }

    if (this.accuracy.state === 'capturing' && this.accuracyEngine) {
      this.accuracyEngine.ingest(sample, clock, derived);
    }
    const result = this.recorder?.recordSample(sample, this.context, clock);
    if (this.context.marker && (!this.recorder || result?.accepted)) this.context.marker = null;

    if (clock.host_monotonic_ms - this.lastSseSampleMs >= SSE_SAMPLE_INTERVAL_MS) {
      this.lastSseSampleMs = clock.host_monotonic_ms;
      this._broadcast('sample', {
        ...clock,
        sample,
        derived,
        context: { ...this.context },
      });
    }
  }

  _handleDaemonDisconnect(client, details) {
    if (this.daemon !== client) return;
    this.lastDaemonError = details.reason || `WebSocket closed (code ${details.code ?? 'unknown'})`;
    this._notify('warning', `Eye-tracker daemon disconnected: ${this.lastDaemonError}`, 'DAEMON_DISCONNECTED');
    this.streamFrameState = createFrameState();
    this.sampleTimes.length = 0;
    this.streamStats.rate_hz = 0;
    if (['running', 'settling', 'capturing', 'finishing'].includes(this.accuracy.state)) {
      this._cancelAccuracy('daemon_disconnected');
    }
    if (this.recorder) {
      this.recorder.recordEvent('daemon_disconnected', details, captureHostClock(), this.context);
      void this.stopSession({ complete: false, reason: 'daemon_disconnected' });
    }
    if (!details.manual) this._scheduleReconnect();
  }

  _scheduleReconnect() {
    if (this.shuttingDown || this.reconnectTimer) return;
    this.reconnectAttempt += 1;
    const delay = Math.min(15_000, 500 * (2 ** Math.min(this.reconnectAttempt - 1, 5)));
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connectDaemon().catch(() => undefined);
    }, delay);
    this.reconnectTimer.unref?.();
  }

  _requireDaemon() {
    if (!this.daemon?.connected) throw new ApiError(409, 'DAEMON_DISCONNECTED', 'Eye-tracker daemon is not connected');
  }

  _requireExpectedSession(body = {}) {
    const expectedSessionId = safeText(
      body.expected_session_id ?? body.expectedSessionId,
      null,
      100,
    );
    if (!expectedSessionId) return null;
    const activeSessionId = this.recorder?.id ?? null;
    if (!activeSessionId || activeSessionId !== expectedSessionId) {
      throw new ApiError(
        409,
        'SESSION_OWNERSHIP_MISMATCH',
        'This request does not own the active recording session',
      );
    }
    return expectedSessionId;
  }

  _recordCalibrationEvent(type, payload) {
    return this.recorder?.recordEvent(type, payload, captureHostClock(), this.context) ?? null;
  }

  _recordAccuracyEvent(type, payload) {
    return this.recorder?.recordEvent(type, payload, captureHostClock(), this.context) ?? null;
  }

  _cancelAccuracy(reason) {
    if (this.accuracyEngine?.snapshot()?.point_active) {
      try { this.accuracyEngine.cancelPoint(reason); } catch {}
    }
    const wasActive = ['running', 'settling', 'capturing', 'finishing'].includes(this.accuracy.state);
    if (wasActive) {
      this._recordAccuracyEvent('accuracy_test_cancelled', {
        test_id: this.accuracy.test_id,
        reason,
        completed_points: this.accuracyPointResults.length,
        expected_points: this.accuracyTargets.length,
      });
    }
    this.accuracy = {
      ...this.accuracy,
      state: 'cancelled',
      current_target: null,
      completed_points: this.accuracyPointResults.length,
      last_error: reason,
      ended_at_utc: new Date().toISOString(),
    };
    this._restoreContextAfterAccuracy();
    this._broadcast('status', this.status());
    return { ...this.accuracy };
  }

  _restoreContextAfterAccuracy() {
    this.context = this.preAccuracyContext
      ? { ...this.preAccuracyContext, target_id: null, target_x_norm: null, target_y_norm: null, marker: null }
      : {
          phase: this.recorder ? 'recording' : 'idle',
          trial_id: null,
          target_id: null,
          target_x_norm: null,
          target_y_norm: null,
          marker: null,
        };
    this.preAccuracyContext = null;
  }

  _restoreContextAfterCalibration() {
    this.context = this.preCalibrationContext
      ? { ...this.preCalibrationContext, target_id: null, target_x_norm: null, target_y_norm: null }
      : {
          phase: this.recorder ? 'recording' : 'idle',
          trial_id: null,
          target_id: null,
          target_x_norm: null,
          target_y_norm: null,
          marker: null,
        };
    this.preCalibrationContext = null;
  }

  async _saveProfile(blobInput, details) {
    const blob = Buffer.from(blobInput);
    const digest = sha256(blob);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeName = String(details.name).replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 64) || 'calibration';
    const id = `${stamp}_${safeName}_${digest.slice(0, 12)}`;
    const binaryPath = path.join(this.profilesRoot, `${id}.bin`);
    const metadataPath = path.join(this.profilesRoot, `${id}.json`);
    const metadata = {
      version: 1,
      id,
      name: details.name,
      participant_id: details.participantId,
      created_at_utc: new Date().toISOString(),
      size_bytes: blob.byteLength,
      sha256: digest,
      point_count: details.pointCount,
      display_area: clone(this.lastDisplayArea),
      daemon_url: this.daemonUrl,
      applied_automatically: false,
    };
    await writeFile(`${binaryPath}.partial`, blob, { flag: 'wx' });
    await writeFile(`${metadataPath}.partial`, `${JSON.stringify(metadata, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' });
    await rename(`${binaryPath}.partial`, binaryPath);
    await rename(`${metadataPath}.partial`, metadataPath);
    return metadata;
  }

  async _loadProfile(profileId) {
    const id = safeProfileId(profileId);
    try {
      const [metadataText, blob] = await Promise.all([
        readFile(path.join(this.profilesRoot, `${id}.json`), 'utf8'),
        readFile(path.join(this.profilesRoot, `${id}.bin`)),
      ]);
      const metadata = JSON.parse(metadataText);
      if (metadata.sha256 !== sha256(blob)) {
        throw new ApiError(409, 'PROFILE_CHECKSUM_MISMATCH', 'Calibration profile checksum does not match its metadata');
      }
      return { metadata, blob };
    } catch (error) {
      if (error instanceof ApiError) throw error;
      if (error.code === 'ENOENT') throw new ApiError(404, 'PROFILE_NOT_FOUND', `Calibration profile ${id} was not found`);
      throw error;
    }
  }

  _notify(level, message, code = null) {
    this._broadcast('notification', {
      level,
      message,
      code,
      at_utc: new Date().toISOString(),
    });
  }

  _broadcast(event, data) {
    for (const response of this.sseClients) {
      try { sseWrite(response, event, data); } catch { this.sseClients.delete(response); }
    }
  }

  async _handleHttp(request, response) {
    const requestUrl = new URL(request.url, `http://${LOOPBACK_HOST}:${this.port}`);
    const route = requestUrl.pathname;
    if (route.startsWith('/api/')) {
      await this._handleApi(request, response, route);
      return;
    }
    await this._serveStatic(response, route);
  }

  async _handleApi(request, response, route) {
    if (request.method === 'GET' && route === '/api/health') {
      sendJson(response, 200, {
        ok: true,
        state: this.state === 'ready' ? 'ready' : this.state,
        daemon_connected: this.daemon?.connected ?? false,
        session_active: this.recorder != null,
        sample_received: this.currentConnectionSamples > 0,
        sample_fresh: this.lastSampleAtUtc != null
          && Date.now() - Date.parse(this.lastSampleAtUtc) <= 3_000,
        samples_received: this.streamStats.samples_received,
        connection_samples_received: this.currentConnectionSamples,
        last_sample_at_utc: this.lastSampleAtUtc,
      });
      return;
    }
    if (request.method === 'GET' && route === '/api/status') {
      sendJson(response, 200, { ok: true, status: this.status() });
      return;
    }
    if (request.method === 'GET' && route === '/api/stream') {
      response.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      response.write('retry: 1000\n\n');
      this.sseClients.add(response);
      sseWrite(response, 'status', this.status());
      request.once('close', () => this.sseClients.delete(response));
      return;
    }
    if (request.method === 'GET' && route === '/api/calibration/profiles') {
      sendJson(response, 200, { ok: true, profiles: await this.listCalibrationProfiles() });
      return;
    }
    if (request.method === 'GET' && route === '/api/accuracy/latest') {
      sendJson(response, 200, { ok: true, report: this.latestAccuracyReport });
      return;
    }
    if (request.method !== 'POST') {
      throw new ApiError(405, 'METHOD_NOT_ALLOWED', `Method ${request.method} is not allowed for ${route}`);
    }

    requireLocalOrigin(request);
    const body = await readJson(request);
    if (route === '/api/connect') {
      const status = await this.connectDaemon({ force: false });
      sendJson(response, 200, { ok: true, status });
    } else if (route === '/api/session/start') {
      const session = await this.startSession(body);
      sendJson(response, 201, { ok: true, session, status: this.status() });
    } else if (route === '/api/session/stop') {
      const session = await this.stopSession({
        complete: true,
        reason: body.reason ?? 'user_stop',
        expectedSessionId: body.expected_session_id ?? body.expectedSessionId,
      });
      sendJson(response, 200, { ok: true, session, status: this.status() });
    } else if (route === '/api/event') {
      sendJson(response, 201, { ok: true, event: this.recordUserEvent(body) });
    } else if (route === '/api/context') {
      sendJson(response, 200, { ok: true, context: this.updateContext(body) });
    } else if (route === '/api/calibration/start') {
      sendJson(response, 200, { ok: true, calibration: await this.calibrationStart(body), status: this.status() });
    } else if (route === '/api/calibration/point') {
      sendJson(response, 200, { ok: true, calibration: await this.calibrationPoint(body), status: this.status() });
    } else if (route === '/api/calibration/finish') {
      sendJson(response, 201, { ok: true, profile: await this.calibrationFinish(body), status: this.status() });
    } else if (route === '/api/calibration/cancel') {
      sendJson(response, 200, { ok: true, calibration: await this.calibrationCancel(body), status: this.status() });
    } else if (route === '/api/calibration/apply') {
      sendJson(response, 200, { ok: true, profile: await this.calibrationApply(body), status: this.status() });
    } else if (route === '/api/accuracy/start') {
      sendJson(response, 201, { ok: true, accuracy: await this.accuracyStart(body), status: this.status() });
    } else if (route === '/api/accuracy/point') {
      sendJson(response, 200, { ok: true, ...(await this.accuracyPoint(body)), status: this.status() });
    } else if (route === '/api/accuracy/finish') {
      sendJson(response, 201, { ok: true, ...(await this.accuracyFinish(body)), status: this.status() });
    } else if (route === '/api/accuracy/cancel') {
      sendJson(response, 200, { ok: true, accuracy: this.accuracyCancel(body), status: this.status() });
    } else {
      throw new ApiError(404, 'API_NOT_FOUND', `Unknown API route ${route}`);
    }
  }

  async _serveStatic(response, pathname) {
    let decoded;
    try { decoded = decodeURIComponent(pathname); } catch { throw new ApiError(400, 'INVALID_PATH', 'Invalid URL path'); }
    const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
    let filePath = path.resolve(this.webRoot, relative);
    const rootPrefix = `${this.webRoot}${path.sep}`;
    if (filePath !== this.webRoot && !filePath.startsWith(rootPrefix)) {
      throw new ApiError(403, 'PATH_FORBIDDEN', 'Static path escapes the web root');
    }
    try {
      const info = await stat(filePath);
      if (info.isDirectory()) filePath = path.join(filePath, 'index.html');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      filePath = path.join(this.webRoot, 'index.html');
    }
    const info = await stat(filePath).catch(() => null);
    if (!info?.isFile()) throw new ApiError(404, 'FILE_NOT_FOUND', 'Web application is not built');
    response.writeHead(200, {
      'Content-Type': MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': info.size,
      'Cache-Control': path.basename(filePath) === 'index.html' ? 'no-cache' : 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    createReadStream(filePath).pipe(response);
  }

  _handleHttpError(response, error) {
    if (response.headersSent) {
      response.destroy(error);
      return;
    }
    const status = error.status ?? 500;
    const code = error.code ?? 'INTERNAL_ERROR';
    if (status >= 500) console.error('[server]', error);
    sendJson(response, status, { ok: false, error: { code, message: error.message || 'Internal server error' } });
  }
}

function parseArguments(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const value = argv[index + 1];
    if (argument === '--port') {
      options.port = Number(value);
      index += 1;
    } else if (argument === '--recordings') {
      options.recordingsRoot = value;
      index += 1;
    } else if (argument === '--web-root') {
      options.webRoot = value;
      index += 1;
    } else if (argument === '--daemon-url') {
      options.daemonUrl = value;
      index += 1;
    } else if (argument === '--device-serial') {
      options.deviceSerial = value;
      index += 1;
    } else if (argument === '--daemon-revision') {
      options.daemonRevision = value;
      index += 1;
    } else if (argument === '--help' || argument === '-h') {
      options.help = true;
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }
  if (options.port != null && (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535)) {
    throw new Error('--port must be an integer from 1 to 65535');
  }
  if (options.deviceSerial != null && !/^[A-Za-z0-9._-]{1,128}$/.test(options.deviceSerial)) {
    throw new Error('--device-serial must contain only letters, digits, dot, underscore, or hyphen');
  }
  if (options.daemonRevision != null && !/^[a-f0-9]{40}$/.test(options.daemonRevision)) {
    throw new Error('--daemon-revision must be a 40-character lowercase Git commit');
  }
  return options;
}

export async function startServer(options = {}) {
  const service = new RecorderService(options);
  await service.start();
  return service;
}

async function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    console.log('Usage: node server/server.mjs [--port 5174] [--recordings PATH] [--web-root PATH] [--daemon-url ws://127.0.0.1:7081] [--device-serial SERIAL] [--daemon-revision COMMIT]');
    return;
  }
  const service = await startServer(options);
  console.log(`[server] ET5 Research Recorder: http://${LOOPBACK_HOST}:${service.port}`);
  console.log(`[server] Recordings: ${service.recordingsRoot}`);
  let stopping = false;
  const stop = async (signal) => {
    if (stopping) return;
    stopping = true;
    console.log(`[server] ${signal}; finalizing...`);
    await service.shutdown(`signal_${signal.toLowerCase()}`);
  };
  process.on('SIGINT', () => void stop('SIGINT'));
  process.on('SIGTERM', () => void stop('SIGTERM'));
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : null;
if (invokedPath === import.meta.url) {
  main().catch((error) => {
    console.error('[server] fatal:', error);
    process.exitCode = 1;
  });
}
