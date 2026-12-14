# Daily acquisition procedure

Use the same written procedure for pilot and study sessions. Do not improvise
around a failed health check.

## Before the participant arrives

1. Confirm the study is authorized to use this hardware and experimental
   software; see [RESEARCH_NOTICE.md](../RESEARCH_NOTICE.md).
2. Confirm Windows date/time and time zone.
3. Confirm adequate disk space and the approved data destination.
4. Mount the tracker rigidly and centered relative to the recorded display.
5. Do not move the display or tracker after calibration.
6. Set browser zoom to **100%** and keep it unchanged for the session.
7. Connect the tracker and wait several seconds.
8. Double-click `START_EYE_TRACKER.cmd`.
9. Approve UAC if asked. START may temporarily stop only currently running
   Tobii runtime services so WSL can claim the USB device.
10. Wait for `FULL DATA PATH IS READY`. This requires all of the following:
   Ubuntu sees `2104:0313`, the daemon listens on loopback, the recorder is
   connected, and at least one live 392-byte gaze sample has been decoded.
11. Double-click `CHECK_STATUS.cmd`. Do not record unless all runtime checks
    pass.

## Participant positioning

- Seat the participant comfortably before calibration.
- Keep both eyes within the trackbox indicator.
- Reduce avoidable reflections and extreme backlighting.
- Record whether glasses/contact lenses are worn if permitted by the protocol.
- Avoid changing display scaling, resolution, orientation, or monitor choice.
- Record tracker serial, computer/display identity, project schema, and relevant
  environmental metadata.

