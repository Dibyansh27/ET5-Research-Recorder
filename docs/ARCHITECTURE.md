# Runtime architecture

```text
ET5 USB 2104:0313
    │ USB/IP (current BUSID discovered at START)
    ▼
WSL2 / libusb
    │
    ▼
patched tobiifreed, non-root service user
    │ ws://127.0.0.1:7081 (binary frames)
    ▼
Windows Node 22 recorder (normal user)
    ├── http://127.0.0.1:5174 (UI + local API)
    └── recordings/ (CSV, NDJSON, accuracy JSON, metadata/checksums)
```

## Trust and privilege boundaries

- Windows UAC is limited to WSL/usbipd installation, persistent bind, and
  recording/restoring competing Tobii runtime services.
- WSL service control is invoked through the distro's root account because
  noninteractive WSL does not reliably expose a systemd user D-Bus. The daemon
  unit immediately runs as the configured normal Ubuntu user; USB is granted
  through supplementary group `tobii`.
- The daemon and HTTP listeners bind IPv4 loopback only. There is no remote API
  or authentication boundary because no non-loopback listener is intended.
- The PowerShell launcher owns a session state file and tracks exact Windows
  Node/WSL keepalive PIDs. STOP validates process identity before termination.
- The recorder finalizes an active session before any service or USB teardown.

## Reproducible runtime

- Upstream commit is exact and immutable in configuration.
- A source patch must apply cleanly; build fails closed otherwise.
- Upstream `flake.lock` pins build dependencies.
- The daily Windows Node 22 archive is version-pinned and SHA-256 verified
  against the official Node.js release files.
- The Nix output link retains the daemon closure against garbage collection.
- Daily START performs no source update or compilation.

## Reliability patch invariants

- A 1,024-entry single-producer/single-consumer gaze ring reports and skips
  overwritten entries rather than rebroadcasting stale slots.
- One daemon I/O mutex serializes the USB poller against main-loop socket,
  command, calibration, core, and callback activity.
- An atomic main-loop waiting flag prevents the continuously polling USB thread
  from starving socket commands. Live testing showed immediate client service
  and no ring overrun after this fairness guard was added.
- `forwardCommand` is called only while the main loop owns that mutex and must
  not relock the nonrecursive mutex.
- Calibration frames have an 8,192-byte session output buffer.

These reduce known failure modes but do not make the pipeline validated or
lossless. Frame/timestamp diagnostics remain mandatory.

## Calibration and accuracy-test path

Version 0.5.0 keeps device calibration, independent measurement validation,
and actual task timing separate while presenting a guided beginner recording
workflow plus a separate short diagnostic:

1. After the participant ID is accepted, the browser creates the recorder
   session and changes its context to `setup` before calibration. This ensures
   all setup, calibration, validation, and task samples/events share one
   evidence set.
2. A preflight gate uses the throttled server-sent-event preview to require
   reliable binocular visibility. It does not estimate target accuracy.
3. The browser presents nine fixed fullscreen calibration positions in a
   seeded randomized order. For each position, an 800 ms both-eye visibility
   hold gates an explicit daemon calibration-point command. The dot fades only
   after that command returns. Because this occurs before a new calibration is
   available, disappearance means device point collection succeeded; it is not
   target-to-gaze proof.
4. The daemon finishes calibration, and the recorder saves the resulting blob
   as a participant-labelled profile for the current device session.
5. The browser starts custom protocol `et5-simple-nine-point-v1` in mode
   `simple-nine-point-dwell` with a new seeded random order over the same nine
   positions. A short binocular gaze dwell near the active target gates each
   request, but the Node service owns the authoritative 300 ms settle and
   1,200 ms capture periods.
6. During capture, the service updates session phase/target context and feeds
   every decoded full-rate daemon sample to the synchronous accuracy engine.
   The browser preview is never the scored sample source.
7. The engine counts all validity states transparently, but computes primary
   per-point target error, robust gaze centre, RMS sample-to-sample precision,
   and radial spread only from finite samples where both eyes are valid.
   Duplicate hardware frames are retained as integrity evidence but excluded
   from scoring and sufficiency. Dropped-frame, duplicate, invalid, and
   monocular gaps break the sample-to-sample precision chain.
8. The recorder aggregates all nine points, applies explicitly labelled local
   experimental criteria, and writes `accuracy-test_<test-id>.json`. Only a
   passing result changes context to `recording`, emits
   `actual_recording_started`, opens the large visualizer, and starts the
   browser task timer at zero.
