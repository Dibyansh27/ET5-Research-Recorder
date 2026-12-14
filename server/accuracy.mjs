import { randomUUID } from 'node:crypto';

export const ACCURACY_RESULT_SCHEMA_VERSION = 1;

/**
 * These thresholds are deliberately labelled local and experimental. They are
 * useful as a consistent operator check, but they are not Tobii specifications,
 * a certification, or evidence that this pipeline is a validated instrument.
 */
export const DEFAULT_EXPERIMENTAL_CRITERIA = Object.freeze({
  min_valid_ratio_per_point: 0.70,
  min_valid_samples_per_point: 20,
  max_median_point_accuracy_diagonal_fraction: 0.05,
  max_worst_point_accuracy_diagonal_fraction: 0.10,
  max_median_rms_s2s_precision_diagonal_fraction: 0.03,
  max_center_drift_diagonal_fraction: null,
});

const DEFAULT_CLOUD_LIMIT = 256;
const MAX_CLOUD_LIMIT = 2_048;
const DEFAULT_MAX_ANALYSIS_SAMPLES = 100_000;

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function finitePositive(value) {
  return finite(value) && value > 0;
}

function finiteNonNegative(value) {
  return finite(value) && value >= 0;
}

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

function ratio(numerator, denominator) {
  return denominator > 0 ? numerator / denominator : null;
}

function mean(values) {
  if (!values.length) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

function quantile(values, probability) {
  if (!values.length) return null;
  const sorted = values.slice().sort((a, b) => a - b);
  const position = (sorted.length - 1) * clamp(probability, 0, 1);
  const lower = Math.floor(position);
  const upper = Math.ceil(position);
  if (lower === upper) return sorted[lower];
  const fraction = position - lower;
  return sorted[lower] + (sorted[upper] - sorted[lower]) * fraction;
}

function median(values) {
  return quantile(values, 0.5);
}

function rms(values) {
  if (!values.length) return null;
  return Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / values.length);
}

// A robust dispersion estimator: median absolute deviation scaled to match the
// standard deviation for a normal distribution. Used to identify and drop
// outlier samples (blink tails, brief saccade intrusions) that would otherwise
// bias per-point accuracy figures upward.
const MAD_TO_SIGMA = 1.4826;
const MAD_OUTLIER_SIGMA = 3;
const MIN_MAD_FILTER_SAMPLES = 6;

function madFilterRecords(records) {
  if (!Array.isArray(records) || records.length < MIN_MAD_FILTER_SAMPLES) {
    return { kept: records ?? [], removed: 0, threshold_norm: null };
  }
  const xs = records.map((record) => record.x);
  const ys = records.map((record) => record.y);
  const cx = median(xs);
  const cy = median(ys);
  if (!finite(cx) || !finite(cy)) {
    return { kept: records, removed: 0, threshold_norm: null };
  }
  const distances = records.map((record) => Math.hypot(record.x - cx, record.y - cy));
  const madValue = median(distances);
  if (!finite(madValue) || madValue <= 0) {
    return { kept: records, removed: 0, threshold_norm: null };
  }
  const threshold = MAD_OUTLIER_SIGMA * MAD_TO_SIGMA * madValue;
  const kept = [];
  let removed = 0;
  for (let index = 0; index < records.length; index += 1) {
    if (distances[index] <= threshold) kept.push(records[index]);
    else removed += 1;
  }
  // Never leave a point with too few samples for a meaningful median.
  if (kept.length < MIN_MAD_FILTER_SAMPLES) {
    return { kept: records, removed: 0, threshold_norm: null };
  }
  return { kept, removed, threshold_norm: threshold };
}

function distribution(values) {
  const usable = values.filter(finite);
  if (!usable.length) {
    return { mean: null, median: null, p95: null, worst: null };
  }
  return {
    mean: mean(usable),
    median: quantile(usable, 0.5),
    p95: quantile(usable, 0.95),
    worst: Math.max(...usable),
  };
}

function readAlias(source, ...names) {
  if (!source || typeof source !== 'object') return undefined;
  for (const name of names) {
    if (Object.hasOwn(source, name)) return source[name];
  }
  return undefined;
}

function normalizeTarget(options) {
  const supplied = options.target_norm ?? options.target;
  let x = readAlias(options, 'target_x_norm', 'targetXNorm', 'x');
  let y = readAlias(options, 'target_y_norm', 'targetYNorm', 'y');
  if (Array.isArray(supplied)) {
    [x, y] = supplied;
  } else if (supplied && typeof supplied === 'object') {
    x = readAlias(supplied, 'x', 'x_norm');
    y = readAlias(supplied, 'y', 'y_norm');
  }
  if (!finite(x) || !finite(y) || x < 0 || x > 1 || y < 0 || y > 1) {
    throw new RangeError('Accuracy target coordinates must be finite normalized values in [0,1]');
  }
  return { x, y };
}

