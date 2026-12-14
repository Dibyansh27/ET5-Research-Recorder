# Troubleshooting and recovery

Start with `CHECK_STATUS.cmd`. Each layer is reported separately. Do not use
`usbipd bind --force`, unregister Ubuntu, reset a repository, or run firmware
tools as a shortcut.

## No ET5 detected

Expected hardware ID:

```text
2104:0313
```

Run in normal PowerShell:

```powershell
usbipd state
```

If no `InstanceId` contains `VID_2104&PID_0313`, reconnect the device and try a
known working USB port. `2104:0102` is bootloader mode; this project will not
flash firmware or operate the device in that mode.

If multiple `2104:0313` devices are connected, place the intended serial in
`config\device.json`. Never copy a BUSID into configuration; BUSIDs change.

## START shows a blank BUSID or `Required argument missing for --busid`

An older launcher could mistake usbipd's saved record for an unplugged tracker
for a currently connected device. The current launcher ignores records without
a live BUSID, waits up to 15 seconds for Windows to enumerate the reconnected
ET5, and never calls `usbipd attach` with an empty value.

If this message appears, make sure the complete updated project folder is in
use. Unplug only the ET5 USB cable, wait five seconds, reconnect it to the same
port, and run START again. To verify enumeration in normal PowerShell:

```powershell
usbipd list
```

The ET5 row must show a current value such as `1-7` in the BUSID column. Use
the value shown on that PC; do not assume it will always be `1-7`.

## `Device busy` during attachment

START first tries a normal attach. Only if usbipd says Windows is using the
device does the UAC helper record and stop active Tobii runtime services. It
does not stop update services, Windows Biometric Service, or arbitrary
processes.

If the retry remains busy:

1. fully exit Tobii Experience from its system-tray menu;
2. close games or utilities using gaze/head tracking;
3. run START again.

Do not force-bind. If organizational software keeps reclaiming the device, ask
IT or use a dedicated acquisition PC.

## WSL reports `CreateInstance/E_FAIL`, `E_UNEXPECTED`, or error code 6

Check free space on the Windows volume that stores the Ubuntu virtual disk.
This is normally C:, even when the project itself is on D:.

```powershell
Get-PSDrive C
```

Keep at least 10 GiB free; 15-20 GiB is preferable during setup and recording.
Move ordinary personal files to another drive, then run:

```powershell
wsl --shutdown
wsl -d Ubuntu-24.04 -- uname -r
```

Never delete `ext4.vhdx` and never unregister Ubuntu as a disk-space shortcut.
START now checks the actual volume containing the registered distribution and
stops with a direct free-space message before attempting USB attachment.

## Ubuntu is installed but USB attach says no WSL distribution is running

START launches a hidden `wsl.exe ... sleep infinity` keepalive before attach.
If it exits immediately, launch `Ubuntu-24.04` once and confirm it reaches a
shell, then type `exit` and retry START.

Check:

```powershell
wsl --list --verbose
wsl --update
```

