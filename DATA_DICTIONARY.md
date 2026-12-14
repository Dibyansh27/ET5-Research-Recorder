# ET5 gaze and export data dictionary

## Encoding and absence rules

The daemon gaze payload is a fixed **392-byte**, little-endian ABI structure.
Integer fields are unsigned except `timestamp_us`, which is signed 64-bit.
Coordinates use IEEE-754 `float64`. The recorder decodes all defined fields,
then exports scalar columns to CSV and the structured sample to NDJSON.

`present_mask` is authoritative. A field whose bit is zero is absent even if
the bytes at its fixed offset happen to contain zero or an old value. The
decoder emits absent fields as missing/blank; it does not manufacture zeros.
Eye-dependent measurements also require the corresponding validity code.

## Exact 392-byte wire layout

| Offset | Bytes | Type | Field | Present bit | Unit/meaning |
|---:|---:|---|---|---:|---|
| 0 | 4 | `u32` | `present_mask` | — | Bit set indicating which semantic fields are present. |
| 4 | 4 | `u32` | `frame_counter` | 1 | Device frame counter; monotonic modulo 2³², so wrap is possible. |
| 8 | 4 | `u32` | `validity_L` | 2 | Left-eye validity. Observed `0` valid; treat nonzero as invalid. |
| 12 | 4 | `u32` | `validity_R` | 3 | Right-eye validity. Observed `0` valid; treat nonzero as invalid. |
| 16 | 8 | `i64` | `timestamp_us` | 0 | Device-clock microseconds; not UTC or host time. |
| 24 | 8 | `f64` | `pupil_diameter_L_mm` | 4 | Left pupil diameter, millimetres. `-1` has been observed for invalid data. |
| 32 | 8 | `f64` | `pupil_diameter_R_mm` | 5 | Right pupil diameter, millimetres. `-1` has been observed for invalid data. |
| 40 | 16 | `2 × f64` | `gaze_point_2d_norm` | 6 | Combined, temporally filtered normalized screen `(x,y)`. |
| 56 | 16 | `2 × f64` | `gaze_point_2d_L_norm` | 7 | Left-eye normalized screen `(x,y)`. |
| 72 | 16 | `2 × f64` | `gaze_point_2d_R_norm` | 8 | Right-eye normalized screen `(x,y)`. |
| 88 | 24 | `3 × f64` | `eye_origin_L_mm` | 9 | Calibrated left origin in tracker space `(x,y,z)` mm. |
| 112 | 24 | `3 × f64` | `eye_origin_R_mm` | 10 | Calibrated right origin in tracker space `(x,y,z)` mm. |
| 136 | 24 | `3 × f64` | `trackbox_eye_pos_L` | 11 | Normalized left-eye location within tracking box; not gaze direction. |
| 160 | 24 | `3 × f64` | `trackbox_eye_pos_R` | 12 | Normalized right-eye location within tracking box; not gaze direction. |
| 184 | 24 | `3 × f64` | `gaze_point_3d_L_mm` | 13 | Left gaze-ray/display-plane intersection in tracker-space mm. |
| 208 | 24 | `3 × f64` | `gaze_point_3d_R_mm` | 14 | Right gaze-ray/display-plane intersection in tracker-space mm. |
| 232 | 24 | `3 × f64` | `eye_origin_L_display_mm` | 15 | Calibrated left origin in display-area coordinates, mm. |
| 256 | 24 | `3 × f64` | `eye_origin_R_display_mm` | 16 | Calibrated right origin in display-area coordinates, mm. |
| 280 | 24 | `3 × f64` | `trackbox_eye_pos_L_display` | 17 | Firmware-defined left display/trackbox vector; observed zero/invalid on tested firmware. |
| 304 | 24 | `3 × f64` | `trackbox_eye_pos_R_display` | 18 | Firmware-defined right display/trackbox vector; observed zero/invalid on tested firmware. |
| 328 | 24 | `3 × f64` | `eye_origin_raw_L_mm` | 19 | Left origin before onboard calibration model, tracker-space mm. |
| 352 | 24 | `3 × f64` | `eye_origin_raw_R_mm` | 20 | Right origin before onboard calibration model, tracker-space mm. |
| 376 | 16 | `2 × f64` | `gaze_point_2d_unfiltered` | 21 | Combined normalized `(x,y)` before temporal smoothing. |
| **392** | — | — | End | — | Exact payload size. |

Normalized screen coordinates conventionally use `(0,0)` at the top-left and
`(1,1)` at the bottom-right. Values outside `[0,1]` are intentionally retained;
they must not be silently clipped. Tracker-space axes are observed as `+X`
right, `+Y` up, and `+Z` toward the user. The 3D gaze points are intersections,
not direction vectors, and depend on configured display geometry.

