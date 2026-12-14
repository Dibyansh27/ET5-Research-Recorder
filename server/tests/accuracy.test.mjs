import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AccuracyTestEngine,
  aggregateAccuracyTest,
} from '../accuracy.mjs';

function close(actual, expected, tolerance = 1e-9) {
  assert.equal(typeof actual, 'number');
  assert(Math.abs(actual - expected) <= tolerance, `${actual} was not within ${tolerance} of ${expected}`);
}

function gaze(x, y, options = {}) {
  return {
    validity_L: options.validity_L ?? 0,
    validity_R: options.validity_R ?? 0,
    gaze_point_2d_norm: { x, y },
    timestamp_us: options.timestamp_us,
    frame_counter: options.frame_counter,
  };
}

function start(engine, options = {}) {
  engine.startPoint({
    target_id: options.target_id ?? 'target-1',
    target_x_norm: options.target_x_norm ?? 0.5,
    target_y_norm: options.target_y_norm ?? 0.5,
    viewport_width_px: options.viewport_width_px ?? 1_000,
    viewport_height_px: options.viewport_height_px ?? 500,
    geometry: options.geometry,
  });
}

test('perfect fixation produces zero accuracy error and zero precision', () => {
  const engine = new AccuracyTestEngine();
  start(engine);
  for (let index = 0; index < 10; index += 1) {
    engine.ingest(
      gaze(0.5, 0.5, { timestamp_us: index * 30_000 }),
      { host_monotonic_ms: index * 30 },
      { dropped_frames: 0 },
    );
  }
  const point = engine.finishPoint();

  assert.equal(point.counts.total_samples, 10);
  assert.equal(point.counts.valid_gaze_samples, 10);
  assert.equal(point.counts.binocular_valid_samples, 10);
  assert.equal(point.ratios.valid_gaze_ratio, 1);
  assert.deepEqual(point.median_gaze_norm, { x: 0.5, y: 0.5 });
  assert.deepEqual(point.bias_norm, { x: 0, y: 0 });
  assert.equal(point.accuracy.robust_median_gaze_to_target.viewport_px, 0);
  assert.equal(point.accuracy.sample_to_target.viewport_px.worst, 0);
  assert.equal(point.precision.rms_sample_to_sample.viewport_px, 0);
  assert.equal(point.precision.radial_about_median.rms_viewport_px, 0);
  close(point.timing.observed_sample_rate_hz, 100 / 3);
  assert.equal(point.timing.sample_rate_clock, 'device_timestamp_us');
});

test('known normalized offset respects viewport aspect ratio', () => {
  const engine = new AccuracyTestEngine();
  start(engine, { viewport_width_px: 1_000, viewport_height_px: 500 });
  for (let index = 0; index < 5; index += 1) {
    engine.ingest(gaze(0.6, 0.7, { timestamp_us: index * 30_000 }));
  }
  const point = engine.finishPoint();
  const expectedPx = Math.hypot(100, 100);
  const expectedFraction = expectedPx / Math.hypot(1_000, 500);

  close(point.bias_norm.x, 0.1);
  close(point.bias_norm.y, 0.2);
  close(point.accuracy.robust_median_gaze_to_target.viewport_px, expectedPx);
  close(point.accuracy.robust_median_gaze_to_target.viewport_diagonal_fraction, expectedFraction);
  close(point.accuracy.sample_to_target.viewport_px.mean, expectedPx);
  close(point.accuracy.sample_to_target.viewport_px.median, expectedPx);
  close(point.accuracy.sample_to_target.viewport_px.p95, expectedPx);
  close(point.accuracy.sample_to_target.viewport_px.worst, expectedPx);
});

