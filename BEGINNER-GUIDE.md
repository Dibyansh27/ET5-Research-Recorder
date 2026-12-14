# Beginner guide: from USB connection to research files

This guide is for Tobii Eye Tracker 5 serial `DEVICE-SERIAL`. Read
`RESEARCH_NOTICE.md` before collecting anyone's data. This is an unofficial,
experimental community-driver pipeline, not a Tobii Pro SDK or validated
research instrument.

## Important idea: do not save a BUSID

A BUSID such as `1-7` is only the device's current USB location. It can change
after reconnecting the tracker, restarting Windows, or using another PC. You do
not need to find, remember, or type it. Every START discovers the tracker using
USB ID `2104:0313` and the configured serial number.

## Part 1 — one-time setup on this PC

1. Keep the whole `et5-research-recorder` folder together in a permanent local
   location. Do not move it after setup.
2. Connect the Eye Tracker 5 directly to the PC and wait about ten seconds.
3. Close Tobii Experience if it is visibly open. The launcher can safely pause
   the required background runtime services when Windows reports the USB device
   busy.
4. Double-click `SETUP_FIRST.cmd`.
5. When Windows asks whether the helper may make changes, click **Yes**.
6. If Windows says a restart is required, restart, reconnect the tracker, and
   double-click `SETUP_FIRST.cmd` again.
7. If Ubuntu opens for its first launch, create a Linux username and password.
   This password is separate from the Windows PIN/password.
8. When the terminal shows `[sudo] password for ...`, type the Ubuntu password
   and press Enter. Nothing appears while typing—not even dots or stars. That is
   normal.
9. Leave setup running while it downloads the pinned source/runtime, applies
   the reviewed patch, runs tests, and builds the daemon. The first run can take
   several minutes.
10. Continue only when the window says **ONE-TIME SETUP IS COMPLETE**.

Setup is required once on every compatible Windows 11 x64 PC. Copying this
folder to another computer does not copy WSL, usbipd, permissions, or compiled
runtime files.

## Part 2 — start the tracker each recording day

1. Mount the tracker rigidly, centred below the intended monitor.
2. Do not move the tracker or monitor after calibration.
3. Connect the tracker and wait about ten seconds.
4. Double-click `START_EYE_TRACKER.cmd`.
5. Click **Yes** if UAC asks permission to pause the currently running Tobii
   gaming-runtime services.
6. Wait for **FULL DATA PATH IS READY**. This message is shown only after the
   USB device is visible in Ubuntu, the patched daemon is connected, and the
   recorder has decoded at least one real gaze sample.
7. The simple recorder should open at <http://127.0.0.1:5174>. If it does not,
   open that exact address in a browser.
8. Optionally double-click `CHECK_STATUS.cmd`. Do not collect data unless it
   ends with **ALL RUNTIME CHECKS PASSED**.

Only the local PC can reach ports 5174 and 7081. No cloud upload is performed.

## Part 3 — position the participant

1. Seat the participant comfortably at a stable distance from the display.
2. Centre the chair and participant in front of the tracker. Keep the head in a
   natural position rather than leaning toward a target.
3. Reduce strong backlight and reflections. Note glasses or contact lenses only
   if the approved protocol permits it.
4. Put the browser on the monitor tracked by the ET5. The application enters
   fullscreen automatically after the participant ID is submitted.
5. Set browser zoom to **100%** before starting.
6. Do not change monitor, resolution, orientation, scaling, browser zoom,
   tracker mount, or seating during calibration, validation, or recording.
7. Do not refresh, close, or navigate away from the recorder while a session
   is active.

The software cannot independently measure monitor width, height, tilt, or the
tracker-to-screen transform. Therefore, do not claim millimetre or visual-angle
accuracy until the physical geometry has been measured and separately
validated.

## Part 4 — enter the ID and start the one-click workflow

1. Open <http://127.0.0.1:5174>. The top-right status should report that the
   tracker is ready.
2. In **Participant ID**, enter a code such as `1`, `4`, or `P-001`. Use 1–64
   letters, numbers, dots, underscores, or hyphens. Do not enter a name or
   other direct identifier.
3. Click **Calibrate & start recording** once.
4. Allow the browser to enter fullscreen and keep that window on the tracked
   monitor.
5. Wait for the automatic eye-position check. It advances when both eyes have
   been visible reliably; no click is needed.

The backend recording session starts internally before the first calibration
dot. This is intentional: setup, calibration, validation, timing, events, gaze,
and pupil samples all remain in one evidence set. The visible task timer does
**not** start yet. It starts at `00:00:00` only after calibration and the
independent validation pass.

### If you want only a short accuracy test

Use the separate **Calibrate & test accuracy** button instead of
**Calibrate & start recording**:

1. Enter the same kind of coded participant ID.
2. Click **Calibrate & test accuracy** once.
3. The application creates a dedicated `accuracy-check` session. It does not
   enter the task-recording visualizer.