### Physical display geometry limitation

This project does **not** independently measure the monitor's physical width,
height, position, tilt, or its transform relative to the tracker. The normalized
2D points identify a location in the device's configured display area; they are
not millimetres on an arbitrary monitor. Likewise, the 3D fields are firmware
display-plane intersections and are not standalone gaze-direction vectors.
Physical-coordinate analysis is valid only when the tracker/display mount and
the exact geometry used for calibration are known, fixed, and recorded. Moving
the tracker or monitor, switching monitors, changing orientation/resolution, or
using a window that does not fill that calibrated area breaks a direct mapping
to stimulus coordinates and requires reconfiguration, recalibration, and
validation. The recorder cannot correct those conditions after acquisition.

## Present-mask map

| Bit | Hex | Field group |
|---:|---:|---|
| 0 | `0x000001` | `timestamp_us` |
| 1 | `0x000002` | `frame_counter` |
| 2 | `0x000004` | `validity_L` |
| 3 | `0x000008` | `validity_R` |
| 4 | `0x000010` | `pupil_diameter_L_mm` |
| 5 | `0x000020` | `pupil_diameter_R_mm` |
| 6 | `0x000040` | `gaze_point_2d_norm` |
| 7 | `0x000080` | `gaze_point_2d_L_norm` |
| 8 | `0x000100` | `gaze_point_2d_R_norm` |
| 9 | `0x000200` | `eye_origin_L_mm` |
| 10 | `0x000400` | `eye_origin_R_mm` |
| 11 | `0x000800` | `trackbox_eye_pos_L` |
| 12 | `0x001000` | `trackbox_eye_pos_R` |
| 13 | `0x002000` | `gaze_point_3d_L_mm` |
| 14 | `0x004000` | `gaze_point_3d_R_mm` |
| 15 | `0x008000` | `eye_origin_L_display_mm` |
| 16 | `0x010000` | `eye_origin_R_display_mm` |
| 17 | `0x020000` | `trackbox_eye_pos_L_display` |
| 18 | `0x040000` | `trackbox_eye_pos_R_display` |
| 19 | `0x080000` | `eye_origin_raw_L_mm` |
| 20 | `0x100000` | `eye_origin_raw_R_mm` |
| 21 | `0x200000` | `gaze_point_2d_unfiltered` |

## Recorder-added columns

| Column | Meaning |
|---|---|
| `schema_version` | Export schema version; currently `1`. |
| `session_id`, `segment_id`, `sample_index` | Recorder identifiers and zero-based stream ordering. |
| `host_time_utc` | ISO-8601 host wall-clock timestamp at receipt. Not device acquisition time. |
| `host_epoch_ms` | Host Unix epoch milliseconds at receipt. |
| `host_monotonic_ms` | Monotonic server time used for within-run durations. |
| `phase`, `trial_id`, `target_id`, `target_x_norm`, `target_y_norm`, `marker` | Experiment annotations supplied through the UI/API. Blank means not supplied. |
| `left_valid_derived`, `right_valid_derived` | `true` only when the corresponding validity code equals zero. |
| `binocular_valid_derived` | `true` only when both eyes are valid. |
| `pupil_L_valid_derived`, `pupil_R_valid_derived` | Eye valid, pupil present, finite, and greater than zero. |
| `gaze_2d_valid_derived` | Combined 2D finite and at least one eye valid. |
| `interpupillary_distance_mm_derived` | Euclidean distance between calibrated origins when both eyes are valid. |
| `frame_delta` | Raw unsigned hardware-counter progression from the previous exported sample, including 2³² wrap handling. On the tested ET5 runtime stream the normal value is `4`, not `1`. |
| `dropped_frames` | Estimated missing exported gaze samples: `max(floor(frame_delta / 4) - 1, 0)` when no reset is detected. Live device timestamps confirm a normal four-counter-step interval is about 30.2 ms. This is transport-loss evidence, not proof of why a sample is missing. |
| `duplicate_frame` | Current frame counter equals the previous counter. |
| `frame_reset` | Backward frame movement that is not classified as wrap. |
| `timestamp_delta_us` | Device timestamp change from previous sample. |
| `timestamp_reset` | Device timestamp moved backwards. |
| `instantaneous_sample_rate_hz` | `1,000,000 / timestamp_delta_us` when the delta is positive. Use distributions, not a single sample, for rate reporting. |
| `gaze_2d_in_bounds` | Combined gaze is finite and both coordinates fall in `[0,1]`. |

All `_derived` fields are recorder calculations, not device outputs. Document
their software/schema version in analysis.

## Accuracy-and-precision test artifacts