test('invalid and nonfinite gaze is excluded while eye validity and frame gaps are counted', () => {
  const engine = new AccuracyTestEngine();
  start(engine);
  engine.ingest(gaze(0.5, 0.5, { validity_L: 0, validity_R: 0, timestamp_us: 0 }), {}, { dropped_frames: 0 });
  engine.ingest(gaze(0.6, 0.6, { validity_L: 1, validity_R: 1, timestamp_us: 30_000 }), {}, { dropped_frames: 2 });
  engine.ingest(gaze(Number.NaN, 0.5, { validity_L: 0, validity_R: 1, timestamp_us: 60_000 }), {}, { dropped_frames: 0 });
  engine.ingest(gaze(0.55, 0.5, { validity_L: 1, validity_R: 0, timestamp_us: 90_000 }), {}, { dropped_frames: 1 });
  const point = engine.finishPoint();

  assert.equal(point.counts.total_samples, 4);
  assert.equal(point.counts.valid_gaze_samples, 2);
  assert.equal(point.counts.invalid_gaze_samples, 2);
  assert.equal(point.counts.left_valid_samples, 2);
  assert.equal(point.counts.right_valid_samples, 2);
  assert.equal(point.counts.binocular_valid_samples, 1);
  assert.equal(point.counts.analyzed_valid_samples, 1);
  assert.equal(point.ratios.valid_gaze_ratio, 0.5);
  assert.equal(point.ratios.analyzed_binocular_ratio, 0.25);
  assert.equal(point.sample_cloud_norm.length, 1);
  assert.equal(point.integrity.frame_gap_count, 3);
  assert.equal(point.integrity.frame_gap_events, 2);
  // An invalid sample separates the two valid samples, so precision must not
  // bridge across that missing-data gap.
  assert.equal(point.precision.rms_sample_to_sample.pair_count, 0);
  assert.equal(point.precision.rms_sample_to_sample.viewport_px, null);
});

test('duplicate frames remain in raw integrity counts but cannot influence scoring or sufficiency', () => {
  const engine = new AccuracyTestEngine({
    expected_point_count: 1,
    criteria: {
      min_valid_ratio_per_point: 0,
      min_valid_samples_per_point: 3,
    },
  });
  start(engine, { viewport_width_px: 100, viewport_height_px: 100 });

  engine.ingest(gaze(0.5, 0.5, { timestamp_us: 0 }), {}, { duplicate_frame: false });
  for (let index = 1; index <= 3; index += 1) {
    engine.ingest(
      gaze(0.95, 0.95, { timestamp_us: index * 5_000 }),
      {},
      { duplicate_frame: true },
    );
  }
  engine.ingest(
    gaze(0.9, 0.9, { validity_R: 1, timestamp_us: 20_000 }),
    {},
    { duplicate_frame: false },
  );
  engine.ingest(gaze(0.5, 0.5, { timestamp_us: 30_000 }), {}, { duplicate_frame: false });

  const point = engine.finishPoint();
  const summary = engine.finishTest();

  assert.equal(point.counts.total_samples, 6);
  assert.equal(point.counts.unique_frame_samples, 3);
  assert.equal(point.counts.any_eye_valid_gaze_samples, 6);
  // Legacy point-level raw count remains readable with its original meaning.
  assert.equal(point.counts.valid_gaze_samples, 6);
  assert.equal(point.counts.binocular_valid_samples, 5);
  assert.equal(point.counts.analyzed_binocular_samples, 2);
  assert.equal(point.counts.analyzed_valid_samples, 2);
  assert.equal(point.integrity.duplicate_frame_count, 3);
  assert.deepEqual(point.sample_cloud_norm, [
    { x: 0.5, y: 0.5 },
    { x: 0.5, y: 0.5 },
  ]);
  assert.deepEqual(point.median_gaze_norm, { x: 0.5, y: 0.5 });
  assert.equal(point.accuracy.robust_median_gaze_to_target.viewport_px, 0);
  assert.equal(point.precision.rms_sample_to_sample.pair_count, 0);

  assert.deepEqual(summary.counts, {
    total_samples: 6,
    unique_frame_samples: 3,
    any_eye_valid_gaze_samples: 6,
    binocular_valid_samples: 5,
    analyzed_binocular_samples: 2,
    duplicate_frame_samples: 3,
  });
  assert.equal(summary.validity.overall_any_eye_valid_gaze_ratio, 1);
  close(summary.validity.overall_binocular_valid_ratio, 5 / 6);
  close(summary.validity.overall_analyzed_binocular_ratio, 2 / 3);
  close(summary.validity.overall_analyzed_binocular_ratio_of_received_samples, 2 / 6);
  close(summary.validity.minimum_analyzed_binocular_ratio_at_point, 2 / 3);
  assert.equal(summary.validity.minimum_analyzed_binocular_samples_at_point, 2);
  assert.equal(Object.hasOwn(summary.validity, 'overall_valid_gaze_ratio'), false);
  assert.equal(Object.hasOwn(summary.validity, 'minimum_valid_gaze_ratio_at_point'), false);
  assert.equal(
    summary.diagnostic_outcome.code,
    'insufficient_valid_data_for_local_experimental_test',
  );
});

