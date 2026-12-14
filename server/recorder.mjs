import { EventEmitter } from 'node:events';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  EXPORT_SCHEMA_VERSION,
  createFrameState,
  csvHeader,
  csvRow,
  deriveSampleFields,
  flattenSample,
} from './protocol.mjs';

const DEFAULT_MAX_QUEUED_BYTES = 8 * 1024 * 1024;
const METADATA_CHECKPOINT_MS = 5_000;

function safeFragment(value, fallback) {
  const normalized = String(value ?? '')
    .normalize('NFKC')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 64);
  return normalized || fallback;
}

export function captureHostClock() {
  const hostEpochMs = Date.now();
  return {
    host_time_utc: new Date(hostEpochMs).toISOString(),
    host_epoch_ms: hostEpochMs,
    host_monotonic_ms: performance.now(),
  };
}

function jsonSafe(value, fallback = null) {
  if (value == null) return value;
  try {
    return JSON.parse(JSON.stringify(value));
  } catch {
    return fallback;
  }
}

function endStream(stream) {
  return new Promise((resolve, reject) => {
    stream.once('error', reject);
    stream.end(resolve);
  });
}

async function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.once('error', reject);
    stream.once('end', () => resolve(hash.digest('hex')));
  });
}

function initialQuality() {
  return {
    samples_recorded: 0,
    events_recorded: 0,
    left_valid_samples: 0,
    right_valid_samples: 0,
    binocular_valid_samples: 0,
    gaze_out_of_bounds_samples: 0,
    dropped_frames: 0,
    duplicate_frames: 0,
    frame_resets: 0,
    timestamp_resets: 0,
    max_queued_bytes: 0,
    backpressure_overrun: false,
    first_device_timestamp_us: null,
    last_device_timestamp_us: null,
    estimated_device_sample_rate_hz: null,
  };
}

/**
 * Incremental, recoverable session recorder. Partial files are valid JSONL/CSV
 * throughout acquisition and are renamed only after all streams flush.
 */
export class ResearchRecorder extends EventEmitter {
  static async start(options = {}) {
    const recorder = new ResearchRecorder(options);
    await recorder._open();
    return recorder;
  }

  constructor(options = {}) {
    super();
    this.outputRoot = path.resolve(options.outputRoot ?? path.join(process.cwd(), 'recordings'));
    this.participantId = safeFragment(options.participantId, 'participant');
    this.sessionLabel = safeFragment(options.sessionLabel, 'session');
    this.maxQueuedBytes = options.maxQueuedBytes ?? DEFAULT_MAX_QUEUED_BYTES;
    this.appVersion = options.appVersion ?? '0.5.0';
    this.extraMetadata = jsonSafe(options.metadata ?? {}, {});
    this.displayArea = jsonSafe(options.displayArea ?? null);
    this.daemonUrl = options.daemonUrl ?? 'ws://127.0.0.1:7081';
    this.deviceSerial = options.deviceSerial ? String(options.deviceSerial).trim() : null;
    this.daemonRevision = options.daemonRevision ? String(options.daemonRevision).trim() : null;

    this.id = randomUUID();
    this.state = 'new';
    this.directory = null;
    this.startedAtUtc = null;
    this.endedAtUtc = null;
    this.sampleIndex = 0;
    this.segmentId = 1;
    this.frameState = createFrameState();
    this.quality = initialQuality();
    this.fatalReason = null;
    this.artifacts = [];

    this._jsonlStream = null;
    this._csvStream = null;
    this._eventsStream = null;
    this._checkpointTimer = null;
    this._checkpointPromise = Promise.resolve();
    this._artifactPromises = new Set();
    this._artifactNames = new Set();
  }