Ubuntu must show version `2`. Official guidance:
[Microsoft WSL USB documentation](https://learn.microsoft.com/en-us/windows/wsl/connect-usb).

## usbipd reports attached, but Ubuntu cannot see it

While START is still open:

```powershell
wsl -d Ubuntu-24.04 -- lsusb -d 2104:0313
```

If empty, run STOP, reconnect the ET5, and run START. USB/IP attachment is
nonpersistent and must be repeated after unplug/replug, device reset, WSL stop,
or reboot. This behavior is documented by
[usbipd-win](https://github.com/dorssel/usbipd-win/wiki/WSL-support).

## `LIBUSB_ERROR_ACCESS` or permission denied

Rerun `SETUP_FIRST.cmd`. It creates Linux group `tobii`, installs:

```text
/etc/udev/rules.d/99-et5-research-recorder.rules
```

and runs the daemon with `SupplementaryGroups=tobii`. Never solve this by
running the daemon manually as root.

## Daemon does not open port 7081

Read its log:

```powershell
wsl -d Ubuntu-24.04 -u root -- journalctl -u et5-tobiifreed.service -n 100 --no-pager
```

Common meanings:

- failed to open USB: attachment/permission/ownership problem;
- address already in use: another daemon owns 7081; run STOP, then START;
- failed to connect: reconnect the tracker and retry;
- gaze ring overrun: samples were dropped before broadcasting; retain the
  warning and frame-loss metrics with the session.

The WebSocket is intentionally loopback-only. Do not change it to `0.0.0.0`.

## Recorder does not open port 5174

The daily Windows Node logs are under:

```text
%LOCALAPPDATA%\ET5ResearchRecorder\logs
```

Confirm the pinned Windows runtime directly:

```powershell
& "$env:LOCALAPPDATA\ET5ResearchRecorder\runtime\node-v22.22.2-win-x64\node.exe" --version
```

Expected: `v22.22.2`. If it is missing or different, rerun
`SETUP_FIRST.cmd`; setup downloads from `nodejs.org` and refuses a checksum
mismatch.

If `server/server.mjs` is missing, restore the complete project folder rather
than downloading individual files.

## Health works but no live sample is received

`daemon_connected=true` proves only the WebSocket connection. START and STATUS
also require `sample_received=true`. Sit within the trackbox, remove an
obstruction, and check the daemon journal for `gaze #1`. Reconnect if no sample
arrives. Do not begin recording based only on an open TCP port.

## Accuracy-test button is disabled or the test will not start

The test intentionally requires all of these:

1. the tracker daemon is connected and producing samples;
2. a recording is active;
3. a calibration has just completed or a matching saved profile was applied
   explicitly; and
4. the browser can enter fullscreen on the tracked monitor.

Start with **Start recording**, then normally choose **Calibrate + run accuracy
test**. **Run accuracy test with current calibration** is enabled only when an
applicable calibration is active; do not use an old profile after changing the
participant, monitor, tracker mount, resolution/scaling, or seating.

If using **Optional measured geometry**, either fill **Display width**,
**Display height**, and **Viewing distance** with measured positive millimetre
values or clear all three. A partial geometry set is rejected rather than used
to produce misleading degree values.

## Accuracy test cancels during the targets

The 34-target standard test locks the fullscreen viewport. Exiting fullscreen,
moving the browser to another display, resizing it, changing browser zoom, or
changing display configuration invalidates that attempt. Restore the intended
display configuration and run **Recalibrate and retest**.

The target is automatic during the accuracy portion. Do not click it. Ask the
participant to keep looking at each static point while it settles and captures,
then wait for it to move. A cancelled or disconnected run does not create a
completed `accuracy-test_<test-id>.json`, although samples and cancellation
events already written to the active session remain available.

## Accuracy result says review or has poor validity

Use the pattern in **Target-to-gaze error map**, **Per-point measurements**, and
**What to check**:

- poor validity or too few valid samples: centre both eyes in the trackbox,
  check distance, remove obstructions, and reduce reflections or backlight;
- a consistent directional offset: verify the tracked monitor, fullscreen
  placement, resolution/scaling, physical mount alignment, and calibration;
- scattered samples or poor precision: stabilize seating/head position, the
  tracker and monitor, lighting, and reflective eyewear conditions;
- large centre drift: the participant, tracker, display, or viewing conditions
  likely changed during the test.

After correcting the setup, choose **Recalibrate and retest** and run a new
independent test. The application cannot guarantee research-grade accuracy and
will not “fix” a result by snapping raw gaze toward the targets. The displayed
criteria are local experimental screening rules, not Tobii certification.

If degrees or millimetres are absent, no error has occurred: those units are
available only when all three physical measurements were provided before the
test. Pixels and viewport-diagonal fractions remain available.

## Fullscreen Gaze lab is blank or looks offset

First confirm the normal **Gaze position** card is receiving samples and the
connection banner says the tracker is ready. Then click **Open full-screen
gaze** again and allow the browser's fullscreen request. Use **Gaze source** to
switch between **Combined filtered** and **Combined unfiltered**. Invalid or
out-of-bounds samples are not silently forced onto the screen.

Gaze lab is only a large live preview. Its trail and eye ghosts can make normal
sample variation more visible, but they do not measure accuracy and do not
alter recorded data. Use **Calibrate + run accuracy test** for a scored,
calibration-first check.

## Completed accuracy JSON is missing

An `accuracy-test_<test-id>.json` sidecar is written only after every point
finishes and the results screen is produced. Keep the recording active until
that happens. After **Stop & save**, confirm the sidecar is listed under
`files.artifacts` in `metadata.json` and has an entry in `checksums.sha256`.
Never create or edit a sidecar by hand to make an incomplete attempt appear
complete.

## Visual report appears, but the PNG is missing or will not download

Use **Download report as PNG** on a completed short-test result or **Download
visual report (PNG)** on a completed advanced result. The browser normally
writes the image to its **Downloads** location, not to the recording session
folder. A browser configured to ask where downloads are saved may put it in the
folder selected in the save prompt. The expected sanitized name is:

```text
ET5_accuracy_<participant-id>_<YYYYMMDDTHHMMSSZ>_<first-8-test-id>.png
```

If no file appears:

1. Confirm the accuracy test reached its completed result; there is no PNG for
   an active or cancelled target sequence.
2. Read the download-status message beside the button.
3. Open the browser's download history and check its configured download
   location.
4. Confirm Windows has free disk space and the browser is allowed to download
   files.
5. Keep the completed JSON and session untouched. If the browser says it could
   not create an image, use the on-screen report and authoritative JSON until
   the browser/export problem is resolved.

The PNG is a browser-generated presentation copy. It is not automatically
listed in `metadata.json` or `checksums.sha256`, and failure to download it does
not invalidate an already finalized JSON report.

If the plot has fewer dots than the analyzed sample count, inspect
`sample_cloud_truncated` in the JSON. The visual cloud can be a bounded subset,
while numeric error, precision, validity, and counts use the complete analyzed
sample set. If a plotted value and JSON value genuinely disagree, preserve the
JSON and raw session, record the discrepancy, and do not use the PNG as the
source measurement.

The visual verdict is a local experimental diagnostic, not a certified
accuracy percentage. Downloading the PNG does not correct or modify gaze.

## STOP finalization times out or a `.partial` file remains

STOP waits up to 120 seconds for `/api/session/stop` to flush and checksum the
recording. On failure it intentionally does not kill services or detach USB.

1. Do not delete or rename the `.partial` file.
2. Note free disk space and copy the logs.
3. Retry `STOP_EYE_TRACKER.cmd` once.
4. If it repeats, copy the partial file to protected storage before manual
   intervention.
5. Treat recovery as a new segment/session; do not append by hand.

## Windows Tobii services were not restored

Rerun `STOP_EYE_TRACKER.cmd` and accept UAC. Recovery state is retained at:

```text
C:\ProgramData\ET5ResearchRecorder\windows-services.json
```

The restore helper starts only names recorded as running before START and
deletes the recovery state only after successful restoration. Do not edit this
file during a session.

## Managed source recovery

Setup refuses an incorrect commit or unexpected modifications at:

```text
~/.local/share/et5-research-recorder/tobiifree
```

Preserve diagnostics first:

```powershell
wsl -d Ubuntu-24.04 -- git -C /home/USERNAME/.local/share/et5-research-recorder/tobiifree status --short
wsl -d Ubuntu-24.04 -- git -C /home/USERNAME/.local/share/et5-research-recorder/tobiifree diff
```

Replace `USERNAME` with the Ubuntu username. Do not run `git reset --hard`.
Rename the managed directory to a backup, rerun setup to create a clean pinned
copy, and retain the backup until the problem is understood.

## What STOP intentionally does not do

- no `wsl --shutdown`;
- no WSL distribution unregister/removal;
- no usbipd unbind during daily use;
- no permanent Windows service changes;
- no firmware extraction, flashing, or device-mode changes;
- no deletion of recordings or `.partial` recovery data.