test('RMS sample-to-sample precision does not bridge a dropped-frame gap', () => {
  const engine = new AccuracyTestEngine();
  start(engine, { viewport_width_px: 100, viewport_height_px: 100 });
  engine.ingest(gaze(0.1, 0.5, { timestamp_us: 0 }), {}, { dropped_frames: 0 });
  engine.ingest(gaze(0.9, 0.5, { timestamp_us: 60_000 }), {}, { dropped_frames: 1 });
  engine.ingest(gaze(0.91, 0.5, { timestamp_us: 90_000 }), {}, { dropped_frames: 0 });
  const point = engine.finishPoint();

  assert.equal(point.counts.analyzed_binocular_samples, 3);
  assert.equal(point.integrity.frame_gap_count, 1);
  assert.equal(point.integrity.frame_gap_events, 1);
  assert.equal(point.precision.rms_sample_to_sample.pair_count, 1);
  close(point.precision.rms_sample_to_sample.viewport_px, 1);
});

test('RMS sample-to-sample and radial-about-median precision are calculated independently', () => {
  const engine = new AccuracyTestEngine();
  start(engine, { viewport_width_px: 100, viewport_height_px: 100 });
  engine.ingest(gaze(0.4, 0.5, { timestamp_us: 0 }));
  engine.ingest(gaze(0.5, 0.5, { timestamp_us: 30_000 }));
  engine.ingest(gaze(0.6, 0.5, { timestamp_us: 60_000 }));
  const point = engine.finishPoint();

  close(point.precision.rms_sample_to_sample.viewport_px, 10);
  assert.equal(point.precision.rms_sample_to_sample.pair_count, 2);
  close(point.precision.radial_about_median.rms_viewport_px, Math.sqrt(200 / 3));
  close(point.precision.radial_about_median.median_viewport_px, 10);
  assert.equal(point.accuracy.robust_median_gaze_to_target.viewport_px, 0);
});

test('coordinate median remains robust to a large single outlier', () => {
  const engine = new AccuracyTestEngine();
  start(engine, { viewport_width_px: 1_000, viewport_height_px: 1_000 });
  for (let index = 0; index < 10; index += 1) engine.ingest(gaze(0.5, 0.5));
  engine.ingest(gaze(0.95, 0.95));
  const point = engine.finishPoint();

  assert.deepEqual(point.median_gaze_norm, { x: 0.5, y: 0.5 });
  assert.equal(point.accuracy.robust_median_gaze_to_target.viewport_px, 0);
  assert(point.accuracy.sample_to_target.viewport_px.mean > 0);
  assert(point.accuracy.sample_to_target.viewport_px.worst > 600);
});

