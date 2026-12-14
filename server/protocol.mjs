/**
 * Decoder and stable research-export schema for tobiifreed's WebSocket
 * protocol.  This module deliberately has no runtime dependencies.
 */

export const DAEMON_HEADER_SIZE = 5;
export const GAZE_SAMPLE_SIZE = 392;
export const EXPORT_SCHEMA_VERSION = 1;
// Live ET5 runtime captures show this hardware counter advancing four ticks
// for each exported ~33 Hz gaze sample (the device timestamp advances ~30 ms).
export const ET5_FRAME_COUNTER_STEP = 4;

export const SERVER_MESSAGE = Object.freeze({
  GAZE: 0x01,
  RESPONSE: 0x02,
  DISPLAY_AREA: 0x03,
  ERROR: 0xff,
});

export const CLIENT_COMMAND = Object.freeze({
  SUBSCRIBE: 0x01,
  GET_DISPLAY_AREA: 0x02,
  SET_DISPLAY_AREA: 0x03,
  SET_DISPLAY_AREA_CORNERS: 0x04,
  START_CALIBRATION: 0x20,
  ADD_CALIBRATION_POINT: 0x21,
  FINISH_CALIBRATION: 0x22,
  CALIBRATION_APPLY: 0x23,
  CANCEL_CALIBRATION: 0x24,
});

const BIT = Object.freeze({
  TIMESTAMP: 1 << 0,
  FRAME_COUNTER: 1 << 1,
  VALIDITY_L: 1 << 2,
  VALIDITY_R: 1 << 3,
  PUPIL_L: 1 << 4,
  PUPIL_R: 1 << 5,
  GAZE_2D: 1 << 6,
  GAZE_2D_L: 1 << 7,
  GAZE_2D_R: 1 << 8,
  EYE_ORIGIN_L: 1 << 9,
  EYE_ORIGIN_R: 1 << 10,
  TRACKBOX_L: 1 << 11,
  TRACKBOX_R: 1 << 12,
  GAZE_3D_L: 1 << 13,
  GAZE_3D_R: 1 << 14,
  EYE_ORIGIN_L_DISPLAY: 1 << 15,
  EYE_ORIGIN_R_DISPLAY: 1 << 16,
  TRACKBOX_L_DISPLAY: 1 << 17,
  TRACKBOX_R_DISPLAY: 1 << 18,
  EYE_ORIGIN_RAW_L: 1 << 19,
  EYE_ORIGIN_RAW_R: 1 << 20,
  GAZE_2D_UNFILTERED: 1 << 21,
});

const OFF = Object.freeze({
  PRESENT: 0,
  FRAME_COUNTER: 4,
  VALIDITY_L: 8,
  VALIDITY_R: 12,
  TIMESTAMP_US: 16,
  PUPIL_L: 24,
  PUPIL_R: 32,
  GAZE_2D: 40,
  GAZE_2D_L: 56,
  GAZE_2D_R: 72,
  EYE_ORIGIN_L: 88,
  EYE_ORIGIN_R: 112,
  TRACKBOX_L: 136,
  TRACKBOX_R: 160,
  GAZE_3D_L: 184,
  GAZE_3D_R: 208,
  EYE_ORIGIN_L_DISPLAY: 232,
  EYE_ORIGIN_R_DISPLAY: 256,
  TRACKBOX_L_DISPLAY: 280,
  TRACKBOX_R_DISPLAY: 304,
  EYE_ORIGIN_RAW_L: 328,
  EYE_ORIGIN_RAW_R: 352,
  GAZE_2D_UNFILTERED: 376,
});

function asBytes(input) {
  if (input instanceof Uint8Array) return input;
  if (input instanceof ArrayBuffer) return new Uint8Array(input);
  if (ArrayBuffer.isView(input)) {
    return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
  }
  throw new TypeError('Expected an ArrayBuffer or Uint8Array');
}

function readV2(view, offset) {
  return {
    x: view.getFloat64(offset, true),
    y: view.getFloat64(offset + 8, true),
  };
}