function normalizeViewport(options) {
  const supplied = options.viewport && typeof options.viewport === 'object' ? options.viewport : {};
  const width = readAlias(
    options,
    'viewport_width_px',
    'viewportWidthPx',
  ) ?? readAlias(supplied, 'width_px', 'width', 'widthPx');
  const height = readAlias(
    options,
    'viewport_height_px',
    'viewportHeightPx',
  ) ?? readAlias(supplied, 'height_px', 'height', 'heightPx');
  const devicePixelRatio = readAlias(
    options,
    'device_pixel_ratio',
    'devicePixelRatio',
  ) ?? readAlias(supplied, 'device_pixel_ratio', 'devicePixelRatio', 'dpr');
  if (!finitePositive(width) || !finitePositive(height)) {
    throw new RangeError('Accuracy viewport width and height must be finite positive pixel values');
  }
  return {
    width_px: width,
    height_px: height,
    diagonal_px: Math.hypot(width, height),
    device_pixel_ratio: finitePositive(devicePixelRatio) ? devicePixelRatio : null,
    pixel_note: 'Viewport pixels are the pixel unit supplied by the caller (normally browser CSS pixels).',
  };
}

function normalizeGeometry(input) {
  if (!input || typeof input !== 'object') return null;
  const width = readAlias(input, 'screen_width_mm', 'screenWidthMm', 'width_mm', 'widthMm');
  const height = readAlias(input, 'screen_height_mm', 'screenHeightMm', 'height_mm', 'heightMm');
  const distance = readAlias(
    input,
    'viewing_distance_mm',
    'viewingDistanceMm',
    'distance_mm',
    'distanceMm',
  );
  if (!finitePositive(width) || !finitePositive(height) || !finitePositive(distance)) return null;
  return {
    screen_width_mm: width,
    screen_height_mm: height,
    viewing_distance_mm: distance,
    visual_angle_model: 'planar_display_with_eye_assumed_at_screen_center_normal',
  };
}

function normalizePoint(point) {
  if (!point || !finite(point.x) || !finite(point.y)) return null;
  return { x: point.x, y: point.y };
}

function displayPlaneDistanceMm(first, second, geometry) {
  if (!geometry) return null;
  return Math.hypot(
    (second.x - first.x) * geometry.screen_width_mm,
    (second.y - first.y) * geometry.screen_height_mm,
  );
}

function visualAngleDegrees(first, second, geometry) {
  if (!geometry) return null;
  const vector = (point) => ({
    x: (point.x - 0.5) * geometry.screen_width_mm,
    y: (0.5 - point.y) * geometry.screen_height_mm,
    z: geometry.viewing_distance_mm,
  });
  const a = vector(first);
  const b = vector(second);
  const magnitudeA = Math.hypot(a.x, a.y, a.z);
  const magnitudeB = Math.hypot(b.x, b.y, b.z);
  if (!finitePositive(magnitudeA) || !finitePositive(magnitudeB)) return null;
  const cosine = clamp(
    (a.x * b.x + a.y * b.y + a.z * b.z) / (magnitudeA * magnitudeB),
    -1,
    1,
  );
  return Math.acos(cosine) * 180 / Math.PI;
}

function metricBetween(first, second, viewport, geometry) {
  const dxNorm = second.x - first.x;
  const dyNorm = second.y - first.y;
  const viewportPx = Math.hypot(dxNorm * viewport.width_px, dyNorm * viewport.height_px);
  return {
    viewport_px: viewportPx,
    viewport_diagonal_fraction: viewportPx / viewport.diagonal_px,
    physical_mm: displayPlaneDistanceMm(first, second, geometry),
    visual_angle_deg: visualAngleDegrees(first, second, geometry),
  };
}

function validity(sample, derived) {
  const left = typeof derived?.left_valid_derived === 'boolean'
    ? derived.left_valid_derived
    : sample.validity_L === 0;
  const right = typeof derived?.right_valid_derived === 'boolean'
    ? derived.right_valid_derived
    : sample.validity_R === 0;
  const binocular = typeof derived?.binocular_valid_derived === 'boolean'
    ? derived.binocular_valid_derived
    : left && right;
  const point = normalizePoint(sample.gaze_point_2d_norm);
  const gaze = typeof derived?.gaze_2d_valid_derived === 'boolean'
    ? derived.gaze_2d_valid_derived && point != null
    : point != null && (left || right);
  return { left, right, binocular, gaze, point };
}

function updateClockIntervals(point, sample, clock) {
  const deviceTimestamp = sample.timestamp_us;
  if (finite(deviceTimestamp)) {
    if (finite(point.previous_device_timestamp_us)) {
      const delta = deviceTimestamp - point.previous_device_timestamp_us;
      if (delta > 0) {
        point.device_interval_sum_us += delta;
        point.device_interval_count += 1;
      } else {
        point.device_timestamp_resets += 1;
      }
    }
    point.previous_device_timestamp_us = deviceTimestamp;
    point.first_device_timestamp_us ??= deviceTimestamp;
    point.last_device_timestamp_us = deviceTimestamp;
  }

  const hostMonotonic = clock?.host_monotonic_ms;
  if (finite(hostMonotonic)) {
    if (finite(point.previous_host_monotonic_ms)) {
      const delta = hostMonotonic - point.previous_host_monotonic_ms;
      if (delta > 0) {
        point.host_interval_sum_ms += delta;
        point.host_interval_count += 1;
      } else {
        point.host_timestamp_resets += 1;
      }
    }
    point.previous_host_monotonic_ms = hostMonotonic;
    point.first_host_monotonic_ms ??= hostMonotonic;
    point.last_host_monotonic_ms = hostMonotonic;
  }
}