test('physical and visual-angle metrics are null without geometry and present with valid geometry', () => {
  const withoutGeometry = new AccuracyTestEngine();
  start(withoutGeometry, { viewport_width_px: 1_000, viewport_height_px: 500 });
  withoutGeometry.ingest(gaze(0.6, 0.5));
  const unavailable = withoutGeometry.finishPoint();
  assert.equal(unavailable.physical_geometry, null);
  assert.equal(unavailable.accuracy.robust_median_gaze_to_target.physical_mm, null);
  assert.equal(unavailable.accuracy.robust_median_gaze_to_target.visual_angle_deg, null);
  assert.equal(unavailable.accuracy.sample_to_target.physical_mm, null);

  const withGeometry = new AccuracyTestEngine();
  start(withGeometry, {
    viewport_width_px: 1_000,
    viewport_height_px: 500,
    geometry: {
      screen_width_mm: 600,
      screen_height_mm: 300,
      viewing_distance_mm: 600,
    },
  });
  withGeometry.ingest(gaze(0.6, 0.5));
  const available = withGeometry.finishPoint();
  close(available.accuracy.robust_median_gaze_to_target.physical_mm, 60);
  close(
    available.accuracy.robust_median_gaze_to_target.visual_angle_deg,
    Math.atan(0.1) * 180 / Math.PI,
    1e-10,
  );
  close(available.accuracy.sample_to_target.physical_mm.mean, 60);
  assert(available.accuracy.sample_to_target.visual_angle_deg.mean > 5);
});

test('point cloud is capped and remains chronologically ordered', () => {
  const engine = new AccuracyTestEngine({ cloud_limit: 3 });
  start(engine);
  for (let index = 0; index < 8; index += 1) {
    engine.ingest(gaze(index / 10, 0.5));
  }
  const point = engine.finishPoint();
  assert.equal(point.sample_cloud_norm.length, 3);
  assert.equal(point.sample_cloud_truncated, true);
  assert.deepEqual(point.sample_cloud_norm.map((sample) => sample.x), [0.5, 0.6, 0.7]);
  assert.equal(point.counts.valid_gaze_samples, 8);
  assert.equal(point.counts.analyzed_valid_samples, 8);
});

test('aggregation reports completeness, criteria, and repeated-center drift without certification claims', () => {
  const engine = new AccuracyTestEngine({ expected_point_count: 3 });

  start(engine, { target_id: 'center-start', viewport_width_px: 1_000, viewport_height_px: 500 });
  for (let index = 0; index < 25; index += 1) engine.ingest(gaze(0.5, 0.5));
  engine.finishPoint();

  start(engine, {
    target_id: 'field',
    target_x_norm: 0.25,
    target_y_norm: 0.25,
    viewport_width_px: 1_000,
    viewport_height_px: 500,
  });
  for (let index = 0; index < 25; index += 1) engine.ingest(gaze(0.25, 0.25));
  engine.finishPoint();

  start(engine, { target_id: 'center-end', viewport_width_px: 1_000, viewport_height_px: 500 });
  for (let index = 0; index < 25; index += 1) engine.ingest(gaze(0.52, 0.5));
  engine.finishPoint();

  const summary = engine.finishTest({
    criteria: {
      min_valid_ratio_per_point: 0.8,
      min_valid_samples_per_point: 20,
      max_median_point_accuracy_diagonal_fraction: 0.05,
      max_worst_point_accuracy_diagonal_fraction: 0.10,
      max_median_rms_s2s_precision_diagonal_fraction: 0.03,
      max_center_drift_diagonal_fraction: 0.03,
    },
  });

  assert.equal(summary.run_complete, true);
  assert.equal(summary.point_count, 3);
  assert.equal(summary.validity.overall_any_eye_valid_gaze_ratio, 1);
  assert.equal(summary.validity.overall_binocular_valid_ratio, 1);
  assert.equal(summary.validity.overall_analyzed_binocular_ratio, 1);
  assert.equal(summary.center_drift.available, true);
  close(summary.center_drift.delta_norm.x, 0.02);
  close(summary.center_drift.radial.viewport_px, 20);
  close(summary.center_drift.radial.viewport_diagonal_fraction, 20 / Math.hypot(1_000, 500));
  assert.equal(summary.diagnostic_outcome.code, 'meets_local_experimental_criteria');
  assert.equal(summary.diagnostic_outcome.passed, true);
  assert.equal(summary.is_tobii_certification, false);
  assert.match(summary.disclaimer, /not a Tobii certification/i);
});