function readV3(view, offset) {
  return {
    x: view.getFloat64(offset, true),
    y: view.getFloat64(offset + 8, true),
    z: view.getFloat64(offset + 16, true),
  };
}

/** Decode the complete 392-byte semantic gaze sample broadcast by tobiifreed. */
export function decodeGazeSample(input) {
  const bytes = asBytes(input);
  if (bytes.byteLength < GAZE_SAMPLE_SIZE) {
    throw new RangeError(
      `Gaze payload is ${bytes.byteLength} bytes; expected at least ${GAZE_SAMPLE_SIZE}`,
    );
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, GAZE_SAMPLE_SIZE);
  const presentMask = view.getUint32(OFF.PRESENT, true);
  const sample = { present_mask: presentMask };

  if (presentMask & BIT.TIMESTAMP) {
    const timestamp = view.getBigInt64(OFF.TIMESTAMP_US, true);
    const numeric = Number(timestamp);
    if (!Number.isSafeInteger(numeric)) {
      throw new RangeError(`Device timestamp ${timestamp} exceeds JavaScript safe-integer range`);
    }
    sample.timestamp_us = numeric;
  }
  if (presentMask & BIT.FRAME_COUNTER) sample.frame_counter = view.getUint32(OFF.FRAME_COUNTER, true);
  if (presentMask & BIT.VALIDITY_L) sample.validity_L = view.getUint32(OFF.VALIDITY_L, true);
  if (presentMask & BIT.VALIDITY_R) sample.validity_R = view.getUint32(OFF.VALIDITY_R, true);
  if (presentMask & BIT.PUPIL_L) sample.pupil_diameter_L_mm = view.getFloat64(OFF.PUPIL_L, true);
  if (presentMask & BIT.PUPIL_R) sample.pupil_diameter_R_mm = view.getFloat64(OFF.PUPIL_R, true);
  if (presentMask & BIT.GAZE_2D) sample.gaze_point_2d_norm = readV2(view, OFF.GAZE_2D);
  if (presentMask & BIT.GAZE_2D_L) sample.gaze_point_2d_L_norm = readV2(view, OFF.GAZE_2D_L);
  if (presentMask & BIT.GAZE_2D_R) sample.gaze_point_2d_R_norm = readV2(view, OFF.GAZE_2D_R);
  if (presentMask & BIT.EYE_ORIGIN_L) sample.eye_origin_L_mm = readV3(view, OFF.EYE_ORIGIN_L);
  if (presentMask & BIT.EYE_ORIGIN_R) sample.eye_origin_R_mm = readV3(view, OFF.EYE_ORIGIN_R);
  if (presentMask & BIT.TRACKBOX_L) sample.trackbox_eye_pos_L = readV3(view, OFF.TRACKBOX_L);
  if (presentMask & BIT.TRACKBOX_R) sample.trackbox_eye_pos_R = readV3(view, OFF.TRACKBOX_R);
  if (presentMask & BIT.GAZE_3D_L) sample.gaze_point_3d_L_mm = readV3(view, OFF.GAZE_3D_L);
  if (presentMask & BIT.GAZE_3D_R) sample.gaze_point_3d_R_mm = readV3(view, OFF.GAZE_3D_R);
  if (presentMask & BIT.EYE_ORIGIN_L_DISPLAY) {
    sample.eye_origin_L_display_mm = readV3(view, OFF.EYE_ORIGIN_L_DISPLAY);
  }
  if (presentMask & BIT.EYE_ORIGIN_R_DISPLAY) {
    sample.eye_origin_R_display_mm = readV3(view, OFF.EYE_ORIGIN_R_DISPLAY);
  }
  if (presentMask & BIT.TRACKBOX_L_DISPLAY) {
    sample.trackbox_eye_pos_L_display = readV3(view, OFF.TRACKBOX_L_DISPLAY);
  }
  if (presentMask & BIT.TRACKBOX_R_DISPLAY) {
    sample.trackbox_eye_pos_R_display = readV3(view, OFF.TRACKBOX_R_DISPLAY);
  }
  if (presentMask & BIT.EYE_ORIGIN_RAW_L) sample.eye_origin_raw_L_mm = readV3(view, OFF.EYE_ORIGIN_RAW_L);
  if (presentMask & BIT.EYE_ORIGIN_RAW_R) sample.eye_origin_raw_R_mm = readV3(view, OFF.EYE_ORIGIN_RAW_R);
  if (presentMask & BIT.GAZE_2D_UNFILTERED) {
    sample.gaze_point_2d_unfiltered = readV2(view, OFF.GAZE_2D_UNFILTERED);
  }

  return sample;
}

