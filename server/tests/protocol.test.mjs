import assert from 'node:assert/strict';
import test from 'node:test';

import {
  CSV_COLUMNS,
  GAZE_SAMPLE_SIZE,
  createFrameState,
  csvHeader,
  csvRow,
  decodeGazeSample,
  deriveSampleFields,
  flattenSample,
} from '../protocol.mjs';

function makeSyntheticGazeBuffer() {
  const buffer = new ArrayBuffer(GAZE_SAMPLE_SIZE);
  const view = new DataView(buffer);
  view.setUint32(0, 0x003f_ffff, true);
  view.setUint32(4, 100, true);
  view.setUint32(8, 0, true);
  view.setUint32(12, 0, true);
  view.setBigInt64(16, 1_234_567n, true);
  view.setFloat64(24, 3.2, true);
  view.setFloat64(32, 3.4, true);

  const v2 = (offset, x, y) => {
    view.setFloat64(offset, x, true);
    view.setFloat64(offset + 8, y, true);
  };
  const v3 = (offset, x, y, z) => {
    view.setFloat64(offset, x, true);
    view.setFloat64(offset + 8, y, true);
    view.setFloat64(offset + 16, z, true);
  };
  v2(40, 0.25, 0.75);
  v2(56, 0.24, 0.74);
  v2(72, 0.26, 0.76);
  v3(88, -30, 10, 600);
  v3(112, 30, 10, 600);
  v3(136, 0.4, 0.5, 0.6);
  v3(160, 0.41, 0.51, 0.61);
  v3(184, -100, 200, 0);
  v3(208, -98, 201, 0);
  v3(232, -30, 10, 610);
  v3(256, 30, 10, 610);
  v3(280, 0.1, 0.2, 0.3);
  v3(304, 0.11, 0.21, 0.31);
  v3(328, -31, 9, 599);
  v3(352, 31, 9, 599);
  v2(376, 0.251, 0.749);
  return new Uint8Array(buffer);
}

test('decodes the complete 392-byte semantic gaze layout', () => {
  const sample = decodeGazeSample(makeSyntheticGazeBuffer());
  assert.equal(sample.present_mask, 0x003f_ffff);
  assert.equal(sample.timestamp_us, 1_234_567);
  assert.equal(sample.frame_counter, 100);
  assert.equal(sample.pupil_diameter_L_mm, 3.2);
  assert.deepEqual(sample.gaze_point_2d_norm, { x: 0.25, y: 0.75 });
  assert.deepEqual(sample.eye_origin_L_mm, { x: -30, y: 10, z: 600 });
  assert.deepEqual(sample.eye_origin_raw_R_mm, { x: 31, y: 9, z: 599 });
  assert.deepEqual(sample.gaze_point_2d_unfiltered, { x: 0.251, y: 0.749 });
});

test('rejects truncated semantic samples instead of reading past the payload', () => {
  assert.throws(() => decodeGazeSample(new Uint8Array(391)), /expected at least 392/);
});

test('derives IPD, validity, frame loss, timestamp delta, and rate', () => {
  const first = decodeGazeSample(makeSyntheticGazeBuffer());
  const state = createFrameState();
  const firstDerived = deriveSampleFields(first, state);
  assert.equal(firstDerived.interpupillary_distance_mm_derived, 60);
  assert.equal(firstDerived.binocular_valid_derived, true);
  assert.equal(firstDerived.frame_delta, null);

  const second = { ...first, frame_counter: 108, timestamp_us: first.timestamp_us + 60_416 };
  const secondDerived = deriveSampleFields(second, state);
  assert.equal(secondDerived.frame_delta, 8);
  assert.equal(secondDerived.dropped_frames, 1);
  assert.equal(secondDerived.timestamp_delta_us, 60_416);
  assert(Math.abs(secondDerived.instantaneous_sample_rate_hz - 16.551906779661017) < 1e-12);
});

test('flattens every stable column and creates RFC-4180-compatible CSV', () => {
  const sample = decodeGazeSample(makeSyntheticGazeBuffer());
  const derived = deriveSampleFields(sample, createFrameState());
  const row = flattenSample(sample, {
    session_id: 'session-1',
    sample_index: 0,
    marker: 'comma, and "quote"',
  }, derived);
  assert.deepEqual(Object.keys(row), [...CSV_COLUMNS]);
  assert.equal(row.trackbox_eye_pos_R_display_z, 0.31);
  assert.equal(row.interpupillary_distance_mm_derived, 60);
  assert.equal(csvHeader().split(',').length, CSV_COLUMNS.length);
  const line = csvRow(row);
  assert.match(line, /"comma, and ""quote"""/);
  assert.equal(line.trimEnd().split(',').length > CSV_COLUMNS.length, true, 'quoted commas remain present in raw split');
});