The application writes a completed test as
`accuracy-test_<test-id>.json` inside the active session folder. This is a
derived diagnostic sidecar, not another device stream. Its filename, media
type, byte size, and SHA-256 are listed under `files.artifacts` in
`metadata.json`, and the file is included in `checksums.sha256`.

Version 0.5.0 also renders every completed short or advanced accuracy test as
a browser visual report. **Download report as PNG** creates
`ET5_accuracy_<participant>_<completed-UTC>_<short-test-id>.png` in the
browser's configured Downloads folder. The image contains the local outcome,
key metrics, scored-target map, target-to-median-gaze connectors, stored sample
clouds, participant/test/timing/protocol/viewport provenance, and the
experimental-use disclaimer. It is a presentation export created on demand;
it is not written into the evidence session, listed in `metadata.json`, or
covered by `checksums.sha256`.

The JSON sidecar remains the authoritative machine-readable result. The PNG
rounds values for display and may plot only the bounded
`sample_cloud_norm` subset. A truncated cloud is marked as such; the numerical
metrics still use all analyzed samples. Pixel values in the image are CSS
viewport pixels, and a local pass is not an “accuracy percentage,”
manufacturer certification, or permission to correct raw gaze.

An active evidence session and a completed or explicitly applied calibration
are required before a test can start. The advanced standard protocol has 34
measurements:
an initial centre anchor, two independently randomized passes over a 4-by-4
grid, and a final centre anchor. Accuracy targets are presented separately from
the 9-point calibration. The target remains static during each settle/capture
period and no operator click is used. The live gaze cursor is hidden throughout
scoring.

Version 0.4.0 and later also provide the simple
`et5-quick-accuracy-v1` / `five-point-plus-center-drift` protocol. It contains
seven fixed-time presentations: a first centre anchor, four randomized outer
scored positions with one scored centre inserted between them, and a final
centre anchor. Five positions contribute to the pass/review accuracy and
precision summary; the two explicit anchors provide an informational
centre-repeat shift. `summary.protocol_point_counts` records total, scored, and
centre-anchor counts. The backend validates this exact quick-protocol shape
before capture.

Scoring uses finite `gaze_point_2d_norm` samples for which both eyes are valid.
Repeated hardware frames remain visible in raw integrity and validity counts,
but are excluded from scored counts, validity thresholds, robust centres,
accuracy, precision, and the plotted cloud. A dropped-frame, duplicate,
invalid, or monocular gap is never bridged when calculating sample-to-sample
precision. The normal session files still retain the complete decoded sample
at every calibration and accuracy phase, including pupil diameter, per-eye
gaze, origins, trackbox values, timing, and validity when present; those
additional fields are not converted into an accuracy score.

### Report-level fields

| Field | Meaning |
|---|---|
| `schema_version`, `report_type`, `test_id` | Accuracy-report schema and unique test identity. |
| `experimental_nonvalidated_pipeline` | Always records that this is an experimental, non-validated pipeline. |
| `protocol`, `mode`, `sequence_seed`, `target_order` | Target protocol, mode, reproducible randomization seed, and exact presented order. |
| `started_at_utc`, `ended_at_utc`, `timings` | Test timing and configured settle/capture durations. |
| `calibration_profile` | ID, name, creation time, and SHA-256 of the profile active for the test. |
| `viewport` | Fullscreen browser viewport width/height and related display values used for pixel conversion and viewport-change checks. |
| `geometry` | Measured display width, display height, and eye-to-screen distance in millimetres, or `null` when all three were omitted. |
| `summary` | Aggregated completeness, validity, accuracy, precision, centre drift, criteria checks, and local diagnostic outcome. |
| `points` | Full per-target results described below. |
| `interpretation` | Explicit flags that criteria are local, manufacturer certification is false, and no automatic correction was applied. |
| `raw_session` | Links the report conceptually to the session samples and events carrying accuracy phases and target IDs. |

### Per-point and summary measures