export function encodeDaemonMessage(messageType, payload = new Uint8Array()) {
  const body = asBytes(payload);
  const message = new Uint8Array(DAEMON_HEADER_SIZE + body.byteLength);
  message[0] = messageType;
  new DataView(message.buffer).setUint32(1, body.byteLength, true);
  message.set(body, DAEMON_HEADER_SIZE);
  return message;
}

function scalarColumns(prefixes) {
  return prefixes;
}

function vectorColumns(name, dimensions) {
  return dimensions.map((dimension) => `${name}_${dimension}`);
}

export const CSV_COLUMNS = Object.freeze([
  'schema_version',
  'session_id',
  'segment_id',
  'sample_index',
  'host_time_utc',
  'host_epoch_ms',
  'host_monotonic_ms',
  'phase',
  'trial_id',
  'target_id',
  'target_x_norm',
  'target_y_norm',
  'marker',
  'present_mask',
  'timestamp_us',
  'frame_counter',
  ...scalarColumns(['validity_L', 'validity_R']),
  'left_valid_derived',
  'right_valid_derived',
  'binocular_valid_derived',
  'pupil_L_valid_derived',
  'pupil_R_valid_derived',
  'gaze_2d_valid_derived',
  'pupil_diameter_L_mm',
  'pupil_diameter_R_mm',
  ...vectorColumns('gaze_point_2d_norm', ['x', 'y']),
  ...vectorColumns('gaze_point_2d_unfiltered', ['x', 'y']),
  ...vectorColumns('gaze_point_2d_L_norm', ['x', 'y']),
  ...vectorColumns('gaze_point_2d_R_norm', ['x', 'y']),
  ...vectorColumns('gaze_point_3d_L_mm', ['x', 'y', 'z']),
  ...vectorColumns('gaze_point_3d_R_mm', ['x', 'y', 'z']),
  ...vectorColumns('eye_origin_L_mm', ['x', 'y', 'z']),
  ...vectorColumns('eye_origin_R_mm', ['x', 'y', 'z']),
  ...vectorColumns('eye_origin_raw_L_mm', ['x', 'y', 'z']),
  ...vectorColumns('eye_origin_raw_R_mm', ['x', 'y', 'z']),
  ...vectorColumns('eye_origin_L_display_mm', ['x', 'y', 'z']),
  ...vectorColumns('eye_origin_R_display_mm', ['x', 'y', 'z']),
  ...vectorColumns('trackbox_eye_pos_L', ['x', 'y', 'z']),
  ...vectorColumns('trackbox_eye_pos_R', ['x', 'y', 'z']),
  ...vectorColumns('trackbox_eye_pos_L_display', ['x', 'y', 'z']),
  ...vectorColumns('trackbox_eye_pos_R_display', ['x', 'y', 'z']),
  'interpupillary_distance_mm_derived',
  'frame_delta',
  'dropped_frames',
  'duplicate_frame',
  'frame_reset',
  'timestamp_delta_us',
  'timestamp_reset',
  'instantaneous_sample_rate_hz',
  'gaze_2d_in_bounds',
]);

