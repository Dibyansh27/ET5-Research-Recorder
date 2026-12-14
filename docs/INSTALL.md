# One-time installation on a Windows 11 PC

Complete these steps once on every compatible PC. Copying the project folder
does not copy WSL, usbipd, USB permissions, or the compiled runtime.

## Requirements

- Windows 11 x64, Intel or AMD processor
- hardware virtualization enabled in firmware
- a Windows account allowed to approve administrator prompts
- at least 10 GB free on the Windows volume that contains
  `%LOCALAPPDATA%\wsl` (normally C:), even when this project is stored on D:
- internet access during installation
- Tobii Eye Tracker 5 connected in runtime mode (`2104:0313`)

The pinned upstream Nix flake is `x86_64-linux`; Windows-on-ARM is not covered.
Institution-managed PCs may prohibit WSL, virtualization, driver installation,
or USB/IP. Ask IT rather than bypassing those controls.

## What needs administrator access

| Operation | Authority |
|---|---|
| Enable/install/update WSL and Ubuntu | Windows Administrator |
| Install usbipd-win | Windows Administrator |
| Persistently bind one ET5 to usbipd | Windows Administrator, once per device/PC |
| Pause/restore competing Tobii runtime services | Windows Administrator, only when attachment reports busy |
| Install Ubuntu packages, Nix, udev rule, Linux system services | Ubuntu `sudo`, during setup |
| Daily attach/detach | Normal Windows user after binding |
| Run daemon | Linux service drops to the normal Ubuntu user |
| Run local recorder/web UI | Normal Windows user; no elevation |

The launcher never uses `usbipd bind --force`, changes a Windows service's
startup type, disables Windows Hello, or invokes firmware tools.

## Installation

1. Extract/copy the entire `et5-research-recorder` folder to a stable local
   path. Spaces in the path are supported. Do not place the running project on
   a read-only drive.
2. Connect the ET5.
3. Double-click `SETUP_FIRST.cmd`.
4. Approve the Windows UAC prompt. The helper uses Microsoft's `wsl` commands
   and `winget` package `dorssel.usbipd-win`.
5. If the installer requests a Windows restart, restart, reconnect the ET5,
   and run `SETUP_FIRST.cmd` again.
6. If Ubuntu opens its first-launch screen, create an Ubuntu username and
   password. This password is separate from a Windows PIN.
7. When Ubuntu later displays `[sudo] password for ...`, type that Ubuntu
   password and press Enter. Linux intentionally displays no bullets or stars.
8. Let setup finish. The initial Nix build can take several minutes.
9. Do not proceed unless the final line says `ONE-TIME SETUP IS COMPLETE`.

Setup logs are under:

```text
%LOCALAPPDATA%\ET5ResearchRecorder\logs
```

## Reproducibility controls

Setup accepts only:

```text
Repository: https://github.com/Aetherall/tobiifree.git
Commit:     d303e47fa1a6cac452eedd157d3efb0dd08e3732
```

It checks out a clean managed source tree, requires the patch in
`patches/tobiifree-reliability.patch` to apply cleanly, runs the Zig driver
tests, and builds the daemon through `nix build .#tobiifreed`. The daily
recorder uses the official Windows x64 Node.js `v22.22.2` archive from
`nodejs.org`, accepted only when its
pinned SHA-256 is
`7c93e9d92bf68c07182b471aa187e35ee6cd08ef0f24ab060dfff605fcc1c57c`.
Daily launch executes only these installed artifacts; it does not run
`git pull`, compile source, or reevaluate a development shell.

Managed Linux files are stored under:

```text
~/.local/share/et5-research-recorder/
/etc/systemd/system/et5-tobiifreed.service
/etc/udev/rules.d/99-et5-research-recorder.rules
```

The Windows recorder runtime is stored under:

```text
%LOCALAPPDATA%\ET5ResearchRecorder\runtime\node-v22.22.2-win-x64\
```

The Linux daemon service is disabled at boot and runs with
`User=<your Ubuntu user>`. It is system-scoped only because noninteractive WSL
sessions do not reliably provide a user D-Bus; START/STOP can therefore control
it without leaving an Ubuntu terminal open. The daemon process itself is not
root.

## Confirm installation without starting acquisition

Open PowerShell and run:

```powershell
usbipd --version
usbipd state
wsl --list --verbose
```

Expected:

- usbipd is version 5.x or newer;
- the ET5 `InstanceId` contains `VID_2104&PID_0313`;
- its `PersistedGuid` is not null;
- Ubuntu-24.04 is version 2.

`CHECK_STATUS.cmd` will still show attachment/runtime failures until START is
run. That is expected.

## Moving to a second PC

1. Finish and safely stop the first PC.
2. Copy the project folder, including the desired recordings, using an
   approved encrypted method.
3. Do not copy `%LOCALAPPDATA%` runtime PID files.
4. Connect the same tracker to the second PC.
5. Run `SETUP_FIRST.cmd` on the second PC.
6. Confirm `config\device.json` contains the intended serial.
7. Run START and CHECK STATUS before collecting a participant.

The BUSID is deliberately not copied or configured. It is rediscovered from
the stable USB hardware ID and optional serial every time.

## Authoritative prerequisite documentation

- [Install WSL](https://learn.microsoft.com/en-us/windows/wsl/install)
- [Connect USB devices to WSL](https://learn.microsoft.com/en-us/windows/wsl/connect-usb)
- [usbipd-win WSL support](https://github.com/dorssel/usbipd-win/wiki/WSL-support)
- [Nix installation for WSL2](https://nixos.org/download/)
- [Official Node.js v22.22.2 files](https://nodejs.org/dist/v22.22.2/)
- [Pinned tobiifree revision](https://github.com/Aetherall/tobiifree/tree/d303e47fa1a6cac452eedd157d3efb0dd08e3732)