Tobii publishes an approximate ET5 operating distance of 45–95 cm, but this is
gaming-product guidance rather than validation for this pipeline. See the
[Tobii FAQ](https://help.tobii.com/hc/en-us/articles/212824889-Frequently-asked-questions).

## Start the simple guided workflow

1. Open <http://127.0.0.1:5174> on the intended tracked display.
2. Confirm the connection status reports that the tracker is ready.
3. Enter a pseudonymous participant ID such as `P-001`. Avoid names and
   unnecessary direct identifiers.
4. Click **Calibrate & start recording** once and allow fullscreen.
5. Keep the display, browser zoom, scaling, orientation, tracker mount, and
   participant position unchanged until the workflow is complete.

The application creates the backend session before calibration and records the
setup phase immediately. This preserves calibration targets, validation
targets, timing, raw gaze/pupil samples, events, and the result in one evidence
set. The visible task timer starts only after the independent validation
passes; it is not the duration of the underlying evidence session.

## Separate short calibration and accuracy test

Use this when the operator needs a quick diagnostic without beginning a task
recording:

1. Open <http://127.0.0.1:5174>, enter the coded participant ID, and click
   **Calibrate & test accuracy**.
2. Keep the participant and physical setup fixed while the eye-position check
   and fresh nine-point device calibration complete.
3. Follow the glowing short-test targets. There are five scored screen
   positions and two centre-repeat captures. Each target uses a fixed 300 ms
   backend settle followed by a fixed 1,200 ms full-rate capture.
4. Do not reveal live gaze feedback, leave fullscreen, resize, change browser
   zoom, or change monitor/display settings.
5. After the last capture, wait for the full-screen result. The dedicated
   diagnostic session is finalized automatically and its exact folder is
   displayed.

This path never opens the recording visualizer or begins task timing. Its
fixed capture interval deliberately does not wait for gaze to enter a target,
so an inaccurate sample cloud remains visible in the result instead of being
selected away.

The result reports median and worst target error, RMS precision,
binocular-valid analyzed coverage, and centre repeat shift. Error and precision
are in CSS viewport pixels and viewport-diagonal fractions unless complete
physical geometry is supplied through a separate validated protocol. Centre
repeat shift is informational and is not part of the default pass decision.
Both a pass and a recalibration recommendation are saved outcomes.

Version 0.5.0 also shows a visual report after every completed short test. On
its viewport map, the five scored positions are shown: a ring is the presented
target, translucent dots are the stored subset of analyzed both-eye-valid
samples, a diamond is the median gaze position, and the connector shows
target-to-median bias. The two centre anchors remain in the saved JSON/count
summary and their repeat shift is a separate informational metric. If a point
reports `sample_cloud_truncated`, the plot is only a display subset; the
numeric metrics still use the complete analyzed sample set. Do not estimate
validity by counting plotted dots.

Click **Download report as PNG** to keep the visual summary. The browser
normally places it in **Downloads**, using:

```text
ET5_accuracy_<participant-id>_<YYYYMMDDTHHMMSSZ>_<first-8-test-id>.png
```

A browser configured to ask where each download is saved may show a save
prompt. The image carries participant, test, UTC completion time, protocol,
viewport, source-session and experimental-scope provenance. It is not written
automatically into the finalized recording folder. The checksum-covered
`accuracy-test_<test-id>.json` in that folder remains the authoritative
numeric artifact.

## Automatic calibration

1. The eye-position check first waits for reliable both-eye visibility.
2. Nine dots remain in fixed positions. The centre target glows first, then
   the remaining eight are shown in a randomized order.
3. Ask the participant to move only their eyes to the glowing dot and hold
   naturally. No operator or participant click is required.
4. The progress ring fills while both eyes remain visible. The device collects
   the point, then that dot fades while the remaining dots stay in place.
5. After point nine, the application finishes and saves the calibration profile
   automatically.

Pre-calibration gaze cannot be assumed accurate enough to decide whether it
already reaches a requested screen point. Therefore, disappearance in this
stage means the device accepted point collection while both eyes were stable;
it is not an accuracy pass. The independent validation below performs the
target-to-gaze check.

## Independent nine-dot validation

1. Validation starts automatically with a fresh randomized order over the nine
   fixed positions.
2. The participant looks at the glowing target. The application requires
   binocular calibrated gaze to reach and dwell near it.
3. The Node backend then owns the static settle/capture interval and collects
   full-rate samples. The browser's throttled live preview is only the dwell
   gate; it is not the source of scored samples.
4. The completed target fades. Continue until all nine points are captured.
5. Do not reveal live gaze feedback, leave fullscreen, resize the viewport, or
   change monitor/display settings during validation.

Only a report that meets the project's local experimental checks opens the
recording screen. These checks are not Tobii certification, proof that the
consumer tracker is a validated research instrument, or a substitute for the
study's predefined accuracy/data-quality and exclusion rules.

If validation fails, review eye visibility, seating, mount stability,
reflections, lighting, and the selected display/resolution/scaling. Then choose
**Calibrate again**. The same session remains active so the failed attempt and
retry remain in the evidence. Never move, clamp, snap, or warp gaze toward
targets to make a test pass. Repositioning, recalibration, and a fresh
independent validation are the corrective workflow.

Recalibrate after a failed check, major posture change, tracker/display
movement, display configuration change, or reconnect. Document the reason in
the study log or use the technical dashboard's marker controls when the
protocol requires an in-stream marker.

Do not compare normalized gaze to CSS/page coordinates unless the stimulus
fills the same calibrated display region. Do not clip out-of-bounds gaze before
quality assessment.

## Actual task recording

1. After validation passes, the large live visualizer opens automatically and
   the task timer begins at `00:00:00`.
2. Confirm the **Recording** indicator, coded participant ID, live sample count,
   eye-validity readout, and pupil readouts.
3. Run the task. The visualizer is a throttled display aid; it does not smooth,
   snap, or otherwise change the full-rate stream written by the backend.
4. If the tracker disconnects, stop the task, preserve the partial data, and
   document the interruption. Do not silently merge acquisition across a
   device reset.
5. Click **Stop & save** and wait until the application displays the finalized
   session directory. Do not close the page or unplug the tracker while the
   saving overlay is visible.

The device timestamp is not UTC. Use recorder host timestamps/events for host
events, and validate synchronization separately when another acquisition
computer is involved.

Do not refresh, close, or navigate away from the recorder during an active
session. After an accidental calibration reload, restart calibration or stop
and save the setup data. A task-recording reload reconnects the live view but
restarts the visible timer from reload time; treat it as a documented
interruption and do not interpret that restarted display as continuous task
duration.

Every finalized session is stored under:

```text
<et5-research-recorder folder>\recordings\<session folder>\
```

The confirmation dialog shows the actual directory. It includes raw CSV/NDJSON
samples, events, the nine-dot validation artifact, metadata, and checksums.

## Optional technical dashboard

Trained operators can open <http://127.0.0.1:5174/advanced.html> for the former
technical dashboard, detailed status/context controls, calibration-profile
management, Gaze lab, and the standard 34-target accuracy protocol. It is
optional for the simple workflow. Do not open its gaze feedback or change
context while simple calibration/validation is running. Every completed
advanced accuracy test also opens a target-to-gaze visual report and provides
**Download visual report (PNG)**. Its plot uses the same target/sample/median
legend, recorded viewport geometry, and CSS-viewport units described above.

## End of session/day

1. Confirm the UI session is stopped.
2. Double-click `STOP_EYE_TRACKER.cmd`.
3. STOP sends an idempotent session-stop request and waits up to two minutes for
   flushing and checksums before stopping any process.
4. If finalization times out, STOP deliberately leaves services running. Retry
   STOP; preserve any `.partial` file and follow the recovery guide.
5. Wait for `SAFE STOP IS COMPLETE`.
6. Only then unplug the tracker or use normal Tobii software.
7. Check the new recording and metadata files without modifying the originals.
   Each completed test has an `accuracy-test_<test-id>.json` sidecar, which is
   listed in `metadata.json` and covered by `checksums.sha256`.
8. If a PNG was downloaded, remember that it is in the browser's Downloads
   location rather than the checksum-covered session directory. Treat it as a
   presentation copy and retain the JSON/raw session as the source evidence.
9. Copy the approved files to encrypted storage and follow the retention plan.

STOP does not shut down all WSL distributions. It stops only project services,
detaches the current ET5 BUSID, terminates only its tracked WSL keepalive, and
restores exactly the Windows Tobii services recorded at START.

Neither the on-screen report nor its PNG is a certified accuracy percentage.
The pass/review label applies local experimental criteria only. Report
generation does not fit a correction, move gaze toward targets, or alter any
saved sample.