export function createFrameState() {
  return {
    frame_counter: null,
    timestamp_us: null,
  };
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function validVec(value, dimensions) {
  return value != null && dimensions.every((dimension) => finiteNumber(value[dimension]));
}

function distance3(a, b) {
  if (!validVec(a, ['x', 'y', 'z']) || !validVec(b, ['x', 'y', 'z'])) return null;
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

/**
 * Derive integrity and convenience fields. The supplied state is intentionally
 * mutable and should be private to one continuous stream or recording segment.
 */
export function deriveSampleFields(sample, state = createFrameState()) {
  const leftValid = sample.validity_L == null ? null : sample.validity_L === 0;
  const rightValid = sample.validity_R == null ? null : sample.validity_R === 0;
  const binocularValid = leftValid == null || rightValid == null ? null : leftValid && rightValid;
  const pupilLValid = leftValid == null || sample.pupil_diameter_L_mm == null
    ? null
    : leftValid && finiteNumber(sample.pupil_diameter_L_mm) && sample.pupil_diameter_L_mm > 0;
  const pupilRValid = rightValid == null || sample.pupil_diameter_R_mm == null
    ? null
    : rightValid && finiteNumber(sample.pupil_diameter_R_mm) && sample.pupil_diameter_R_mm > 0;
  const gazeFinite = validVec(sample.gaze_point_2d_norm, ['x', 'y']);
  const gazeValid = gazeFinite && (leftValid === true || rightValid === true);

  let frameDelta = null;
  let droppedFrames = 0;
  let duplicateFrame = false;
  let frameReset = false;
  if (Number.isInteger(sample.frame_counter) && state.frame_counter != null) {
    const current = sample.frame_counter >>> 0;
    const previous = state.frame_counter >>> 0;
    if (current === previous) {
      frameDelta = 0;
      duplicateFrame = true;
    } else if (current > previous) {
      frameDelta = current - previous;
    } else if (previous >= 0xf0000000 && current <= 0x0fffffff) {
      frameDelta = (0x1_0000_0000 - previous) + current;
    } else {
      frameReset = true;
    }
    if (!frameReset && frameDelta > ET5_FRAME_COUNTER_STEP) {
      droppedFrames = Math.max(0, Math.floor(frameDelta / ET5_FRAME_COUNTER_STEP) - 1);
    }
  }

  let timestampDelta = null;
  let timestampReset = false;
  let instantaneousRate = null;
  if (finiteNumber(sample.timestamp_us) && finiteNumber(state.timestamp_us)) {
    if (sample.timestamp_us >= state.timestamp_us) {
      timestampDelta = sample.timestamp_us - state.timestamp_us;
      if (timestampDelta > 0) instantaneousRate = 1_000_000 / timestampDelta;
    } else {
      timestampReset = true;
    }
  }

  if (Number.isInteger(sample.frame_counter)) state.frame_counter = sample.frame_counter >>> 0;
  if (finiteNumber(sample.timestamp_us)) state.timestamp_us = sample.timestamp_us;

  return {
    left_valid_derived: leftValid,
    right_valid_derived: rightValid,
    binocular_valid_derived: binocularValid,
    pupil_L_valid_derived: pupilLValid,
    pupil_R_valid_derived: pupilRValid,
    gaze_2d_valid_derived: gazeValid,
    interpupillary_distance_mm_derived:
      binocularValid === true ? distance3(sample.eye_origin_L_mm, sample.eye_origin_R_mm) : null,
    frame_delta: frameDelta,
    dropped_frames: droppedFrames,
    duplicate_frame: duplicateFrame,
    frame_reset: frameReset,
    timestamp_delta_us: timestampDelta,
    timestamp_reset: timestampReset,
    instantaneous_sample_rate_hz: instantaneousRate,
    gaze_2d_in_bounds: gazeFinite
      ? sample.gaze_point_2d_norm.x >= 0 && sample.gaze_point_2d_norm.x <= 1
        && sample.gaze_point_2d_norm.y >= 0 && sample.gaze_point_2d_norm.y <= 1
      : null,
  };
}

function assignVector(row, name, value, dimensions) {
  for (const dimension of dimensions) {
    row[`${name}_${dimension}`] = finiteNumber(value?.[dimension]) ? value[dimension] : null;
  }
}

/** Return a stable, flat record suitable for both JSONL and CSV. */
export function flattenSample(sample, envelope = {}, derived = {}) {
  const row = Object.fromEntries(CSV_COLUMNS.map((column) => [column, null]));
  row.schema_version = EXPORT_SCHEMA_VERSION;

  for (const [key, value] of Object.entries(envelope)) {
    if (Object.hasOwn(row, key)) row[key] = value ?? null;
  }

  for (const name of [
    'present_mask',
    'timestamp_us',
    'frame_counter',
    'validity_L',
    'validity_R',
    'pupil_diameter_L_mm',
    'pupil_diameter_R_mm',
  ]) {
    if (sample[name] != null) row[name] = sample[name];
  }

  assignVector(row, 'gaze_point_2d_norm', sample.gaze_point_2d_norm, ['x', 'y']);
  assignVector(row, 'gaze_point_2d_unfiltered', sample.gaze_point_2d_unfiltered, ['x', 'y']);
  assignVector(row, 'gaze_point_2d_L_norm', sample.gaze_point_2d_L_norm, ['x', 'y']);
  assignVector(row, 'gaze_point_2d_R_norm', sample.gaze_point_2d_R_norm, ['x', 'y']);
  assignVector(row, 'gaze_point_3d_L_mm', sample.gaze_point_3d_L_mm, ['x', 'y', 'z']);
  assignVector(row, 'gaze_point_3d_R_mm', sample.gaze_point_3d_R_mm, ['x', 'y', 'z']);
  assignVector(row, 'eye_origin_L_mm', sample.eye_origin_L_mm, ['x', 'y', 'z']);
  assignVector(row, 'eye_origin_R_mm', sample.eye_origin_R_mm, ['x', 'y', 'z']);
  assignVector(row, 'eye_origin_raw_L_mm', sample.eye_origin_raw_L_mm, ['x', 'y', 'z']);
  assignVector(row, 'eye_origin_raw_R_mm', sample.eye_origin_raw_R_mm, ['x', 'y', 'z']);
  assignVector(row, 'eye_origin_L_display_mm', sample.eye_origin_L_display_mm, ['x', 'y', 'z']);
  assignVector(row, 'eye_origin_R_display_mm', sample.eye_origin_R_display_mm, ['x', 'y', 'z']);
  assignVector(row, 'trackbox_eye_pos_L', sample.trackbox_eye_pos_L, ['x', 'y', 'z']);
  assignVector(row, 'trackbox_eye_pos_R', sample.trackbox_eye_pos_R, ['x', 'y', 'z']);
  assignVector(row, 'trackbox_eye_pos_L_display', sample.trackbox_eye_pos_L_display, ['x', 'y', 'z']);
  assignVector(row, 'trackbox_eye_pos_R_display', sample.trackbox_eye_pos_R_display, ['x', 'y', 'z']);

  for (const [key, value] of Object.entries(derived)) {
    if (Object.hasOwn(row, key)) row[key] = value ?? null;
  }
  return row;
}

export function csvCell(value) {
  if (value == null) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  const text = typeof value === 'boolean' ? (value ? 'true' : 'false') : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function csvHeader() {
  return `${CSV_COLUMNS.join(',')}\n`;
}

export function csvRow(row) {
  return `${CSV_COLUMNS.map((column) => csvCell(row[column])).join(',')}\n`;
}

export function decodeDisplayArea(payload) {
  const bytes = asBytes(payload);
  if (bytes.byteLength < 72) {
    throw new RangeError(`Display-area payload is ${bytes.byteLength} bytes; expected 72`);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, 72);
  const point = (offset) => ({
    x: view.getFloat64(offset, true),
    y: view.getFloat64(offset + 8, true),
    z: view.getFloat64(offset + 16, true),
  });
  return { tl: point(0), tr: point(24), bl: point(48) };
}