function observedRate(point) {
  if (point.device_interval_count > 0 && point.device_interval_sum_us > 0) {
    return {
      observed_sample_rate_hz: point.device_interval_count * 1_000_000 / point.device_interval_sum_us,
      sample_rate_clock: 'device_timestamp_us',
    };
  }
  if (point.host_interval_count > 0 && point.host_interval_sum_ms > 0) {
    return {
      observed_sample_rate_hz: point.host_interval_count * 1_000 / point.host_interval_sum_ms,
      sample_rate_clock: 'host_monotonic_ms',
    };
  }
  return { observed_sample_rate_hz: null, sample_rate_clock: null };
}

function appendCloud(point, gaze) {
  const cloudPoint = { x: gaze.x, y: gaze.y };
  point.cloud_seen += 1;
  if (point.sample_cloud.length < point.cloud_limit) {
    point.sample_cloud.push(cloudPoint);
    return;
  }
  // A ring retains the most recent bounded window without allocating during
  // acquisition. finishPoint restores chronological order for plotting.
  const slot = (point.cloud_seen - 1) % point.cloud_limit;
  point.sample_cloud[slot] = cloudPoint;
  point.sample_cloud_wrapped = true;
}

function orderedCloud(point) {
  if (!point.sample_cloud_wrapped) return point.sample_cloud.slice();
  const oldest = point.cloud_seen % point.cloud_limit;
  return point.sample_cloud.slice(oldest).concat(point.sample_cloud.slice(0, oldest));
}

function pointTiming(point) {
  const rate = observedRate(point);
  return {
    ...rate,
    first_device_timestamp_us: point.first_device_timestamp_us,
    last_device_timestamp_us: point.last_device_timestamp_us,
    first_host_monotonic_ms: point.first_host_monotonic_ms,
    last_host_monotonic_ms: point.last_host_monotonic_ms,
    device_timestamp_resets: point.device_timestamp_resets,
    host_timestamp_resets: point.host_timestamp_resets,
  };
}

function summarizePoint(point, complete) {
  const xs = point.records.map((record) => record.x);
  const ys = point.records.map((record) => record.y);
  const medianX = median(xs);
  const medianY = median(ys);
  const medianGaze = finite(medianX) && finite(medianY) ? { x: medianX, y: medianY } : null;
  const bias = medianGaze
    ? { x: medianGaze.x - point.target.x, y: medianGaze.y - point.target.y }
    : null;
  const robustAccuracy = medianGaze
    ? metricBetween(point.target, medianGaze, point.viewport, point.geometry)
    : {
        viewport_px: null,
        viewport_diagonal_fraction: null,
        physical_mm: null,
        visual_angle_deg: null,
      };

  const { kept: filteredRecords, removed: outliersRemoved, threshold_norm: outlierThreshold } =
    madFilterRecords(point.records);
  const filteredXs = filteredRecords.map((record) => record.x);
  const filteredYs = filteredRecords.map((record) => record.y);
  const filteredMedianX = median(filteredXs);
  const filteredMedianY = median(filteredYs);
  const filteredMedianGaze = finite(filteredMedianX) && finite(filteredMedianY)
    ? { x: filteredMedianX, y: filteredMedianY }
    : null;
  const filteredAccuracy = filteredMedianGaze
    ? metricBetween(point.target, filteredMedianGaze, point.viewport, point.geometry)
    : {
        viewport_px: null,
        viewport_diagonal_fraction: null,
        physical_mm: null,
        visual_angle_deg: null,
      };

  const errorPx = point.records.map((record) => record.error_viewport_px);
  const errorFraction = point.records.map((record) => record.error_diagonal_fraction);
  const errorMm = point.geometry
    ? point.records.map((record) => record.error_physical_mm)
    : [];
  const errorDegrees = point.geometry
    ? point.records.map((record) => record.error_visual_angle_deg)
    : [];

  const radialPx = medianGaze
    ? point.records.map((record) => metricBetween(
        medianGaze,
        record,
        point.viewport,
        point.geometry,
      ).viewport_px)
    : [];
  const radialFraction = radialPx.map((value) => value / point.viewport.diagonal_px);
  const radialMm = medianGaze && point.geometry
    ? point.records.map((record) => displayPlaneDistanceMm(medianGaze, record, point.geometry))
    : [];
  const radialDegrees = medianGaze && point.geometry
    ? point.records.map((record) => visualAngleDegrees(medianGaze, record, point.geometry))
    : [];

  const total = point.total_samples;
  const uniqueFrameSamples = total - point.duplicate_frame_count;
  const sampleCloud = orderedCloud(point);
  return {
    schema_version: ACCURACY_RESULT_SCHEMA_VERSION,
    result_type: 'accuracy_precision_point',
    test_id: point.test_id,
    target_id: point.target_id,
    point_index: point.point_index,
    complete: Boolean(complete),
    target_norm: { ...point.target },
    viewport: { ...point.viewport },
    physical_geometry: point.geometry ? { ...point.geometry } : null,
    counts: {
      total_samples: total,
      unique_frame_samples: uniqueFrameSamples,
      any_eye_valid_gaze_samples: point.valid_gaze_samples,
      valid_gaze_samples: point.valid_gaze_samples,
      invalid_gaze_samples: total - point.valid_gaze_samples,
      left_valid_samples: point.left_valid_samples,
      right_valid_samples: point.right_valid_samples,
      binocular_valid_samples: point.binocular_valid_samples,
      analyzed_binocular_samples: point.records.length,
      analyzed_valid_samples: point.records.length,
    },
    ratios: {
      any_eye_valid_gaze_ratio: ratio(point.valid_gaze_samples, total),
      valid_gaze_ratio: ratio(point.valid_gaze_samples, total),
      left_valid_ratio: ratio(point.left_valid_samples, total),
      right_valid_ratio: ratio(point.right_valid_samples, total),
      binocular_valid_ratio: ratio(point.binocular_valid_samples, total),
      analyzed_binocular_ratio: ratio(point.records.length, uniqueFrameSamples),
      analyzed_binocular_ratio_of_unique_frames: ratio(point.records.length, uniqueFrameSamples),
      analyzed_binocular_ratio_of_received_samples: ratio(point.records.length, total),
    },
    median_gaze_norm: medianGaze,
    bias_norm: bias,
    accuracy: {
      robust_median_gaze_to_target: robustAccuracy,
      filtered_median_gaze_to_target: filteredAccuracy,
      outlier_filter: {
        method: 'median_absolute_deviation',
        sigma_multiplier: MAD_OUTLIER_SIGMA,
        mad_to_sigma_scale: MAD_TO_SIGMA,
        threshold_norm: outlierThreshold,
        removed_samples: outliersRemoved,
        kept_samples: filteredRecords.length,
      },
      sample_to_target: {
        viewport_px: distribution(errorPx),
        viewport_diagonal_fraction: distribution(errorFraction),
        physical_mm: point.geometry ? distribution(errorMm) : null,
        visual_angle_deg: point.geometry ? distribution(errorDegrees) : null,
        quantile_method: 'linear_interpolation',
      },
    },
    precision: {
      rms_sample_to_sample: {
        viewport_px: rms(point.s2s_viewport_px),
        viewport_diagonal_fraction: rms(point.s2s_diagonal_fraction),
        physical_mm: point.geometry ? rms(point.s2s_physical_mm) : null,
        visual_angle_deg: point.geometry ? rms(point.s2s_visual_angle_deg) : null,
        pair_count: point.s2s_viewport_px.length,
      },
      radial_about_median: {
        rms_viewport_px: rms(radialPx),
        median_viewport_px: median(radialPx),
        p95_viewport_px: quantile(radialPx, 0.95),
        rms_viewport_diagonal_fraction: rms(radialFraction),
        median_viewport_diagonal_fraction: median(radialFraction),
        p95_viewport_diagonal_fraction: quantile(radialFraction, 0.95),
        rms_physical_mm: point.geometry ? rms(radialMm) : null,
        median_physical_mm: point.geometry ? median(radialMm) : null,
        rms_visual_angle_deg: point.geometry ? rms(radialDegrees) : null,
        median_visual_angle_deg: point.geometry ? median(radialDegrees) : null,
      },
    },
    timing: pointTiming(point),
    integrity: {
      duplicate_frame_count: point.duplicate_frame_count,
      frame_gap_count: point.frame_gap_count,
      frame_gap_events: point.frame_gap_events,
      analysis_truncated: point.analysis_truncated,
      analysis_sample_limit: point.max_analysis_samples,
      warmup_ms: point.warmup_ms,
      warmup_skipped_samples: point.warmup_skipped_samples,
    },
    sample_cloud_norm: sampleCloud,
    sample_cloud_limit: point.cloud_limit,
    sample_cloud_truncated: point.cloud_seen > point.cloud_limit,
    started_at_utc: point.started_at_utc,
    finished_at_utc: new Date().toISOString(),
  };
}

