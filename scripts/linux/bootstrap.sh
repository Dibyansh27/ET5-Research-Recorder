#!/usr/bin/env bash
set -Eeuo pipefail

if [[ $# -ne 3 ]]; then
    echo "Usage: bootstrap.sh <project-root-in-wsl> <repository-url> <repository-commit>" >&2
    exit 2
fi

project_root="$1"
repository_url="$2"
repository_commit="$3"

if [[ "$project_root" != /* || "$project_root" == *$'\n'* || "$project_root" == *$'\r'* ]]; then
    echo "Project path must be one absolute WSL path without newlines." >&2
    exit 3
fi
if [[ "$repository_commit" != "d303e47fa1a6cac452eedd157d3efb0dd08e3732" ]]; then
    echo "Refusing unreviewed tobiifree revision: $repository_commit" >&2
    exit 4
fi
if [[ "$repository_url" != "https://github.com/Aetherall/tobiifree.git" ]]; then
    echo "Refusing unreviewed repository URL: $repository_url" >&2
    exit 5
fi
if [[ ! -f "$project_root/patches/tobiifree-reliability.patch" ]]; then
    echo "Pinned reliability patch is missing from the project." >&2
    exit 6
fi

echo '[....] Installing Ubuntu prerequisites...'
sudo apt-get update
sudo apt-get install -y git curl ca-certificates usbutils

if ! systemctl is-system-running >/dev/null 2>&1 && [[ "$(systemctl is-system-running 2>/dev/null || true)" != degraded ]]; then
    echo 'WSL systemd is not running. Enable systemd for this distribution and retry.' >&2
    exit 7
fi

if [[ -r /nix/var/nix/profiles/default/etc/profile.d/nix-daemon.sh ]]; then
    # shellcheck disable=SC1091
    source /nix/var/nix/profiles/default/etc/profile.d/nix-daemon.sh
elif [[ -r "$HOME/.nix-profile/etc/profile.d/nix.sh" ]]; then
    # shellcheck disable=SC1091
    source "$HOME/.nix-profile/etc/profile.d/nix.sh"
fi

if ! command -v nix >/dev/null 2>&1; then
    echo '[....] Installing Nix in official multi-user mode...'
    curl --proto '=https' --tlsv1.2 -L https://nixos.org/nix/install | sh -s -- --daemon
    if [[ -r /nix/var/nix/profiles/default/etc/profile.d/nix-daemon.sh ]]; then
        # shellcheck disable=SC1091
        source /nix/var/nix/profiles/default/etc/profile.d/nix-daemon.sh
    fi
fi
if ! command -v nix >/dev/null 2>&1; then
    echo 'Nix installation completed but nix is unavailable. Reopen Ubuntu and rerun setup.' >&2
    exit 8
fi

install_root="$HOME/.local/share/et5-research-recorder"
source_dir="$install_root/tobiifree"
runtime_link="$install_root/runtime"
bin_dir="$install_root/bin"

mkdir -p "$install_root" "$bin_dir"

if [[ ! -d "$source_dir/.git" ]]; then
    echo '[....] Cloning the pinned tobiifree source...'
    git clone "$repository_url" "$source_dir"
    git -C "$source_dir" checkout --detach "$repository_commit"
else
    actual_origin="$(git -C "$source_dir" remote get-url origin)"
    if [[ "$actual_origin" != "$repository_url" ]]; then
        echo "Managed source has the wrong origin: $actual_origin" >&2
        exit 9
    fi
    actual_commit="$(git -C "$source_dir" rev-parse HEAD)"
    if [[ "$actual_commit" != "$repository_commit" ]]; then
        echo "Managed source is not at the pinned commit: $actual_commit" >&2
        echo "Do not reset it blindly; follow docs/TROUBLESHOOTING.md recovery." >&2
        exit 10
    fi
fi

patch_file="$project_root/patches/tobiifree-reliability.patch"
if git -C "$source_dir" apply --reverse --check "$patch_file" >/dev/null 2>&1; then
    echo '[PASS] Reliability patch is already applied.'
elif git -C "$source_dir" diff --quiet && git -C "$source_dir" diff --cached --quiet; then
    echo '[....] Applying the pinned reliability patch...'
    git -C "$source_dir" apply --check "$patch_file"
    git -C "$source_dir" apply "$patch_file"
else
    echo 'Managed source contains changes other than the exact reliability patch.' >&2
    echo 'Setup will not overwrite them. Follow the managed-source recovery instructions.' >&2
    exit 11
fi

git -C "$source_dir" diff --check

expected_changed_files=$'applications/tobiifreed/src/main.zig\ndriver/src/daemon_protocol.zig\ndriver/src/tobiifree_core.zig'
actual_changed_files="$(git -C "$source_dir" diff --name-only | LC_ALL=C sort)"
if [[ "$actual_changed_files" != "$expected_changed_files" ]]; then
    echo 'Managed source contains files outside the reviewed reliability patch.' >&2
    printf 'Changed files:\n%s\n' "$actual_changed_files" >&2
    exit 14
fi

verify_sha256() {
    local expected="$1"
    local file="$2"
    local actual
    actual="$(sha256sum "$file" | awk '{print $1}')"
    if [[ "$actual" != "$expected" ]]; then
        echo "Patched source fingerprint mismatch: $file" >&2
        echo "Expected $expected but got $actual" >&2
        exit 15
    fi
}

verify_sha256 3c4d6b7a84666f99d340dfb90de99afb0e4164e5be38fae990a40c717b5e60c4 \
    "$source_dir/applications/tobiifreed/src/main.zig"
verify_sha256 8f176caac554aa194d9ca375b869eedccc9447b806077fc82f373fb0f6556777 \
    "$source_dir/driver/src/tobiifree_core.zig"
verify_sha256 4dab77d7a7be85a96b1917219aa54b40d36aab3d2b1fe37d6c01defefcc59928 \
    "$source_dir/driver/src/daemon_protocol.zig"

echo '[....] Compiling and testing the patched driver...'
(
    # `nix develop <flake>` does not change the command's working directory.
    # Enter the pinned driver's directory explicitly so setup works regardless
    # of the Windows folder from which SETUP_FIRST.cmd was launched.
    cd "$source_dir/driver"
    nix --extra-experimental-features 'nix-command flakes' \
        --option warn-dirty false \
        develop "$source_dir" --command zig build test
)

echo '[....] Building the pinned tobiifreed runtime...'
nix --extra-experimental-features 'nix-command flakes' \
    --option warn-dirty false \
    build "$source_dir#tobiifreed" --out-link "$runtime_link"
test -x "$runtime_link/bin/tobiifreed"

echo '[....] Installing restricted ET5 USB permissions...'
sudo groupadd --force tobii
sudo install -m 0644 "$project_root/scripts/linux/99-et5-research-recorder.rules" \
    /etc/udev/rules.d/99-et5-research-recorder.rules
sudo udevadm control --reload-rules || sudo service udev restart
sudo udevadm trigger --subsystem-match=usb || true

install -m 0755 "$project_root/scripts/linux/health.sh" "$bin_dir/health.sh"

linux_user="$(id -un)"
linux_group="$(id -gn)"
linux_home="$HOME"

escape_sed() {
    printf '%s' "$1" | sed -e 's/[\\&|]/\\&/g'
}

render_unit() {
    local source_template="$1"
    local destination="$2"
    sed \
        -e "s|@ET5_USER@|$(escape_sed "$linux_user")|g" \
        -e "s|@ET5_GROUP@|$(escape_sed "$linux_group")|g" \
        -e "s|@ET5_HOME@|$(escape_sed "$linux_home")|g" \
        -e "s|@ET5_SOURCE@|$(escape_sed "$source_dir")|g" \
        -e "s|@ET5_RUNTIME@|$(escape_sed "$runtime_link")|g" \
        "$source_template" | sudo tee "$destination" >/dev/null
    sudo chmod 0644 "$destination"
}

echo '[....] Installing the non-root daemon system service...'
render_unit "$project_root/scripts/linux/et5-tobiifreed.service.in" \
    /etc/systemd/system/et5-tobiifreed.service
sudo systemctl daemon-reload
sudo systemctl disable et5-tobiifreed.service >/dev/null 2>&1 || true
sudo systemctl stop et5-tobiifreed.service >/dev/null 2>&1 || true

echo '[PASS] WSL runtime setup completed.'
echo "       tobiifree commit: $repository_commit"
echo '       Daemon service is installed but intentionally stopped until START_EYE_TRACKER.cmd.'
