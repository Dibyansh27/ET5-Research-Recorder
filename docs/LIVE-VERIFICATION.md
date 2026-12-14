# Live verification record

This project was tested end to end on 22 July 2026 with Tobii Eye Tracker 5
serial `DEVICE-SERIAL` (`2104:0313`) on Windows 11 x64 and
Ubuntu 24.04/WSL2.

## Checks completed

- The exact reliability patch applied to upstream commit
  `d303e47fa1a6cac452eedd157d3efb0dd08e3732` and passed the upstream Zig
  driver tests.
- The patched `tobiifreed` binary built successfully through the pinned Nix
  flake, claimed the USB interface, completed its four-step handshake, and
  streamed gaze continuously.
- The daemon fairness guard was exercised under real USB traffic; client
  commands were serviced promptly without a gaze-ring overrun.
- The recorder's automated suite passed all 9 tests, including the 392-byte
  decoder, CSV/JSONL export, checksums, HTTP flow, and calibration cancellation.
- The Windows launcher reached `daemon_connected=true`,
  `sample_received=true`, and `sample_fresh=true` before reporting readiness.
- The dashboard was opened and operated in a browser. Its Start recording and
  Stop & save controls created and finalized a real session.
- A live empty calibration realm was started and cancelled. It closed cleanly,
  required no daemon restart, and did not compute or apply a calibration.

## Accuracy-workflow verification — 23 July 2026

Version `0.2.0` was additionally checked as follows:

- The final automated suite passed all 22 tests, including known-offset
  accuracy calculations, duplicate-frame exclusion, gap-safe precision,
  invalid-sample exclusion, physical-unit gating, repeated-centre drift,
  strict 34-target protocol validation, full-rate API capture, report
  persistence, checksums, cancellation after a viewport change, and
  cancellation during report persistence.
- The separate full-screen Gaze lab was opened against the connected Eye
  Tracker 5 stream. Its gaze point, trail, eye-validity indicators, coordinates,
  and sample-rate readouts updated correctly; its close control returned to the
  recorder without a browser error.
- A complete calibration-first browser workflow was exercised with a synthetic
  daemon: the eye-position check, all nine calibration targets, both randomized
  16-target accuracy blocks, and the two centre anchors completed. The result
  map, 34-row accessible table, diagnostics, repeat controls, and download
  control rendered with no browser warnings or errors.
- Stopping that synthetic session finalized the raw JSONL and CSV, events,
  metadata, a 34-point accuracy-report JSON artifact, and one SHA-256 entry for
  every finalized file. No `.partial` file remained.

The synthetic run verifies the user interface, timing ownership, calculations,
and save path; its near-zero target error is deliberately generated test data
and is **not** a measurement of the physical tracker's accuracy. Only a
participant-run test with unchanged real hardware geometry can characterize a
particular session.

## Simple guided workflow verification — 24 July 2026

Version `0.3.0` replaces the default dashboard with one beginner workflow:
participant ID, automatic calibration, independent nine-point validation, a
large live visualizer, and one Stop & save action. The previous dashboard
remains available at `/advanced.html`.

- The final automated suite passed all 26 tests, including the recorder,
  decoder, export, checksums, calibration/accuracy APIs, strict rendered-target
  handling, session ownership, pending-start finalization, and the new simple
  page.
- A complete browser run used a deterministic synthetic gaze source to finish
  preflight, all nine calibration targets, all nine validation targets, live
  recording, and Stop & save. The saved session contained `samples.jsonl`,
  `samples.csv`, `events.jsonl`, `metadata.json`, an accuracy report, and a
  checksum manifest; every checksum passed and no `.partial` file remained.
- Target coordinates sent to the backend were measured from the actual rendered
  dot centres in the fullscreen viewport. This avoids treating coordinates
  inside the inset target panel as whole-screen coordinates.
- The production page was then opened at `http://127.0.0.1:5174/` with the real
  Eye Tracker 5 connected. It reported Tracker ready, fresh samples, no active
  session, and an observed stream rate of about `33.11 Hz`. The simple page and
  the preserved advanced page both loaded successfully.