function createPointState(testId, options, cloudLimit, maxAnalysisSamples, warmupMs) {
  const target = normalizeTarget(options);
  const viewport = normalizeViewport(options);
  const geometry = normalizeGeometry(options.geometry ?? options.physical_geometry);
  const pointIndex = Number.isInteger(options.point_index)
    ? options.point_index
    : Number.isInteger(options.index) ? options.index : 0;
  const targetId = String(options.target_id ?? options.targetId ?? `accuracy-${pointIndex + 1}`).trim();
  if (!targetId || targetId.length > 160) {
    throw new RangeError('Accuracy target_id must contain 1 to 160 characters');
  }
  const perPointWarmup = readAlias(options, 'warmup_ms', 'warmupMs');
  const resolvedWarmupMs = finiteNonNegative(perPointWarmup)
    ? perPointWarmup
    : (finiteNonNegative(warmupMs) ? warmupMs : 0);

  return {
    test_id: testId,
    target_id: targetId,
    point_index: pointIndex,
    target,
    viewport,
    geometry,
    started_at_utc: new Date().toISOString(),
    cloud_limit: cloudLimit,
    max_analysis_samples: maxAnalysisSamples,
    warmup_ms: resolvedWarmupMs,
    warmup_skipped_samples: 0,
    warmup_started_at_monotonic_ms: null,
    total_samples: 0,
    valid_gaze_samples: 0,
    left_valid_samples: 0,
    right_valid_samples: 0,
    binocular_valid_samples: 0,
    duplicate_frame_count: 0,
    frame_gap_count: 0,
    frame_gap_events: 0,
    records: [],
    analysis_truncated: false,
    sample_cloud: [],
    sample_cloud_wrapped: false,
    cloud_seen: 0,
    previous_valid_point: null,
    s2s_viewport_px: [],
    s2s_diagonal_fraction: [],
    s2s_physical_mm: [],
    s2s_visual_angle_deg: [],
    previous_device_timestamp_us: null,
    first_device_timestamp_us: null,
    last_device_timestamp_us: null,
    device_interval_sum_us: 0,
    device_interval_count: 0,
    device_timestamp_resets: 0,
    previous_host_monotonic_ms: null,
    first_host_monotonic_ms: null,
    last_host_monotonic_ms: null,
    host_interval_sum_ms: 0,
    host_interval_count: 0,
    host_timestamp_resets: 0,
  };
}