| Field/group | Meaning |
|---|---|
| `target_norm` | Requested fullscreen target in normalized coordinates. |
| `counts`, `ratios` | Raw received count, unique-frame count, any-eye valid-gaze, left-valid, right-valid, binocular-valid, and analyzed-binocular counts/ratios. `analyzed_binocular_ratio` uses unique non-duplicate frames as its denominator. Monocular and duplicate samples remain visible in raw validity/integrity counts but are not scored. |
| `median_gaze_norm` | Coordinate-wise median of finite combined gaze samples for which both eyes were valid; used as the robust centre. |
| `bias_norm` | Signed normalized offset of robust gaze centre from target. |
| `accuracy.robust_median_gaze_to_target` | Radial target-to-robust-centre error in viewport pixels, viewport-diagonal fraction, and, when geometry exists, millimetres and degrees of visual angle. Smaller is better. |
| `accuracy.sample_to_target` | Mean, median, 95th percentile, and worst binocular-valid sample-to-target error. |
| `precision.rms_sample_to_sample` | Root-mean-square distance between consecutive unique binocular-valid gaze samples. Dropped-frame, duplicate, invalid, or monocular gaps are not bridged. Smaller is better. |
| `precision.radial_about_median` | Radial spread of binocular-valid samples around their robust centre. |
| `timing`, `integrity` | Observed capture rate, timestamp bounds/resets, duplicate-frame count, frame-gap evidence, and analysis-limit flags. |
| `sample_cloud_norm` | Bounded normalized binocular-valid sample cloud used by the result map; this does not replace the full session stream. |
| `summary.counts` | Raw received, unique-frame, any-eye valid-gaze, binocular-valid, analyzed-binocular, and duplicate-frame totals across scored points. |
| `summary.validity` | Raw any-eye and binocular ratios, plus analyzed-binocular ratios based on unique non-duplicate frames and the lowest analyzed ratio/count at any scored point; `analysis_basis` records this rule explicitly. |
| `summary.accuracy_across_points` | Distribution of the robust per-point target error. |
| `summary.precision_across_points` | Distribution of per-point RMS sample-to-sample precision. |
| `summary.center_drift` | Radial difference between measured gaze at the first and last centre anchors. |
| `summary.protocol_point_counts` | Presentation counts split into total, scored, and centre anchors. |

Viewport pixels are normally browser CSS pixels. The
`viewport_diagonal_fraction` is an error distance divided by the fullscreen
viewport diagonal, making it less dependent on pixel resolution. Degrees of
visual angle and physical millimetres appear only when **Display width**,
**Display height**, and **Viewing distance** were all measured and supplied.
The planar visual-angle model assumes the eye is on the screen-centre normal;
these values inherit error in the physical measurements and posture.

The built-in outcome uses transparent, local experimental screening
criteria: at least 70% binocular-valid analyzed gaze among unique non-duplicate
frames and 20 such samples at every point; median
per-point accuracy no greater than 5% of the viewport diagonal; worst-point
accuracy no greater than 10%; and median per-point RMS sample-to-sample
precision no greater than 3%. Centre drift is reported but has no default
pass/fail threshold. These deliberately local criteria are not Tobii
specifications, certification, or a general claim of research-grade accuracy.
A study should define and justify its own acceptance/exclusion rules before
collection.

The test never edits raw gaze or estimates a correction transform from its
targets. A poor result must be addressed by checking eye visibility, seating,
lighting, display choice/scaling, and mount stability, followed by
recalibration and an independent retest.

## Supported versus unavailable

| Data/capability | Status | Important qualification |
|---|---|---|
| Combined and per-eye 2D gaze | Supported | Present/validity checks required; combined signal is filtered. |
| Unfiltered combined 2D gaze | Supported | Pre-smoothing signal; still not raw camera data. |
| Left/right pupil diameter | Supported | Millimetres; invalid/absent values must be excluded. |
| Calibrated and raw eye origins | Supported | Tracker/display frames must not be mixed. |
| Per-eye 3D gaze intersections | Supported | Display-plane intersections, not gaze direction vectors. |
| Normalized trackbox eye positions | Supported experimentally | Display variants have been observed as zero/invalid. |
| Calibration commands and blob | Experimental | Calibration success alone does not provide an accuracy score. |
| Local accuracy/precision test | Experimental | Independent fullscreen targets produce a derived sidecar and local diagnostic outcome; this is not manufacturer certification. |
| Pupil image-centre coordinates | Not exposed | Not in the curated 392-byte daemon sample. |
| Eye openness | Not exposed | Do not infer a validated openness metric from pupil absence. |
| Blink, fixation, saccade, dwell events | Not provided | May be derived offline only with a documented algorithm. |
| Confidence probability | Not exposed | Validity codes are not calibrated probabilities. |
| Head position/orientation | Not exposed | Despite gaming software capabilities, this daemon sample does not expose head pose. |
| Camera/NIR/RGB images | Not exposed | No image stream is recorded. |
| Official device model/firmware/sample-rate API | Not exposed | Record manual metadata and calculate observed timing diagnostics. |

The lower-level decoded USB API reportedly contains additional eye-present,
output-valid, and status flags; this recorder intentionally uses the curated
392-byte daemon sample and does not claim those extra raw columns.

## Source of truth

Layout source: pinned `driver/src/tobiifree_core.zig` `extern struct GazeSample`
and `sdk/src/gaze_view.ts`; recorder decoder: `server/protocol.mjs`. Older
upstream architecture text describing a 232-byte sample is stale for this
pinned code and must not be used.