4. Complete the same automatic eye-position check and fresh nine-point
   calibration described in Part 5.
5. The short accuracy test then presents seven captures: five scored screen
   positions plus a centre capture before and after them for an informational
   repeat-shift measure. The four outer positions are randomized.
6. Keep looking at each glowing point until it fades. Every point uses the
   same fixed settle and capture duration; the software does not wait for the
   measured gaze to become correct before it starts scoring.
7. After the last point, the application finalizes the diagnostic session
   automatically and opens a full-screen result. You do not need to click
   **Stop & save**.

The complete short path normally takes roughly half a minute after the
participant is positioned, although eye visibility and calibration collection
can make it longer. Do not move the participant, tracker, monitor, or browser
between calibration and the test.

The result shows:

- median target error in viewport pixels and as a fraction of the viewport
  diagonal;
- worst scored-position error;
- RMS sample-to-sample precision, where a smaller value means a steadier gaze
  sample cloud;
- analyzed binocular-valid sample coverage, where a higher value is better;
- centre repeat shift, which is informational and is not currently a pass
  criterion;
- captured and scored position counts.

Below those measurements, the visual report plots the actual tested viewport:

- only the five positions used in the pass/review verdict appear on the map;
- the ring is the target shown to the participant;
- each small translucent dot is one stored, analyzed both-eye-valid gaze
  sample;
- the diamond is the median gaze position for that target; and
- the line between the ring and diamond shows the direction and size of the
  target-to-median error.

The cloud is a display subset when the report says it was truncated. Numeric
metrics still use the complete analyzed sample set. Do not count plotted dots
to reconstruct validity or sample totals; use the report measurements and
saved JSON instead. Values labelled `CSS viewport px` are browser viewport
pixels, not physical millimetres, viewing angle, or native monitor pixels.
The two centre-repeat anchors remain in the captured-count summary and saved
JSON; their shift is reported separately as an informational metric.

**Accuracy check passed** means that this run met the application's documented
local screening criteria. **Recalibration recommended** is still a valid,
saved result; review position, eye visibility, lighting, reflections, and
mount stability, then use **Calibrate & test again**. It does not mean the
device is broken. The result is not an official Tobii score or proof of
research-grade validity.

To keep an image of the result:

1. Click **Download report as PNG** after the test completes.
2. Wait for the message confirming the downloaded filename.
3. Open the browser's **Downloads** folder. If the browser is configured to ask
   where each file is saved, use the folder chosen in that save prompt.
4. Expect a sanitized name in this form:

   ```text
   ET5_accuracy_<participant-id>_<YYYYMMDDTHHMMSSZ>_<first-8-test-id>.png
   ```

The image prints the participant code, test ID, completion time, protocol,
viewport, session/source filename, measurements, plot legend, and experimental
warning. It is a convenient visual copy, not the authoritative data artifact.
The `accuracy-test_<test-id>.json` saved inside the finalized recording folder
remains the authoritative numeric report and is protected by the session
checksum manifest.

## Part 5 — follow the nine automatic calibration dots

1. All nine dots appear and stay in fixed screen positions. The centre dot is
   collected first; the remaining eight are automatically randomized.
2. Look at the centre of the glowing dot using your eyes, not a head movement.
   Keep both eyes open and visible to the tracker.
3. The ring fills while both eyes are stable. Keep looking while the tracker
   collects that calibration point.
4. The completed dot fades away. The other dots remain in their original
   positions, and a new dot glows.
5. Repeat until all nine dots have disappeared. The application then finishes
   and saves a participant calibration profile automatically.

No operator click is required. During this first, pre-calibration stage the
software cannot use already-accurate gaze to prove that the participant is
looking at the requested point. A disappearing calibration dot means both eyes
were visible and the device accepted collection for that point. It is **not**
an accuracy result. The separate validation in Part 6 is what checks whether
the newly calibrated gaze reaches known screen targets.

If a dot times out, adjust chair height/distance, lighting, reflections, or eye
visibility and choose **Calibrate again**. Do not move the tracker or monitor.
Choosing **Cancel & save** finalizes the setup/calibration data already
collected instead of discarding it.

## Part 6 — complete the independent nine-dot gaze validation

1. Validation begins automatically after device calibration. The same nine
   screen positions remain visible, but a new randomized order is used.
2. Look at the glowing dot. It does not disappear merely because both eyes are
   present: the newly calibrated gaze must reach the dot and remain there
   briefly.
3. After the dwell is detected, keep looking while the backend settles and
   captures full-rate samples for accuracy, precision, and valid-eye coverage.
4. The dot fades only after that target capture completes. Continue until all
   nine validation targets are gone.
5. Keep the browser fullscreen and do not resize, change display scaling,
   switch monitor, or reveal live gaze feedback during validation. A viewport
   change invalidates the attempt.

Only a completed validation that meets the project's local experimental
criteria opens the recording visualizer. This is a consistent screening rule,
not Tobii certification, proof of research-grade accuracy, or a replacement for
study-specific acceptance/exclusion rules.

