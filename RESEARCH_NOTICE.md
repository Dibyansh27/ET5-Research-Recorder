# Research, licensing, and validation notice

## This is experimental and unofficial

This project is not an official Tobii SDK. It uses an independently developed,
experimental GPL project whose own README warns that functionality can change
or break. Neither this recorder nor its patched daemon has been validated,
certified, calibrated, or supported by Tobii as a research measurement system.

Tobii describes Eye Tracker 5 as engineered for gaming. Its public FAQ states
that research or analysis use is against its terms of sale, and another support
article says the product is not optimized for analysis or research:

- [Tobii gaming FAQ](https://help.tobii.com/hc/en-us/articles/212824889-Frequently-asked-questions)
- [Tobii: Eye Tracker 5 is engineered for gaming](https://help.tobii.com/hc/en-us/articles/360014744577-Eye-Tracker-5-is-not-compatible-with-Eye-Control)

Do not interpret this software as permission to disregard a purchase agreement,
software license, institutional policy, or local law. Before using it in a
study, obtain a written decision from the person responsible for licensing and
research compliance at your institution. If needed, obtain an appropriate
Tobii product/license or use a research-grade tracker instead.

The public Tobii SDK license page separately states that analytical uses of
Tobii licensed software may require an Analytical Use License. This project
does not ship or claim a license to a Tobii SDK, but that does not resolve the
hardware terms question. See [Tobii SDLA information](https://developer.tobii.com/vr/sdla/).

## Measurement limitations

- The advertised 133 Hz value is a product-level nominal rate, not a guarantee
  that this recorder receives every frame. Measure actual frame/timestamp gaps
  for every session. [Tobii product overview](https://help.tobii.com/hc/en-us/articles/360008926158-Your-Eye-Tracker-5)
- Device timestamps are a device clock in microseconds. They are not UTC and
  are not automatically synchronized to another experimental computer.
- `validity_L == 0` and `validity_R == 0` are the observed valid codes. Treat
  every nonzero code as invalid unless independently established otherwise.
- Pupil diameter, gaze coordinates, and origins must not be analyzed when the
  required present bit is absent or the associated eye is invalid.
- A gaze sample is not a fixation. Fixations, saccades, blinks, dwell times,
  and areas of interest are derived analyses and require documented algorithms.
- Calibration success is not accuracy validation. Version 0.4.0 provides a
  separate short fixed-capture check with five scored positions and two centre
  repeats on the beginner page. The trained-operator page retains the standard
  centre-anchor/two-block 4-by-4 test (34 measurements). Define exclusion
  limits before data collection and retain the result with the session.
- Screen geometry, tracker position, participant distance, glasses, lighting,
  head movement, and display scaling can change accuracy.
- The software exposes no official confidence probability, eye openness,
  camera images, head pose, or certified sample-rate API.

## Scope of the local accuracy-and-precision test

The fullscreen test measures target-to-gaze error, RMS sample-to-sample
precision, valid-data ratios, binocular validity, and start-to-end centre
drift. It collects from the full-rate backend stream while each target is
static. The participant receives no live gaze cursor during scoring, because
measurement feedback can encourage target chasing and bias the result.

The resulting labels, including **Meets local experimental criteria**, are
local collection diagnostics only. They are not Tobii specifications,
manufacturer certification, medical-device validation, or proof that this
consumer-device pipeline is suitable for a particular study. The default
criteria are intentionally recorded in every result so they can be audited;
researchers must still preregister or otherwise define and justify appropriate
study-specific quality and exclusion rules.

Pixels and viewport-diagonal fractions do not require a physical model.
Millimetres and degrees of visual angle are derived only when measured display
width, display height, and eye-to-screen viewing distance are all supplied.
Those degree values use a simplified planar model and inherit measurement and
posture error.

The application does not use accuracy targets to modify, warp, clamp, or snap
raw gaze samples. A failed or unstable result cannot be repaired honestly by
hiding the observed error. Check participant position and eye visibility,
lighting/reflections, display selection/scaling, tracker/display mount, and
viewing stability; then recalibrate and perform a fresh independent test.

The separate fullscreen **Gaze lab** is only a visual monitor. Its cursor,
trail, and eye ghosts are not a target-based test and must not be cited as an
accuracy or validation result.

## Minimum protocol for defensible pilot work

1. Freeze and record the project version, upstream commit, patch hash, computer,
   display, device serial, and configuration.
2. Start the recording before calibration so raw samples, calibration events,
   accuracy targets, and the sidecar result remain linked.
3. Pilot against known screen targets across the full display.
4. Quantify accuracy, precision, validity, drift, data loss, duplicates, and
   timing behavior.
5. Predefine validity and calibration/accuracy-test exclusion rules.
6. Calibrate each participant after seating and positioning; recalibrate after
   participant movement, tracker/display movement, or a failed accuracy test.
7. Retain the raw CSV/NDJSON, accuracy JSON sidecar, events, metadata, and
   checksums. Perform filtering and event detection on a copy with versioned
   analysis code.
8. Report this as an experimental consumer-device pipeline, not a Tobii Pro
   measurement system.

## Human-participant and privacy duties

Eye and pupil measurements can be sensitive behavioral or biometric-adjacent
data. Use an approved consent process, collect only necessary identifiers,
restrict access, encrypt storage and backups as required, define a retention
period, and document deletion/export procedures. Do not collect participant
data merely because the software runs.

This project provides technical safeguards, not legal, ethics, medical, or
statistical advice.