- Deployment copied only program files into the active project. All 40 existing
  recording files matched before and after by relative path, byte size, and
  SHA-256; there were no `.partial` files.

The synthetic run verifies workflow control and saving, not physical accuracy.
No automated process can look at the targets for a participant. A participant
must complete the real calibration and validation while the tracker and monitor
remain fixed; the resulting report describes that run and is not a medical,
scientific, or Tobii certification.

## Separate short accuracy-test verification — 29 July 2026

Version `0.4.0` adds **Calibrate & test accuracy** as a separate beginner
action. It creates and finalizes its own `accuracy-check` session and never
enters task recording.

- The final automated suite passed all 33 tests. Coverage includes the decoder,
  recorder and checksums; exact-session ownership; calibration-start/cancel and
  accuracy-start/stop races; rendered target geometry; the simple recording
  path; and the separate quick-test path.
- A full synthetic quick-protocol lifecycle completed all seven fixed-time
  captures: five scored positions and two explicit centre anchors. The backend
  produced five-point accuracy/precision/validity aggregates, role-based centre
  repeat shift, the correct `7 / 5 / 2` protocol counts, a session-linked
  accuracy report, and a finalized checksum-covered artifact.
- The quick path has no gaze-to-target dwell gate. Each visible target uses a
  fixed 300 ms settle and 1,200 ms capture in production, so capture is not
  delayed until the measured gaze is already accurate.
- The server rejects malformed quick-protocol labels, roles, target counts,
  anchor positions, and quadrant layouts. A completed report can be recovered
  only when its raw-session ID and report artifact both belong to the exact
  active diagnostic session.
- Deployment stopped the old backend before copying. All 49 deployed program
  files matched the v0.4.0 source by SHA-256. All 88 existing recording files
  (314,025,046 bytes) were preserved, with no `.partial` file; the one file held
  open by another application also matched its session checksum manifest.
- After restart, the real ET5 path reported a new server start time
  `2026-07-29T07:47:59.124Z`, connected daemon, fresh samples at about
  `33.11 Hz`, no active session, and both the quick-test entry and result view.
  The new backend ownership guard was also confirmed active.

This verifies software control, scoring, persistence, deployment, and the live
hardware data path. It does not substitute synthetic gaze for a person's eyes
or claim a physical accuracy result. The operator must now run
**Calibrate & test accuracy** while the participant looks at the real targets;
that saved report is the measurement for that participant and setup.

## Visual-report implementation/static-test status — 29 July 2026

Version `0.5.0` adds an on-screen target-to-gaze report and client-side PNG
download to both the completed standalone short test and the completed
advanced standard accuracy test. This subsection records implementation and
static-test scope only. It does **not** claim a new participant-facing live
hardware verification.

The implemented report model preserves the completed report's target
coordinates, median gaze positions, stored sample-cloud subset, per-point
measurements, aggregate outcome, centre-anchor roles, recorded viewport aspect
ratio, and provenance. The short map shows only its five scored positions and
reports centre-anchor shift separately. Its legend distinguishes target rings,
translucent analyzed binocular sample dots, median-gaze diamonds, and
target-to-median connectors. Pixel units are explicitly labelled `CSS
viewport px`.

The PNG export uses a fixed-resolution browser canvas and a sanitized filename:

```text
ET5_accuracy_<participant-id>_<YYYYMMDDTHHMMSSZ>_<first-8-test-id>.png
```

Static regression coverage checks the presence of the visual-report controls,
truthful labels and report inputs; it cannot prove that a particular browser
completed a download, that a human looked at the correct targets, or that the
physical tracker achieved a stated accuracy. The saved
`accuracy-test_<test-id>.json` remains the authoritative numeric artifact.

Before calling this feature live-verified for a study computer, an operator
must complete one real short test and one real advanced test, compare plotted
targets/medians and displayed metrics with their saved JSON, download each PNG
through the study browser, confirm the file in the browser's Downloads
location, and inspect its participant/test/time/protocol/viewport provenance.
Record those observations here afterward. No such new v0.5.0 browser-download
or participant-run observation is claimed in this section.

The report and PNG remain local experimental diagnostics, not a certified
accuracy percentage. Rendering them does not warp, snap, smooth, or correct
raw gaze.