If the screen says **Calibration needs another try**, check participant
position, both-eye visibility, lighting/reflections, mount stability, and the
selected display. Then choose **Calibrate again**. The existing session remains
active so the failed attempt and retry stay documented. The software never
makes a failure pass by moving gaze samples toward targets or fitting a hidden
correction. Physical setup review, recalibration, and a new independent test
are the corrective workflow.

## Part 7 — record with the large live visualizer

1. After validation passes, the screen says the calibration is ready and then
   opens the large live gaze visualizer automatically.
2. Confirm the red **Recording** indicator, coded participant ID, and timer.
   The timer starts at zero here; calibration and validation time are not
   counted as task time even though their samples were preserved.
3. Run the participant task. The large marker and trail show the current
   combined gaze preview. The side readout shows normalized gaze, eye validity,
   left/right pupil diameter, sample rate, and saved-sample count.
4. Treat the marker as a visual preview only. The browser preview is throttled,
   and its marker is constrained to the visible canvas edge. The recorder saves
   full-rate gaze and pupil samples without applying that visual constraint,
   smoothing, target snapping, or validation-derived correction.
5. If the tracker disconnects, stop the task and use **Stop & save**. Do not
   silently continue a study trial across a device reset.

If the page is accidentally refreshed during calibration, choose **Restart
calibration** or **Stop & save setup**; the exact active dot cannot be recovered
safely. If it is refreshed during task recording, the live view can reconnect
but its on-screen timer restarts from the reload time. Treat that as a recorded
interruption and stop/save according to the study protocol; do not use the
restarted timer as continuous task duration.

Do not treat `-1`, invalid pupil values, nonzero eye-validity codes, or
out-of-bounds gaze as valid measurements. Apply the validity and present-mask
rules in `DATA_DICTIONARY.md` during analysis.

## Part 8 — stop, save, and find the files

1. Click **Stop & save** once.
2. Keep the page and launcher open while **Saving the recording...** is shown.
3. Continue only when the confirmation says **Your eye data is safe** and shows
   the exact saved session directory.
4. Double-click `STOP_EYE_TRACKER.cmd`.
5. Click **Yes** if UAC asks to restore the Windows Tobii services.
6. Wait for **SAFE STOP IS COMPLETE** before unplugging the tracker.

Every finalized session is a new timestamped directory at:

```text
<et5-research-recorder folder>\recordings\<session folder>\
```

The confirmation dialog displays the actual directory for that session. It
contains:

- `samples.csv` — 79-column table for Excel, R, Python, MATLAB, or SPSS;
- `samples.jsonl` — canonical full-fidelity flat sample records;
- `events.jsonl` — session, setup, calibration, validation, task, and stop
  events;
- `accuracy-test_<test-id>.json` — the completed independent validation report,
  including its protocol, target order, calibration reference, viewport,
  per-point sample clouds, metrics, and local diagnostic checks;
- `metadata.json` — serial, exact driver revision, display area, timing, quality,
  validation artifacts, and finalization information;
- `checksums.sha256` — integrity hashes for finalized data and artifacts.

Calibration profile `.bin` and `.json` files are stored in:

```text
<et5-research-recorder folder>\recordings\calibration-profiles\
```

Keep the originals read-only and analyze a copy.

A PNG downloaded from the result page is stored by the browser in its
**Downloads** location, not automatically inside this checksum-covered session
folder. Copy it beside an analysis copy if useful, but retain the JSON and raw
session as the source record. Never replace the JSON with the PNG.

## Part 9 — optional technical dashboard

The beginner workflow above is the default. Trained operators can open
<http://127.0.0.1:5174/advanced.html> for technical status, manual
session/context controls, calibration-profile management, the fullscreen Gaze
lab, and the earlier standard 34-target accuracy protocol. These controls are
optional. Do not switch into the advanced dashboard in the middle of the
simple calibration/validation workflow. Every completed advanced accuracy test
also shows its screen-coordinate visual report and offers **Download visual
report (PNG)**. The same legend, CSS-viewport units, provenance, JSON-authority,
and local-experimental limitations described above apply.

## Using the same tracker on another PC

1. Safely stop the first PC.
2. Copy the complete project folder to the second Windows 11 x64 PC.
3. Connect the tracker.
4. Run `SETUP_FIRST.cmd` on that PC and complete its UAC/Ubuntu steps.
5. Confirm `config\device.json` contains serial
   `DEVICE-SERIAL`.
6. Run START and CHECK STATUS before collecting data.
7. Run the complete simple calibration and nine-dot validation again because
   the PC, display, USB path, and physical setup changed.

## If something is not ready

Run `CHECK_STATUS.cmd` and follow `docs\TROUBLESHOOTING.md`. Do not use
`usbipd attach --force`, do not hardcode BUSID `1-7`, and do not kill the
recorder while a `.partial` file exists. The safe launchers preserve data and
restore Windows ownership for you.
