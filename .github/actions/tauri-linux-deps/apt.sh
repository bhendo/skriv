#!/usr/bin/env bash
# Installs the system libraries the Tauri jobs compile against on Linux, from
# a directory that holds apt's package lists and .debs, so the directory can be
# cached and a hit never touches the Ubuntu mirror (#151).
#
#   apt.sh key        write the cache dir and keys to $GITHUB_OUTPUT
#   apt.sh download   refresh the lists and fetch the .debs (needs network)
#   apt.sh install    install from the directory alone (--no-download)
#
# The cache keeps the lists, not just the .debs: dpkg -i on the .debs fails
# on Pre-Depends ordering, and apt can't install local .debs without them.
set -euo pipefail

# webkit2gtk's -dev package brings the GTK 3, libsoup 3 and JavaScriptCore
# headers. Recommends add GStreamer plugins and desktop portals, which neither
# clippy nor the tests use.
packages=(libwebkit2gtk-4.1-dev)

dir="$HOME/.cache/tauri-apt"
apt_opts=(
  -o "Dir::State::Lists=$dir/lists"
  -o "Dir::Cache::Archives=$dir/archives"
  -o APT::Install-Recommends=false
  -o Acquire::Languages=none
  # Fetch as root: the directory belongs to the runner user, not apt's _apt
  # sandbox user.
  -o APT::Sandbox::User=root
)
mkdir -p "$dir/lists/partial" "$dir/archives/partial"

# Only a cache miss reaches the mirror. Cap each call so a stall fails in
# minutes, with a message saying why, instead of at the job timeout.
from_mirror() {
  local status=0
  sudo timeout 4m apt-get "${apt_opts[@]}" -q "$@" || status=$?
  if [ "$status" -eq 124 ]; then
    echo "::error::apt-get $1 took over 4 minutes; the Ubuntu mirror is probably slow (#151). Re-run the job."
  fi
  return "$status"
}

case "${1:-}" in
  key)
    # ImageOS and ImageVersion are machine env vars, which ${{ env }} can't
    # see. The lists and .debs were resolved against one runner image, so each
    # image gets its own entry, and a new image restores the last one (the
    # prefix) and fetches only what changed. The hash of this script starts a
    # fresh cache when the packages or apt options change.
    prefix="tauri-apt-${ImageOS:?}-$(sha256sum "${BASH_SOURCE[0]}" | cut -c1-12)-"
    {
      echo "dir=$dir"
      echo "prefix=$prefix"
      echo "key=$prefix${ImageVersion:?}"
    } >>"$GITHUB_OUTPUT"
    ;;
  download)
    from_mirror update
    from_mirror install -y --download-only "${packages[@]}"
    # Drop .debs, restored from an older image's cache, that the lists no
    # longer offer.
    sudo apt-get "${apt_opts[@]}" -q autoclean
    # actions/cache/save tars the directory as the runner user.
    sudo chown -R "$(id -u):$(id -g)" "$dir"
    ;;
  install)
    sudo apt-get "${apt_opts[@]}" -q install -y --no-download "${packages[@]}"
    ;;
  *)
    echo "usage: $0 key|download|install" >&2
    exit 2
    ;;
esac
