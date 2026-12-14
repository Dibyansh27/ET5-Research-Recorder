# ET5 Research Recorder

> Unofficial software prototype. See the [validation and use limitations](RESEARCH_NOTICE.md) before working with hardware. The automated tests use simulated inputs.

![Local session setup](docs/recorder.jpg)

ET5 Research Recorder is a local Windows 11 application that records the gaze
sample exposed by the experimental `Aetherall/tobiifree` Linux daemon. It gives
a beginner three repeatable actions after one-time setup:

1. `START_EYE_TRACKER.cmd`
2. `CHECK_STATUS.cmd`
3. `STOP_EYE_TRACKER.cmd`

The local interface opens at <http://127.0.0.1:5174>. The USB daemon listens
only at `ws://127.0.0.1:7081`. No cloud account or remote listener is created.

For the complete click-by-click procedure, start with
[BEGINNER-GUIDE.md](BEGINNER-GUIDE.md).

Version 0.5.0 gives the default page two simple choices:

1. **Calibrate & start recording** runs the existing guided nine-point
   calibration, independent nine-point validation, large live visualizer, and
   Stop & save recording workflow.
2. **Calibrate & test accuracy** runs a separate short diagnostic: a fresh
   nine-point calibration followed by five scored screen positions and two
   centre-repeat captures. It saves and closes its own diagnostic session,
   then shows a visual target-to-gaze report with target error, precision,
   binocular-valid coverage, worst error, and centre-repeat shift. It never
   starts task recording.

The application starts the backend session before calibration so calibration,
validation, timing, events, gaze, and pupil samples are kept together. The
visible task timer starts only after calibration and the independent validation
pass. During device calibration, a dot disappearing means the device collected
that point while both eyes were visible; it is not proof that pre-calibration
gaze was already accurate. The following validation is the separate check that
requires measured gaze to reach each dot.

Both simple checks report target error, precision, and valid-data coverage
using local experimental criteria. The short test also reports centre-repeat
shift as an informational stability measure. These are not Tobii
certification. A failed check leads to positioning/lighting review and
recalibration; the application never warps, snaps, or corrects saved gaze to
make a result pass.

The earlier technical dashboard and standard 34-target protocol remain
available at <http://127.0.0.1:5174/advanced.html> for trained operators. They
are optional and are not required for the beginner recording path.

## Read this before collecting data

This is not an official Tobii SDK or a validated research instrument. Tobii
describes Eye Tracker 5 as a gaming product and its public FAQ says research or
analysis use is contrary to its terms of sale. Do not begin a study until your
institution has reviewed the hardware terms, licensing, ethics, participant
consent, privacy, and the technical validation you will use. Read
[RESEARCH_NOTICE.md](RESEARCH_NOTICE.md) in full.

## Supported computer

- Windows 11 x64 on an Intel or AMD computer
- administrator access for initial WSL/usbipd installation
- hardware virtualization enabled
- Ubuntu 24.04 under WSL2
- internet during the first build
- Tobii Eye Tracker 5 in runtime mode (`2104:0313`)

Windows on ARM is not supported by the pinned upstream flake. A project folder
can be copied to another compatible PC, but every PC still needs the one-time
OS and USB setup.

## First use on each PC

1. Connect the Eye Tracker 5.
2. Double-click `SETUP_FIRST.cmd`.
3. Accept the Windows administrator prompt.
4. Restart Windows only if the WSL or usbipd installer asks.
5. If Ubuntu opens for the first time, create an Ubuntu username and password.
6. Rerun `SETUP_FIRST.cmd` after any required restart.
7. Enter the Ubuntu password when `sudo` asks. No characters are displayed
   while typing a Linux password; that is normal.
8. Wait for the pinned daemon, reliability patch, tests, and Node 22 runtimes to
   build successfully.

Detailed instructions: [docs/INSTALL.md](docs/INSTALL.md).

## Every recording day

1. Connect and position the ET5.
2. Double-click `START_EYE_TRACKER.cmd` and accept UAC if Windows Tobii runtime
   services need to be paused.
3. Wait for `FULL DATA PATH IS READY`.
4. At <http://127.0.0.1:5174>, enter a coded participant ID and click
   **Calibrate & start recording**.
5. Keep the browser fullscreen and follow the glowing calibration and
   validation dots until the large live visualizer opens.
6. Record the task, then click **Stop & save** and wait for the saved-folder
   confirmation.
