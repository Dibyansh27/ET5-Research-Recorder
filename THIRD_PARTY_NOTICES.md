# Third-party notices

## Aetherall/tobiifree

This project builds and runs the independent open-source project
[Aetherall/tobiifree](https://github.com/Aetherall/tobiifree), pinned to commit
[`d303e47fa1a6cac452eedd157d3efb0dd08e3732`](https://github.com/Aetherall/tobiifree/tree/d303e47fa1a6cac452eedd157d3efb0dd08e3732).
The upstream project is GPL-3.0 licensed. The complete corresponding source,
including its `LICENSE`, is retained after setup at:

```text
~/.local/share/et5-research-recorder/tobiifree
```

Setup applies the source patch in `patches/tobiifree-reliability.patch`. The
modified source therefore remains available at that same path. Anyone who
redistributes a binary produced by this project must also satisfy GPL source,
license, notice, and installation-information obligations applicable to that
distribution. See the [GNU GPL FAQ](https://www.gnu.org/licenses/gpl-faq.html)
and obtain legal advice for an actual distribution decision.

## Nix and nixpkgs

The build uses [Nix](https://nixos.org/) and the `nixpkgs` revision locked by
tobiifree's `flake.lock`. Individual packages retain their respective licenses.

## Node.js

Setup downloads the official Windows x64 Node.js `v22.22.2` archive from
[nodejs.org](https://nodejs.org/dist/v22.22.2/) and verifies its pinned SHA-256
before installation. The archive is not included in this project ZIP. Node.js
is distributed under its own license and third-party notices; the installed
archive retains its upstream `LICENSE` file.

## Tobii names

Tobii and Tobii Eye Tracker are names or marks of their respective owner. This
project is independent, is not an official Tobii SDK, and is not endorsed,
validated, or supported by Tobii.