  async _open() {
    if (this.state !== 'new') throw new Error(`Cannot open recorder in state ${this.state}`);
    await mkdir(this.outputRoot, { recursive: true });

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const directoryName = `${stamp}_${this.participantId}_${this.sessionLabel}_${this.id.slice(0, 8)}`;
    this.directory = path.join(this.outputRoot, directoryName);
    await mkdir(this.directory, { recursive: false });

    this.paths = {
      samplesJsonlPartial: path.join(this.directory, 'samples.jsonl.partial'),
      samplesCsvPartial: path.join(this.directory, 'samples.csv.partial'),
      eventsPartial: path.join(this.directory, 'events.jsonl.partial'),
      metadataPartial: path.join(this.directory, 'metadata.json.partial'),
    };
    this._jsonlStream = createWriteStream(this.paths.samplesJsonlPartial, {
      encoding: 'utf8',
      flags: 'wx',
      highWaterMark: 256 * 1024,
    });
    this._csvStream = createWriteStream(this.paths.samplesCsvPartial, {
      encoding: 'utf8',
      flags: 'wx',
      highWaterMark: 256 * 1024,
    });
    this._eventsStream = createWriteStream(this.paths.eventsPartial, {
      encoding: 'utf8',
      flags: 'wx',
      highWaterMark: 64 * 1024,
    });
    for (const stream of [this._jsonlStream, this._csvStream, this._eventsStream]) {
      stream.on('error', (error) => this._fatal(`File write failed: ${error.message}`));
    }

    this.startedAtUtc = new Date().toISOString();
    this.state = 'recording';
    this._csvStream.write(csvHeader());
    this.recordEvent('session_started', {
      participant_id: this.participantId,
      session_label: this.sessionLabel,
    });
    await this._checkpoint();
    this._checkpointTimer = setInterval(() => {
      this._checkpointPromise = this._checkpointPromise
        .then(() => this._checkpoint())
        .catch((error) => this._fatal(`Metadata checkpoint failed: ${error.message}`));
    }, METADATA_CHECKPOINT_MS);
    this._checkpointTimer.unref?.();
  }

  snapshot() {
    return {
      state: this.state,
      id: this.id,
      directory: this.directory,
      participant_id: this.participantId,
      session_label: this.sessionLabel,
      started_at_utc: this.startedAtUtc,
      ended_at_utc: this.endedAtUtc,
      sample_count: this.quality.samples_recorded,
      event_count: this.quality.events_recorded,
      segment_id: this.segmentId,
      fatal_reason: this.fatalReason,
      quality: { ...this.quality },
      artifacts: this.artifacts.map((artifact) => ({ ...artifact })),
    };
  }

  beginSegment(reason = 'stream_reconnected', clock = captureHostClock()) {
    if (this.state !== 'recording') return;
    this.segmentId += 1;
    this.frameState = createFrameState();
    this.recordEvent('segment_started', { segment_id: this.segmentId, reason }, clock);
  }

  recordSample(sample, context = {}, clock = captureHostClock()) {
    if (this.state !== 'recording' || this.fatalReason) {
      return { accepted: false, reason: this.fatalReason ?? `recorder_state_${this.state}` };
    }
    if (!sample || typeof sample !== 'object') throw new TypeError('sample must be an object');

    const queuedBefore = this._queuedBytes();
    if (queuedBefore > this.maxQueuedBytes) {
      this._fatal(`Recorder queue exceeded ${this.maxQueuedBytes} bytes`);
      return { accepted: false, reason: this.fatalReason };
    }

    const derived = deriveSampleFields(sample, this.frameState);
    const envelope = {
      session_id: this.id,
      segment_id: this.segmentId,
      sample_index: this.sampleIndex,
      host_time_utc: clock.host_time_utc,
      host_epoch_ms: clock.host_epoch_ms,
      host_monotonic_ms: clock.host_monotonic_ms,
      phase: context.phase ?? 'recording',
      trial_id: context.trial_id ?? null,
      target_id: context.target_id ?? null,
      target_x_norm: context.target_x_norm ?? null,
      target_y_norm: context.target_y_norm ?? null,
      marker: context.marker ?? null,
    };
    const row = flattenSample(sample, envelope, derived);

    this._jsonlStream.write(`${JSON.stringify(row)}\n`);
    this._csvStream.write(csvRow(row));
    this.sampleIndex += 1;
    this._updateQuality(sample, derived);

    const queuedAfter = this._queuedBytes();
    this.quality.max_queued_bytes = Math.max(this.quality.max_queued_bytes, queuedAfter);
    if (queuedAfter > this.maxQueuedBytes) {
      this._fatal(`Recorder queue exceeded ${this.maxQueuedBytes} bytes`);
    }

    return { accepted: true, row, derived };
  }