test('explicit center-anchor roles measure drift at a rendered center that is not viewport coordinate 0.5,0.5', () => {
  const engine = new AccuracyTestEngine();

  start(engine, {
    target_id: 'quick-anchor-start',
    target_x_norm: 0.5,
    target_y_norm: 0.535,
    viewport_width_px: 1_000,
    viewport_height_px: 500,
  });
  for (let index = 0; index < 25; index += 1) engine.ingest(gaze(0.5, 0.535));
  const firstAnchor = { ...engine.finishPoint(), role: 'center_anchor' };

  start(engine, {
    target_id: 'quick-scored-center',
    target_x_norm: 0.5,
    target_y_norm: 0.535,
    viewport_width_px: 1_000,
    viewport_height_px: 500,
  });
  for (let index = 0; index < 25; index += 1) engine.ingest(gaze(0.51, 0.535));
  const scoredCenter = { ...engine.finishPoint(), role: 'scored' };

  start(engine, {
    target_id: 'quick-anchor-end',
    target_x_norm: 0.5,
    target_y_norm: 0.535,
    viewport_width_px: 1_000,
    viewport_height_px: 500,
  });
  for (let index = 0; index < 25; index += 1) engine.ingest(gaze(0.52, 0.535));
  const lastAnchor = { ...engine.finishPoint(), role: 'center_anchor' };

  const summary = aggregateAccuracyTest([scoredCenter], {
    expected_point_count: 1,
    drift_points: [firstAnchor, scoredCenter, lastAnchor],
    criteria: {
      min_valid_ratio_per_point: 0.8,
      min_valid_samples_per_point: 20,
      max_median_point_accuracy_diagonal_fraction: 0.05,
      max_worst_point_accuracy_diagonal_fraction: 0.10,
      max_median_rms_s2s_precision_diagonal_fraction: 0.03,
    },
  });

  assert.equal(summary.center_drift.available, true);
  assert.equal(summary.center_drift.repeat_count, 2);
  assert.equal(summary.center_drift.first_target_id, 'quick-anchor-start');
  assert.equal(summary.center_drift.last_target_id, 'quick-anchor-end');
  close(summary.center_drift.delta_norm.x, 0.02);
  close(summary.center_drift.delta_norm.y, 0);
  close(summary.center_drift.radial.viewport_px, 20);
});

test('pure aggregation marks incomplete and insufficient-validity runs for review', () => {
  const engine = new AccuracyTestEngine();
  start(engine);
  engine.ingest(gaze(0.5, 0.5, { validity_L: 1, validity_R: 1 }));
  const point = engine.finishPoint();

  const incomplete = aggregateAccuracyTest([point], {
    expected_point_count: 2,
    criteria: {
      min_valid_ratio_per_point: 0.8,
      min_valid_samples_per_point: 2,
    },
  });
  assert.equal(incomplete.run_complete, false);
  assert.equal(incomplete.diagnostic_outcome.code, 'incomplete_local_experimental_test');
  assert.equal(incomplete.diagnostic_outcome.passed, false);

  const insufficient = aggregateAccuracyTest([point], {
    expected_point_count: 1,
    criteria: {
      min_valid_ratio_per_point: 0.8,
      min_valid_samples_per_point: 2,
    },
  });
  assert.equal(insufficient.run_complete, true);
  assert.equal(
    insufficient.diagnostic_outcome.code,
    'insufficient_valid_data_for_local_experimental_test',
  );
});