7. Double-click `STOP_EYE_TRACKER.cmd` before unplugging the device.
8. Confirm `SAFE STOP IS COMPLETE`.

Use 100% browser zoom, and do not refresh, close, or navigate away while a
session is active.

## Run only the short calibration and accuracy test

1. Start the tracker normally and open <http://127.0.0.1:5174>.
2. Enter the coded participant ID.
3. Click **Calibrate & test accuracy**.
4. Keep the browser fullscreen and follow the nine calibration dots.
5. Look at each glowing accuracy point until it is captured. The centre is
   repeated automatically to measure repeat shift.
6. Read the full-screen result. The test finalizes automatically and shows the
   exact saved session folder; no separate Stop & save click is required.

The accuracy capture uses fixed timing at every target. It does not wait for
the measured gaze to enter the target before scoring, which avoids selecting
only already-good samples. The displayed pixel values are CSS viewport pixels,
not physical millimetres or visual angle.

Every finalized session is stored under
`<et5-research-recorder folder>\recordings\<session folder>`. The save dialog
displays that session's exact directory. See
[docs/DAILY-USE.md](docs/DAILY-USE.md) and
[DATA_DICTIONARY.md](DATA_DICTIONARY.md). The completed real-device acceptance
check is recorded in [docs/LIVE-VERIFICATION.md](docs/LIVE-VERIFICATION.md).

## Visual accuracy reports and PNG downloads

Every completed short accuracy test and every completed standard accuracy test
in the optional advanced dashboard now opens a visual report. The
screen-coordinate plot uses:

- a ring for the displayed target;
- small translucent dots for the stored subset of analyzed, both-eye-valid
  gaze samples;
- a diamond for the median gaze position; and
- a connector from the target to that median gaze position.

Measurements labelled `CSS viewport px` use browser viewport pixels, not
physical display millimetres or native panel pixels. The viewport-diagonal
percentage is the resolution-normalized companion value. The short-test map
plots its five scored positions; the two centre anchors remain in the saved
JSON and captured-count summary, with their repeat shift shown as an
informational metric.

Click **Download report as PNG** on the simple result, or **Download visual
report (PNG)** in the advanced result. The browser writes a file such as:

```text
ET5_accuracy_<participant-id>_<YYYYMMDDTHHMMSSZ>_<first-8-test-id>.png
```

The file normally appears in the browser's **Downloads** folder; a browser
configured to ask for every download may show a save prompt instead. The image
includes participant/test/time/protocol/viewport provenance and the
local-experimental disclaimer. It is a shareable visual summary only. The
checksum-covered `accuracy-test_<test-id>.json` inside the finalized recording
folder remains the authoritative numeric report. Keep that JSON with the raw
session when auditing or analyzing results.

Do not convert the plotted error into an invented “accuracy percentage.” The
verdict applies only the documented local experimental criteria; it is not
Tobii certification or proof that the device is a validated research
instrument. Report rendering does not warp, snap, smooth, or otherwise correct
recorded gaze.

## What setup installs

- official WSL2/Ubuntu and usbipd-win prerequisites;
- a clean tobiifree checkout at commit `d303e47...` under the Ubuntu user's
  private application-data directory;
- the checked source patch documented in `patches/README.md`;
- a Nix-built daemon, plus an official Windows Node.js 22 archive verified by
  its pinned SHA-256;
- a restricted udev group/rule for USB `2104:0313`;
- two system services that execute as the normal Ubuntu user, not root.

The services are intentionally disabled at boot. START and STOP control them
through WSL without depending on an interactive Ubuntu terminal. Daily STOP
does not call `wsl --shutdown` and never touches firmware.

## Troubleshooting

Run `CHECK_STATUS.cmd`, then consult
[docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md). Logs are stored under
`%LOCALAPPDATA%\ET5ResearchRecorder\logs`; Linux service logs are available via
`journalctl` commands documented there.

## Sources

- [Microsoft: install WSL](https://learn.microsoft.com/en-us/windows/wsl/install)
- [Microsoft: connect USB devices to WSL](https://learn.microsoft.com/en-us/windows/wsl/connect-usb)
- [usbipd-win WSL documentation](https://github.com/dorssel/usbipd-win/wiki/WSL-support)
- [Official Nix installation](https://nixos.org/download/)
- [Pinned tobiifree source](https://github.com/Aetherall/tobiifree/tree/d303e47fa1a6cac452eedd157d3efb0dd08e3732)

License and attribution: [LICENSE](LICENSE) and
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