  recordEvent(type, payload = {}, clock = captureHostClock(), context = {}) {
    if (!['recording', 'stopping'].includes(this.state)) return null;
    const event = {
      schema_version: EXPORT_SCHEMA_VERSION,
      event_id: randomUUID(),
      session_id: this.id,
      segment_id: this.segmentId,
      host_time_utc: clock.host_time_utc,
      host_epoch_ms: clock.host_epoch_ms,
      host_monotonic_ms: clock.host_monotonic_ms,
      type: safeFragment(type, 'event'),
      context: jsonSafe(context, {}),
      payload: jsonSafe(payload, {}),
    };
    this._eventsStream.write(`${JSON.stringify(event)}\n`);
    this.quality.events_recorded += 1;
    const queued = this._queuedBytes();
    this.quality.max_queued_bytes = Math.max(this.quality.max_queued_bytes, queued);
    if (queued > this.maxQueuedBytes) this._fatal(`Recorder queue exceeded ${this.maxQueuedBytes} bytes`);
    return event;
  }

  async writeJsonArtifact(fileName, value) {
    if (this.state !== 'recording') {
      throw new Error(`Cannot write an artifact in recorder state ${this.state}`);
    }
    const name = String(fileName ?? '');
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,119}\.json$/.test(name)) {
      throw new Error('Artifact filename must be a safe JSON filename');
    }
    if (this._artifactNames.has(name)) {
      throw new Error(`Artifact already exists: ${name}`);
    }
    this._artifactNames.add(name);

    const task = (async () => {
      const contents = `${JSON.stringify(value, null, 2)}\n`;
      const finalPath = path.join(this.directory, name);
      const partialPath = `${finalPath}.partial`;
      await writeFile(partialPath, contents, { encoding: 'utf8', flag: 'wx' });
      await rename(partialPath, finalPath);
      const artifact = {
        name,
        media_type: 'application/json',
        size_bytes: Buffer.byteLength(contents),
        sha256: await sha256File(finalPath),
      };
      this.artifacts.push(artifact);
      this._checkpointPromise = this._checkpointPromise.then(() => this._checkpoint());
      await this._checkpointPromise;
      return { ...artifact };
    })();

    this._artifactPromises.add(task);
    try {
      return await task;
    } catch (error) {
      this._artifactNames.delete(name);
      throw error;
    } finally {
      this._artifactPromises.delete(task);
    }
  }

  async stop(options = {}) {
    if (this.state === 'finalized') return this.snapshot();
    if (this.state === 'stopping') {
      await this._stopPromise;
      return this.snapshot();
    }
    if (this.state !== 'recording') throw new Error(`Cannot stop recorder in state ${this.state}`);

    this.state = 'stopping';
    clearInterval(this._checkpointTimer);
    this._checkpointTimer = null;
    const complete = options.complete ?? !this.fatalReason;
    const reason = options.reason ?? (this.fatalReason ? 'recorder_fatal_error' : 'user_stop');
    this.recordEvent('session_stopped', { complete, reason, fatal_reason: this.fatalReason });

    this._stopPromise = this._finalize({ complete, reason });
    await this._stopPromise;
    return this.snapshot();
  }

  async _finalize({ complete, reason }) {
    await this._checkpointPromise.catch(() => undefined);
    await Promise.all([...this._artifactPromises]);
    await Promise.all([
      endStream(this._jsonlStream),
      endStream(this._csvStream),
      endStream(this._eventsStream),
    ]);

    const finalPaths = {
      samplesJsonl: path.join(this.directory, 'samples.jsonl'),
      samplesCsv: path.join(this.directory, 'samples.csv'),
      events: path.join(this.directory, 'events.jsonl'),
      metadata: path.join(this.directory, 'metadata.json'),
      checksums: path.join(this.directory, 'checksums.sha256'),
    };
    await rename(this.paths.samplesJsonlPartial, finalPaths.samplesJsonl);
    await rename(this.paths.samplesCsvPartial, finalPaths.samplesCsv);
    await rename(this.paths.eventsPartial, finalPaths.events);

    this.endedAtUtc = new Date().toISOString();
    this.state = 'finalized';
    this._finishRateEstimate();
    const metadata = this._metadata({ complete, reason });
    await writeFile(this.paths.metadataPartial, `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');
    await rename(this.paths.metadataPartial, finalPaths.metadata);

    const checksumTargets = [
      ['samples.jsonl', finalPaths.samplesJsonl],
      ['samples.csv', finalPaths.samplesCsv],
      ['events.jsonl', finalPaths.events],
      ['metadata.json', finalPaths.metadata],
      ...this.artifacts.map((artifact) => [artifact.name, path.join(this.directory, artifact.name)]),
    ];
    const checksumLines = [];
    for (const [name, filePath] of checksumTargets) {
      checksumLines.push(`${await sha256File(filePath)}  ${name}`);
    }
    const checksumPartial = `${finalPaths.checksums}.partial`;
    await writeFile(checksumPartial, `${checksumLines.join('\n')}\n`, 'utf8');
    await rename(checksumPartial, finalPaths.checksums);
    this.finalPaths = finalPaths;
  }

  _updateQuality(sample, derived) {
    const quality = this.quality;
    quality.samples_recorded += 1;
    if (derived.left_valid_derived === true) quality.left_valid_samples += 1;
    if (derived.right_valid_derived === true) quality.right_valid_samples += 1;
    if (derived.binocular_valid_derived === true) quality.binocular_valid_samples += 1;
    if (derived.gaze_2d_in_bounds === false) quality.gaze_out_of_bounds_samples += 1;
    const dropped = derived.dropped_frames;
    if (typeof dropped === 'number' && Number.isFinite(dropped) && dropped > 0) {
      quality.dropped_frames += Math.floor(dropped);
    }
    if (derived.duplicate_frame) quality.duplicate_frames += 1;
    if (derived.frame_reset) quality.frame_resets += 1;
    if (derived.timestamp_reset) quality.timestamp_resets += 1;
    if (typeof sample.timestamp_us === 'number' && Number.isFinite(sample.timestamp_us)) {
      quality.first_device_timestamp_us ??= sample.timestamp_us;
      quality.last_device_timestamp_us = sample.timestamp_us;
    }
  }

  _finishRateEstimate() {
    const quality = this.quality;
    const durationUs = quality.first_device_timestamp_us != null && quality.last_device_timestamp_us != null
      ? quality.last_device_timestamp_us - quality.first_device_timestamp_us
      : 0;
    if (durationUs > 0 && quality.samples_recorded > 1) {
      quality.estimated_device_sample_rate_hz =
        ((quality.samples_recorded - 1) * 1_000_000) / durationUs;
    }
  }

  _queuedBytes() {
    return [this._jsonlStream, this._csvStream, this._eventsStream]
      .reduce((sum, stream) => sum + (stream?.writableLength ?? 0), 0);
  }

  _fatal(reason) {
    if (this.fatalReason) return;
    this.fatalReason = reason;
    this.quality.backpressure_overrun = reason.includes('queue exceeded');
    this.emit('fatal', new Error(reason));
  }

  _metadata(finalization = null) {
    return {
      schema_version: EXPORT_SCHEMA_VERSION,
      application: {
        name: 'ET5 Research Recorder',
        version: this.appVersion,
        node: process.version,
        platform: process.platform,
        architecture: process.arch,
      },
      session: {
        id: this.id,
        participant_id: this.participantId,
        label: this.sessionLabel,
        state: this.state,
        started_at_utc: this.startedAtUtc,
        ended_at_utc: this.endedAtUtc,
        finalization,
      },
      tracker: {
        model: 'Tobii Eye Tracker 5',
        configured_serial_number: this.deviceSerial,
        identification_source: this.deviceSerial ? 'local_device_configuration' : null,
        daemon_url: this.daemonUrl,
        tobiifree_revision: this.daemonRevision,
        usb_vid_pid: '2104:0313',
        display_area: this.displayArea,
      },
      quality: { ...this.quality },
      extra: this.extraMetadata,
      files: {
        canonical_samples: 'samples.jsonl',
        tabular_samples: 'samples.csv',
        events: 'events.jsonl',
        checksums: 'checksums.sha256',
        artifacts: this.artifacts.map((artifact) => ({
          name: artifact.name,
          media_type: artifact.media_type,
          size_bytes: artifact.size_bytes,
          sha256: artifact.sha256,
        })),
      },
    };
  }

  async _checkpoint() {
    if (!this.directory || this.state === 'finalized') return;
    const temporary = `${this.paths.metadataPartial}.tmp`;
    await writeFile(temporary, `${JSON.stringify(this._metadata({ complete: false, reason: 'in_progress' }), null, 2)}\n`, 'utf8');
    try {
      await rename(temporary, this.paths.metadataPartial);
    } catch {
      // Some Windows filesystems refuse replacement by rename. A direct write
      // still leaves a valid recovery file, which is more important here.
      const contents = await readFile(temporary);
      await writeFile(this.paths.metadataPartial, contents);
      await unlink(temporary).catch(() => undefined);
    }
  }
}