9. On session finalization, the validation artifact is listed in
   `metadata.json` and included in `checksums.sha256` with the raw samples and
   event stream.

The separate **Calibrate & test accuracy** path creates a dedicated session
labelled `accuracy-check`, performs the same eye-position gate and a fresh
nine-point calibration, and then runs custom protocol
`et5-quick-accuracy-v1` in mode `five-point-plus-center-drift`. Its ordered
presentations are a centre anchor, five scored positions (four randomized
outer positions plus centre), and a final centre anchor. All seven
presentations use a fixed 300 ms settle and 1,200 ms capture; there is no
gaze-to-target dwell gate and no live-gaze feedback during scoring. This
avoids conditioning the sample cloud on gaze already being near the target.

The backend validates the quick protocol shape, aggregates the five scored
positions using the same raw-sample validity and integrity rules, and derives
centre repeat shift from the first and last explicit centre anchors. The
repeat shift is informational because version 0.5.0 does not impose a generic
study-independent threshold. After report persistence, the browser emits a
completion event, finalizes this exact owned session and its checksum manifest,
then shows the result. It never emits `actual_recording_started`, opens the
task visualizer, or leaves the diagnostic session running.

The validation requires an active evidence session, a newly completed
calibration, and a stable fullscreen viewport. Leaving fullscreen or changing
viewport dimensions cancels the attempt. Live gaze feedback is not rendered
during scored capture. The simple workflow supplies no physical display
geometry, so its report uses viewport pixels and viewport-diagonal fractions.

The optional technical dashboard at `/advanced.html` retains the v0.2.0
standard 34-target protocol: a centre anchor, two independently randomized
4-by-4 blocks, and a final centre anchor. It also retains optional all-or-none
display width, display height, and viewing-distance inputs for documented
display-plane millimetre and visual-angle derivations. Those advanced controls
are not part of the default beginner workflow.

## Visual report and PNG-export path

Version 0.5.0 renders a visual report after every completed standalone short
accuracy test and every completed advanced standard accuracy test. The browser
builds both the visible report and the downloadable image from the completed
accuracy-report object; it does not rescore the raw stream or send coordinates
through a correction stage.

The plot preserves the recorded viewport aspect ratio and normalized
coordinates. A target ring marks `target_norm`, translucent sample dots come
from `sample_cloud_norm`, a diamond marks `median_gaze_norm`, and a connector
shows target-to-median bias. The quick report distinguishes the two
`center_anchor` presentations by keeping them out of the five-scored-position
map and reporting their repeat shift/counts separately. Pixel labels say `CSS
viewport px`; viewport-diagonal fractions remain the accompanying
resolution-normalized measure.

`sample_cloud_norm` is intentionally bounded for report size. If
`sample_cloud_truncated` is true, only the stored cloud subset is plotted, while
the accuracy, precision, counts, and validity values still describe the
engine's complete analyzed sample set. Therefore the report renderer never
derives counts or validity by counting plotted dots.

The fixed-resolution PNG contains visible participant, test, completion-time,
protocol, viewport, source-session/JSON, and local-experimental provenance. Its
sanitized download name is:

```text
ET5_accuracy_<participant-id>_<YYYYMMDDTHHMMSSZ>_<first-8-test-id>.png
```

Export uses a browser-generated PNG download, so the file normally goes to the
browser's Downloads location and is not automatically added to the recording
directory, `metadata.json`, or `checksums.sha256`. The persisted
`accuracy-test_<test-id>.json` remains the authoritative numeric artifact; the
PNG is a presentation derivative.

There is intentionally no correction stage after aggregation. Scored targets
are never used to warp, clamp, or snap the raw gaze stream. A poor diagnostic
result calls for physical setup review, repositioning, recalibration, and an
independent retest.

## Live visualization paths

After the simple validation passes, the default page consumes the throttled
server-sent-event preview and draws a large fullscreen combined-gaze marker and
recent trail. It also displays normalized gaze, left/right pupil diameter,
eye-validity state, observed sample rate, and backend saved-sample count. Canvas
edge constraints and trail styling affect only this preview; the backend keeps
the full-rate decoded stream, including out-of-bounds coordinates, unchanged.

The optional `/advanced.html` **Gaze lab** consumes the same preview and adds
source selection, optional per-eye ghosts, and visual controls. Both
visualization paths are display aids. Neither alters samples, writes a
correction, or produces an accuracy result, and neither can replace the
independent backend-scored validation.
