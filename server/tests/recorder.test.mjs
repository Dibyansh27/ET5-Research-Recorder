import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { ResearchRecorder } from '../recorder.mjs';

function sample(frame, timestamp) {
  return {
    present_mask: 0x003f_ffff,
    timestamp_us: timestamp,
    frame_counter: frame,
    validity_L: 0,
    validity_R: 0,
    pupil_diameter_L_mm: 3.1,
    pupil_diameter_R_mm: 3.3,
    gaze_point_2d_norm: { x: 0.4, y: 0.6 },
    gaze_point_2d_unfiltered: { x: 0.41, y: 0.59 },
    gaze_point_2d_L_norm: { x: 0.39, y: 0.6 },
    gaze_point_2d_R_norm: { x: 0.41, y: 0.6 },
    gaze_point_3d_L_mm: { x: -10, y: 100, z: 0 },
    gaze_point_3d_R_mm: { x: -8, y: 101, z: 0 },
    eye_origin_L_mm: { x: -32, y: 5, z: 600 },
    eye_origin_R_mm: { x: 32, y: 5, z: 600 },
    eye_origin_raw_L_mm: { x: -33, y: 5, z: 599 },
    eye_origin_raw_R_mm: { x: 33, y: 5, z: 599 },
    eye_origin_L_display_mm: { x: -32, y: 5, z: 610 },
    eye_origin_R_display_mm: { x: 32, y: 5, z: 610 },
    trackbox_eye_pos_L: { x: 0.4, y: 0.5, z: 0.6 },
    trackbox_eye_pos_R: { x: 0.41, y: 0.5, z: 0.6 },
    trackbox_eye_pos_L_display: { x: 0.1, y: 0.2, z: 0.3 },
    trackbox_eye_pos_R_display: { x: 0.11, y: 0.2, z: 0.3 },
  };
}

test('streams recoverable partial files, finalizes them, and writes checksums', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'et5-recorder-test-'));
  t.after(() => rm(root, { recursive: true, force: true }));

  const recorder = await ResearchRecorder.start({
    outputRoot: root,
    participantId: 'P-001',
    sessionLabel: 'baseline',
    deviceSerial: 'DEVICE-SERIAL',
    daemonRevision: 'd303e47fa1a6cac452eedd157d3efb0dd08e3732',
    displayArea: {
      tl: { x: -300, y: 200, z: 0 },
      tr: { x: 300, y: 200, z: 0 },
      bl: { x: -300, y: -140, z: 0 },
    },
  });
  recorder.recordSample(sample(10, 1_000_000), { phase: 'recording', trial_id: 'trial-1' });
  recorder.recordEvent('stimulus_onset', { stimulus: 'A' });
  recorder.recordSample(sample(18, 1_060_416), {
    phase: 'recording', trial_id: 'trial-1', marker: 'stimulus-A',
  });
  const artifact = await recorder.writeJsonArtifact('accuracy-test_test-run.json', {
    protocol: 'et5-static-accuracy-v1',
    outcome: 'complete',
  });
  assert.equal(artifact.name, 'accuracy-test_test-run.json');
  assert.match(artifact.sha256, /^[a-f0-9]{64}$/);

  const partialFiles = await readdir(recorder.directory);
  assert(partialFiles.includes('samples.jsonl.partial'));
  assert(partialFiles.includes('samples.csv.partial'));
  assert(partialFiles.includes('events.jsonl.partial'));

  const result = await recorder.stop({ complete: true, reason: 'test_complete' });
  assert.equal(result.state, 'finalized');
  assert.equal(result.sample_count, 2);
  assert.equal(result.quality.dropped_frames, 1);

  const files = await readdir(recorder.directory);
  assert(files.includes('samples.jsonl'));
  assert(files.includes('samples.csv'));
  assert(files.includes('events.jsonl'));
  assert(files.includes('metadata.json'));
  assert(files.includes('checksums.sha256'));
  assert(files.includes('accuracy-test_test-run.json'));
  assert.equal(files.some((name) => name.endsWith('.partial')), false);

  const rows = (await readFile(path.join(recorder.directory, 'samples.jsonl'), 'utf8')).trim().split('\n');
  assert.equal(rows.length, 2);
  const second = JSON.parse(rows[1]);
  assert.equal(second.marker, 'stimulus-A');
  assert.equal(second.frame_delta, 8);
  assert.equal(second.dropped_frames, 1);
  assert.equal(second.interpupillary_distance_mm_derived, 64);

  const metadata = JSON.parse(await readFile(path.join(recorder.directory, 'metadata.json'), 'utf8'));
  assert.equal(metadata.session.finalization.complete, true);
  assert.equal(metadata.quality.samples_recorded, 2);
  assert.equal(metadata.tracker.configured_serial_number, 'DEVICE-SERIAL');
  assert.equal(metadata.tracker.tobiifree_revision, 'd303e47fa1a6cac452eedd157d3efb0dd08e3732');
  assert.equal(metadata.files.artifacts.length, 1);
  assert.equal(metadata.files.artifacts[0].name, 'accuracy-test_test-run.json');
  const checksums = await readFile(path.join(recorder.directory, 'checksums.sha256'), 'utf8');
  assert.match(checksums, /^[a-f0-9]{64}  samples\.jsonl/m);
  assert.match(checksums, /^[a-f0-9]{64}  metadata\.json/m);
  assert.match(checksums, /^[a-f0-9]{64}  accuracy-test_test-run\.json/m);
});