function cloneForSnapshot(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

/**
 * Full-rate, synchronous accuracy/precision lifecycle engine.
 *
 * RecorderService should create one engine per test, call startPoint after the
 * browser has visibly presented a target and completed its settle period, call
 * ingest from _handleSample for every decoded daemon sample, and call
 * finishPoint when the capture interval ends.
 */
export class AccuracyTestEngine {
  constructor(options = {}) {
    this.test_id = String(options.test_id ?? options.testId ?? randomUUID());
    this.expected_point_count = Number.isInteger(options.expected_point_count)
      && options.expected_point_count > 0
      ? options.expected_point_count
      : null;
    this.criteria = {
      ...DEFAULT_EXPERIMENTAL_CRITERIA,
      ...(options.criteria && typeof options.criteria === 'object' ? options.criteria : {}),
    };
    this.cloud_limit = clamp(
      Number.isInteger(options.cloud_limit) ? options.cloud_limit : DEFAULT_CLOUD_LIMIT,
      1,
      MAX_CLOUD_LIMIT,
    );
    this.max_analysis_samples = Number.isInteger(options.max_analysis_samples)
      && options.max_analysis_samples > 0
      ? options.max_analysis_samples
      : DEFAULT_MAX_ANALYSIS_SAMPLES;
    this.warmup_ms = finiteNonNegative(options.warmup_ms) ? options.warmup_ms : 0;
    this.state = 'idle';
    this.started_at_utc = new Date().toISOString();
    this.finished_at_utc = null;
    this._activePoint = null;
    this._points = [];
    this._summary = null;
  }

  get point_active() {
    return this._activePoint != null;
  }

  get active_point() {
    if (!this._activePoint) return null;
    return {
      target_id: this._activePoint.target_id,
      point_index: this._activePoint.point_index,
      target_norm: { ...this._activePoint.target },
      total_samples: this._activePoint.total_samples,
      valid_gaze_samples: this._activePoint.valid_gaze_samples,
      started_at_utc: this._activePoint.started_at_utc,
    };
  }

  get points() {
    return this._points.slice();
  }

  startPoint(options = {}) {
    if (this.state === 'complete') throw new Error('Accuracy test is already complete');
    if (this._activePoint) throw new Error(`Accuracy point ${this._activePoint.target_id} is already active`);
    const pointOptions = {
      ...options,
      point_index: options.point_index ?? options.index ?? this._points.length,
    };
    this._activePoint = createPointState(
      this.test_id,
      pointOptions,
      this.cloud_limit,
      this.max_analysis_samples,
      this.warmup_ms,
    );
    this.state = 'collecting';
    return this.active_point;
  }

  ingest(sample, clock = {}, derived = {}) {
    const point = this._activePoint;
    if (!point || !sample || typeof sample !== 'object') return false;

    point.total_samples += 1;
    const currentValidity = validity(sample, derived);
    if (currentValidity.left) point.left_valid_samples += 1;
    if (currentValidity.right) point.right_valid_samples += 1;
    if (currentValidity.binocular) point.binocular_valid_samples += 1;
    if (currentValidity.gaze) point.valid_gaze_samples += 1;

    const dropped = finiteNonNegative(derived?.dropped_frames)
      ? Math.floor(derived.dropped_frames)
      : 0;
    point.frame_gap_count += dropped;
    if (dropped > 0) {
      point.frame_gap_events += 1;
      // A missing hardware frame means the samples on either side are not
      // consecutive observations. Keep both for accuracy, but never pair them
      // for RMS sample-to-sample precision.
      point.previous_valid_point = null;
    }

    // Raw receipt and eye-validity counts above intentionally include repeated
    // hardware frames for transparent integrity reporting. A duplicate is not
    // an independent observation, so it must not influence timing, validity
    // thresholds, medians, precision, or the plotted sample cloud.
    if (derived?.duplicate_frame === true) {
      point.duplicate_frame_count += 1;
      return false;
    }

    // Warmup skip: gaze needs a few tens of milliseconds to settle after a
    // target appears. Samples caught inside the warmup window still update raw
    // integrity counters above but must not enter the scored cloud, error
    // records, or the sample-to-sample precision series.
    if (point.warmup_ms > 0 && finite(clock?.host_monotonic_ms)) {
      if (point.warmup_started_at_monotonic_ms == null) {
        point.warmup_started_at_monotonic_ms = clock.host_monotonic_ms;
      }
      if (clock.host_monotonic_ms - point.warmup_started_at_monotonic_ms < point.warmup_ms) {
        point.warmup_skipped_samples += 1;
        point.previous_valid_point = null;
        return false;
      }
    }

    updateClockIntervals(point, sample, clock);

    if (!currentValidity.gaze) {
      // Do not bridge RMS sample-to-sample precision across an invalid gap.
      point.previous_valid_point = null;
      return false;
    }

    // The primary accuracy/precision analysis is deliberately binocular. A
    // monocular sample is still counted for transparent validity reporting,
    // but it cannot enter the scored cloud or error metrics.
    if (!currentValidity.binocular) {
      point.previous_valid_point = null;
      return false;
    }
    const gaze = currentValidity.point;
    appendCloud(point, gaze);

    if (point.previous_valid_point) {
      const distance = metricBetween(point.previous_valid_point, gaze, point.viewport, point.geometry);
      point.s2s_viewport_px.push(distance.viewport_px);
      point.s2s_diagonal_fraction.push(distance.viewport_diagonal_fraction);
      if (point.geometry) {
        point.s2s_physical_mm.push(distance.physical_mm);
        point.s2s_visual_angle_deg.push(distance.visual_angle_deg);
      }
    }
    point.previous_valid_point = gaze;

    if (point.records.length >= point.max_analysis_samples) {
      point.analysis_truncated = true;
      return true;
    }

    const error = metricBetween(point.target, gaze, point.viewport, point.geometry);
    point.records.push({
      x: gaze.x,
      y: gaze.y,
      error_viewport_px: error.viewport_px,
      error_diagonal_fraction: error.viewport_diagonal_fraction,
      error_physical_mm: error.physical_mm,
      error_visual_angle_deg: error.visual_angle_deg,
    });
    return true;
  }

  finishPoint(options = {}) {
    if (!this._activePoint) throw new Error('No accuracy point is active');
    const complete = options.complete ?? true;
    const result = summarizePoint(this._activePoint, complete);
    this._points.push(result);
    this._activePoint = null;
    this.state = 'ready';
    return result;
  }

  cancelPoint(reason = 'cancelled') {
    if (!this._activePoint) return null;
    const cancelled = {
      test_id: this.test_id,
      target_id: this._activePoint.target_id,
      point_index: this._activePoint.point_index,
      target_norm: { ...this._activePoint.target },
      total_samples: this._activePoint.total_samples,
      valid_gaze_samples: this._activePoint.valid_gaze_samples,
      state: 'cancelled',
      reason: String(reason),
      cancelled_at_utc: new Date().toISOString(),
    };
    this._activePoint = null;
    this.state = this._points.length ? 'ready' : 'idle';
    return cancelled;
  }

  finishTest(options = {}) {
    if (this._activePoint) throw new Error('Finish or cancel the active accuracy point first');
    this._summary = aggregateAccuracyTest(this._points, {
      expected_point_count: options.expected_point_count ?? this.expected_point_count,
      criteria: options.criteria ?? this.criteria,
      test_id: this.test_id,
      started_at_utc: this.started_at_utc,
    });
    this.state = 'complete';
    this.finished_at_utc = this._summary.finished_at_utc;
    return this._summary;
  }

  snapshot() {
    return {
      test_id: this.test_id,
      state: this.state,
      expected_point_count: this.expected_point_count,
      completed_point_count: this._points.length,
      point_active: this.point_active,
      active_point: this.active_point,
      started_at_utc: this.started_at_utc,
      finished_at_utc: this.finished_at_utc,
      summary: cloneForSnapshot(this._summary),
    };
  }
}

function normalizedCriteria(input) {
  const criteria = {
    ...DEFAULT_EXPERIMENTAL_CRITERIA,
    ...(input && typeof input === 'object' ? input : {}),
  };
  for (const key of Object.keys(DEFAULT_EXPERIMENTAL_CRITERIA)) {
    if (criteria[key] != null && !finiteNonNegative(criteria[key])) {
      criteria[key] = DEFAULT_EXPERIMENTAL_CRITERIA[key];
    }
  }
  return criteria;
}

function makeCheck(id, category, actual, operator, threshold) {
  let passed = false;
  if (finite(actual) && finite(threshold)) {
    passed = operator === '>=' ? actual >= threshold : actual <= threshold;
  }
  return { id, category, actual, operator, threshold, passed };
}

function getCenterDrift(points) {
  const usable = (point) => {
    const target = point?.target_norm;
    const gaze = point?.median_gaze_norm;
    return target && gaze
      && finite(gaze.x)
      && finite(gaze.y);
  };
  const roleAnchors = points.filter(
    (point) => point?.role === 'center_anchor' && usable(point),
  );
  // New protocols identify repeated anchors semantically because their
  // browser-rendered center need not be exactly (0.5, 0.5) in the full
  // viewport. Coordinate matching remains as a compatibility fallback for
  // older reports that predate point roles.
  const centers = roleAnchors.length
    ? roleAnchors
    : points.filter((point) => {
        const target = point?.target_norm;
        return usable(point)
          && Math.abs(target.x - 0.5) <= 1e-9
          && Math.abs(target.y - 0.5) <= 1e-9;
      });
  if (centers.length < 2) {
    return {
      available: false,
      repeat_count: centers.length,
      first_target_id: centers[0]?.target_id ?? null,
      last_target_id: centers.at(-1)?.target_id ?? null,
      delta_norm: null,
      radial: null,
    };
  }
  const first = centers[0];
  const last = centers.at(-1);
  const viewport = last.viewport;
  if (!viewport || !finitePositive(viewport.width_px) || !finitePositive(viewport.height_px)) {
    return {
      available: false,
      repeat_count: centers.length,
      first_target_id: first.target_id,
      last_target_id: last.target_id,
      delta_norm: null,
      radial: null,
    };
  }
  const normalizedViewport = {
    ...viewport,
    diagonal_px: finitePositive(viewport.diagonal_px)
      ? viewport.diagonal_px
      : Math.hypot(viewport.width_px, viewport.height_px),
  };
  const geometry = normalizeGeometry(last.physical_geometry);
  const radial = metricBetween(first.median_gaze_norm, last.median_gaze_norm, normalizedViewport, geometry);
  return {
    available: true,
    repeat_count: centers.length,
    first_target_id: first.target_id,
    last_target_id: last.target_id,
    delta_norm: {
      x: last.median_gaze_norm.x - first.median_gaze_norm.x,
      y: last.median_gaze_norm.y - first.median_gaze_norm.y,
    },
    radial,
  };
}

/**
 * Pure aggregation of completed point results. The returned diagnostic outcome
 * is explicitly a local experimental criterion, never a Tobii certification.
 */
export function aggregateAccuracyTest(pointResults, options = {}) {
  if (!Array.isArray(pointResults)) throw new TypeError('pointResults must be an array');
  const points = pointResults.slice();
  const criteria = normalizedCriteria(options.criteria);
  const expectedPointCount = Number.isInteger(options.expected_point_count)
    && options.expected_point_count > 0
    ? options.expected_point_count
    : points.length;
  const completedPoints = points.filter((point) => point?.complete === true);
  const runComplete = points.length > 0
    && points.length === expectedPointCount
    && completedPoints.length === points.length;

  const totalSamples = points.reduce((sum, point) => sum + (point?.counts?.total_samples ?? 0), 0);
  const duplicateFrameSamples = points.reduce(
    (sum, point) => sum + (point?.integrity?.duplicate_frame_count ?? 0),
    0,
  );
  const uniqueFrameSamples = points.reduce(
    (sum, point) => sum + (
      point?.counts?.unique_frame_samples
      ?? Math.max(
        0,
        (point?.counts?.total_samples ?? 0) - (point?.integrity?.duplicate_frame_count ?? 0),
      )
    ),
    0,
  );
  const anyEyeValidGazeSamples = points.reduce(
    (sum, point) => sum + (
      point?.counts?.any_eye_valid_gaze_samples
      ?? point?.counts?.valid_gaze_samples
      ?? 0
    ),
    0,
  );
  const binocularValidSamples = points.reduce(
    (sum, point) => sum + (point?.counts?.binocular_valid_samples ?? 0),
    0,
  );
  const analyzedBinocularSamples = points.reduce(
    (sum, point) => sum + (
      point?.counts?.analyzed_binocular_samples
      ?? point?.counts?.analyzed_valid_samples
      ?? 0
    ),
    0,
  );
  const anyEyeValidRatios = points.map((point) => (
    point?.ratios?.any_eye_valid_gaze_ratio
    ?? point?.ratios?.valid_gaze_ratio
  )).filter(finite);
  const binocularValidRatios = points
    .map((point) => point?.ratios?.binocular_valid_ratio)
    .filter(finite);
  const analyzedBinocularRatios = points
    .map((point) => (
      point?.ratios?.analyzed_binocular_ratio_of_unique_frames
      ?? point?.ratios?.analyzed_binocular_ratio
    ))
    .filter(finite);
  const analyzedBinocularCounts = points.map((point) => (
    point?.counts?.analyzed_binocular_samples
    ?? point?.counts?.analyzed_valid_samples
  )).filter(finite);
  const accuracyPx = points
    .map((point) => point?.accuracy?.robust_median_gaze_to_target?.viewport_px)
    .filter(finite);
  const accuracyFraction = points
    .map((point) => point?.accuracy?.robust_median_gaze_to_target?.viewport_diagonal_fraction)
    .filter(finite);
  const accuracyMm = points
    .map((point) => point?.accuracy?.robust_median_gaze_to_target?.physical_mm)
    .filter(finite);
  const accuracyDegrees = points
    .map((point) => point?.accuracy?.robust_median_gaze_to_target?.visual_angle_deg)
    .filter(finite);
  const precisionPx = points
    .map((point) => point?.precision?.rms_sample_to_sample?.viewport_px)
    .filter(finite);
  const precisionFraction = points
    .map((point) => point?.precision?.rms_sample_to_sample?.viewport_diagonal_fraction)
    .filter(finite);
  const precisionDegrees = points
    .map((point) => point?.precision?.rms_sample_to_sample?.visual_angle_deg)
    .filter(finite);
  const driftPoints = Array.isArray(options.drift_points) ? options.drift_points : points;
  const centerDrift = getCenterDrift(driftPoints);

  const minimumAnyEyeValidRatio = anyEyeValidRatios.length
    ? Math.min(...anyEyeValidRatios)
    : null;
  const minimumBinocularValidRatio = binocularValidRatios.length
    ? Math.min(...binocularValidRatios)
    : null;
  const minimumAnalyzedBinocularRatio = analyzedBinocularRatios.length
    ? Math.min(...analyzedBinocularRatios)
    : null;
  const minimumAnalyzedBinocularSamples = analyzedBinocularCounts.length
    ? Math.min(...analyzedBinocularCounts)
    : null;
  const accuracyAcrossPoints = {
    viewport_px: distribution(accuracyPx),
    viewport_diagonal_fraction: distribution(accuracyFraction),
    physical_mm: accuracyMm.length ? distribution(accuracyMm) : null,
    visual_angle_deg: accuracyDegrees.length ? distribution(accuracyDegrees) : null,
  };
  const precisionAcrossPoints = {
    rms_sample_to_sample_viewport_px: distribution(precisionPx),
    rms_sample_to_sample_viewport_diagonal_fraction: distribution(precisionFraction),
    rms_sample_to_sample_visual_angle_deg: precisionDegrees.length
      ? distribution(precisionDegrees)
      : null,
  };

  const checks = [
    {
      id: 'run_complete',
      category: 'completeness',
      actual: runComplete,
      operator: '===',
      threshold: true,
      passed: runComplete,
    },
    makeCheck(
      'minimum_valid_ratio_per_point',
      'validity',
      minimumAnalyzedBinocularRatio,
      '>=',
      criteria.min_valid_ratio_per_point,
    ),
    makeCheck(
      'minimum_valid_samples_per_point',
      'validity',
      minimumAnalyzedBinocularSamples,
      '>=',
      criteria.min_valid_samples_per_point,
    ),
    makeCheck(
      'median_point_accuracy_diagonal_fraction',
      'accuracy',
      accuracyAcrossPoints.viewport_diagonal_fraction.median,
      '<=',
      criteria.max_median_point_accuracy_diagonal_fraction,
    ),
    makeCheck(
      'worst_point_accuracy_diagonal_fraction',
      'accuracy',
      accuracyAcrossPoints.viewport_diagonal_fraction.worst,
      '<=',
      criteria.max_worst_point_accuracy_diagonal_fraction,
    ),
    makeCheck(
      'median_rms_s2s_precision_diagonal_fraction',
      'precision',
      precisionAcrossPoints.rms_sample_to_sample_viewport_diagonal_fraction.median,
      '<=',
      criteria.max_median_rms_s2s_precision_diagonal_fraction,
    ),
  ];
  if (criteria.max_center_drift_diagonal_fraction != null) {
    checks.push(makeCheck(
      'center_drift_diagonal_fraction',
      'drift',
      centerDrift.radial?.viewport_diagonal_fraction,
      '<=',
      criteria.max_center_drift_diagonal_fraction,
    ));
  }

  const failed = checks.filter((check) => !check.passed);
  const validityFailed = failed.some((check) => check.category === 'validity');
  let outcomeCode;
  let label;
  if (!runComplete) {
    outcomeCode = 'incomplete_local_experimental_test';
    label = 'Incomplete local experimental test';
  } else if (validityFailed) {
    outcomeCode = 'insufficient_valid_data_for_local_experimental_test';
    label = 'Insufficient valid data for local experimental test';
  } else if (failed.length) {
    outcomeCode = 'review_local_experimental_accuracy';
    label = 'Review local experimental accuracy';
  } else {
    outcomeCode = 'meets_local_experimental_criteria';
    label = 'Meets local experimental criteria';
  }

  return {
    schema_version: ACCURACY_RESULT_SCHEMA_VERSION,
    result_type: 'accuracy_precision_test_summary',
    test_id: String(options.test_id ?? randomUUID()),
    diagnostic_scope: 'local_experimental',
    is_tobii_certification: false,
    disclaimer: 'This diagnostic is local and experimental. It is not a Tobii certification or a validated-instrument accuracy claim.',
    expected_point_count: expectedPointCount,
    point_count: points.length,
    completed_point_count: completedPoints.length,
    run_complete: runComplete,
    counts: {
      total_samples: totalSamples,
      unique_frame_samples: uniqueFrameSamples,
      any_eye_valid_gaze_samples: anyEyeValidGazeSamples,
      binocular_valid_samples: binocularValidSamples,
      analyzed_binocular_samples: analyzedBinocularSamples,
      duplicate_frame_samples: duplicateFrameSamples,
    },
    validity: {
      overall_any_eye_valid_gaze_ratio: ratio(anyEyeValidGazeSamples, totalSamples),
      overall_binocular_valid_ratio: ratio(binocularValidSamples, totalSamples),
      overall_analyzed_binocular_ratio: ratio(analyzedBinocularSamples, uniqueFrameSamples),
      overall_analyzed_binocular_ratio_of_received_samples: ratio(analyzedBinocularSamples, totalSamples),
      minimum_any_eye_valid_gaze_ratio_at_point: minimumAnyEyeValidRatio,
      minimum_binocular_valid_ratio_at_point: minimumBinocularValidRatio,
      minimum_analyzed_binocular_ratio_at_point: minimumAnalyzedBinocularRatio,
      minimum_analyzed_binocular_samples_at_point: minimumAnalyzedBinocularSamples,
      analysis_basis: 'finite_combined_gaze_with_both_eyes_valid_excluding_duplicate_frames',
    },
    accuracy_across_points: accuracyAcrossPoints,
    precision_across_points: precisionAcrossPoints,
    center_drift: centerDrift,
    criteria,
    criteria_checks: checks,
    diagnostic_outcome: {
      code: outcomeCode,
      label,
      passed: failed.length === 0,
      scope: 'local_experimental',
      is_tobii_certification: false,
      failed_check_ids: failed.map((check) => check.id),
    },
    points,
    started_at_utc: options.started_at_utc ?? null,
    finished_at_utc: new Date().toISOString(),
  };
}
