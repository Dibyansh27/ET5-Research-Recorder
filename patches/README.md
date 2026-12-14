# Pinned upstream patch

`tobiifree-reliability.patch` applies only to upstream commit
`d303e47fa1a6cac452eedd157d3efb0dd08e3732`. The setup script refuses to
continue if the patch does not apply cleanly.

It makes four narrow reliability changes:

- expands the daemon gaze ring from 64 to 1,024 samples and detects overruns;
- serializes the daemon's USB/core access during commands and calibration, with
  a waiting flag that prevents USB polling from starving the socket loop;
- expands the calibration-session output buffer from 512 to 8,192 bytes.
- adds an explicit `0x24` calibration-cancel command that closes the active
  calibration realm without computing or applying a partial calibration.

The project builds `.#tobiifreed` directly, so it does not require the separate
upstream `zig build run` argument-forwarding fix. No firmware files or firmware
tools are used.

These changes are distributed under the same GPL-3.0 license as tobiifree. See
`THIRD_PARTY_NOTICES.md` and `RESEARCH_NOTICE.md`.
