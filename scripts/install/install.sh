#!/bin/sh
# T3Lab Harness installer for macOS (Apple silicon) and Linux (x86_64).
#   curl -fsSL https://harness.t3lab.space/install.sh | sh
#   curl -fsSL .../install.sh | sh -s -- --version 0.2.1
# Options: --version X.Y.Z   --deb (Linux: install the .deb with sudo apt)   --no-start   --help
# Env: T3LAB_VERSION, T3LAB_DEB=1, T3LAB_NO_START=1;
# T3LAB_RELEASE_URL and T3LAB_DOWNLOAD_BASE (testing). Default: newest stable, else newest beta.
# Never needs root, except --deb. Every download is checked against the release's SHA256SUMS.txt.
set -eu

REPO="thanhtranarch/t3lab_harness"
# The site's release list (not GitHub's API, which limits anonymous calls per network).
INDEX_URL="${T3LAB_RELEASE_URL:-https://harness.t3lab.space/release.json}"
DL_BASE="${T3LAB_DOWNLOAD_BASE:-https://github.com/$REPO/releases/download}"
VERSION="${T3LAB_VERSION:-}"
USE_DEB="${T3LAB_DEB:-}"
NO_START="${T3LAB_NO_START:-}"

say() { printf '==> %s\n' "$*"; }
die() { printf 'error: %s\n' "$*" >&2; exit 1; }

while [ $# -gt 0 ]; do
  case "$1" in
    --version) [ $# -ge 2 ] || die "--version needs a value"; VERSION="$2"; shift 2 ;;
    --version=*) VERSION="${1#--version=}"; shift ;;
    --deb) USE_DEB=1; shift ;;
    --no-start) NO_START=1; shift ;;
    -h|--help) echo "Usage: install.sh [--version X.Y.Z] [--deb] [--no-start]"; exit 0 ;;
    *) die "unknown option: $1" ;;
  esac
done
VERSION="${VERSION#v}"
case "$VERSION" in
  *[!0-9A-Za-z.+-]*) die "bad version: $VERSION" ;;
esac

OS="${T3LAB_UNAME_S:-$(uname -s)}"
ARCH="${T3LAB_UNAME_M:-$(uname -m)}"
case "$OS/$ARCH" in
  Darwin/arm64) KIND=dmg ;;
  Linux/x86_64|Linux/amd64) if [ -n "$USE_DEB" ]; then KIND=deb; else KIND=appimage; fi ;;
  Darwin/*) die "macOS on $ARCH is not supported. T3Lab Harness ships for Apple silicon (arm64) only." ;;
  Linux/*) die "Linux on $ARCH is not supported. T3Lab Harness ships for x86_64 only." ;;
  *) die "$OS is not supported by this script. On Windows use install.ps1." ;;
esac

# fetch URL FILE: 0 = saved, 1 = the server has no such file (404), 2 = could not get an answer.
if command -v curl >/dev/null 2>&1; then
  fetch() {
    code="$(curl -sSL -w '%{http_code}' -o "$2" "$1")" || return 2
    case "$code" in 2*) return 0 ;; 404) return 1 ;; *) return 2 ;; esac
  }
elif command -v wget >/dev/null 2>&1; then
  fetch() {
    out="$(wget -nv -O "$2" "$1" 2>&1)" && return 0
    case "$out" in *"ERROR 404"*) return 1 ;; *) return 2 ;; esac
  }
else
  die "curl or wget is required"
fi
if command -v sha256sum >/dev/null 2>&1; then
  hash_of() { sha256sum "$1" | cut -d' ' -f1; }
elif command -v shasum >/dev/null 2>&1; then
  hash_of() { shasum -a 256 "$1" | cut -d' ' -f1; }
else
  die "sha256sum or shasum is required to verify the download"
fi

TMP="$(mktemp -d "${TMPDIR:-/tmp}/t3lab-install.XXXXXX")"
MNT=""
cleanup() {
  if [ -n "$MNT" ]; then hdiutil detach "$MNT" -quiet >/dev/null 2>&1 || true; fi
  rm -rf "$TMP"
}
trap cleanup EXIT INT TERM

case "$KIND" in
  dmg) SUFFIX=macos-arm64.dmg; SYSTEM=macOS ;;
  deb) SUFFIX=linux-amd64.deb; SYSTEM=Linux ;;
  appimage) SUFFIX=linux-x86_64.AppImage; SYSTEM=Linux ;;
esac
if [ -z "$VERSION" ]; then
  say "Looking up the release"
  fetch "$INDEX_URL" "$TMP/release.json" || die "could not reach $INDEX_URL. Check your network and try again."
  # The list has the stable release before the beta, so the first match is the one to take.
  VERSION="$(grep -o "\"name\": *\"T3Lab-Harness-[0-9A-Za-z.+-]*-$SUFFIX\"" "$TMP/release.json" | head -n 1 | sed "s/.*T3Lab-Harness-//; s/-$SUFFIX\"\$//" || true)"
  [ -n "$VERSION" ] || die "no $SYSTEM installer (*-$SUFFIX) is published yet"
  case "$VERSION" in
    *[!0-9A-Za-z.+-]*) die "bad version in the release list: $VERSION" ;;
  esac
fi
say "Version $VERSION"

case "$KIND" in
  dmg) ASSET="T3Lab-Harness-$VERSION-macos-arm64.dmg" ;;
  deb) ASSET="T3Lab-Harness-$VERSION-linux-amd64.deb" ;;
  appimage) ASSET="T3Lab-Harness-$VERSION-linux-x86_64.AppImage" ;;
esac

# download NAME: from release v$VERSION into $TMP; a missing file and a broken network are told apart.
download() {
  rc=0
  fetch "$DL_BASE/v$VERSION/$1" "$TMP/$1" || rc=$?
  [ "$rc" -ne 2 ] || die "could not reach $DL_BASE/v$VERSION/$1. Check your network and try again."
  return "$rc"
}

say "Downloading $ASSET"
# SHA256SUMS.txt first: without it nothing else is fetched.
download SHA256SUMS.txt || die "there is no release v$VERSION with a SHA256SUMS.txt; refusing to install an unchecked file"
download "$ASSET" || die "release v$VERSION has no $ASSET"

say "Checking SHA-256"
WANT="$(awk -v f="$ASSET" '{n=$2; sub(/^\*/,"",n); if (n==f) {print tolower($1); exit}}' "$TMP/SHA256SUMS.txt")"
[ -n "$WANT" ] || die "SHA256SUMS.txt has no line for $ASSET"
GOT="$(hash_of "$TMP/$ASSET")"
[ "$WANT" = "$GOT" ] || die "SHA-256 mismatch for $ASSET (expected $WANT, got $GOT). Nothing was installed."

case "$KIND" in
  dmg)
    say "Installing to ~/Applications (no sudo)"
    MNT="$TMP/mnt"
    mkdir -p "$MNT"
    hdiutil attach "$TMP/$ASSET" -nobrowse -readonly -mountpoint "$MNT" -quiet || die "could not open the .dmg"
    APP="$(find "$MNT" -maxdepth 1 -name '*.app' | head -n 1)"
    [ -n "$APP" ] || die "no .app inside the .dmg"
    NAME="$(basename "$APP")"
    mkdir -p "$HOME/Applications"
    rm -rf "${HOME:?}/Applications/$NAME"
    cp -R "$APP" "$HOME/Applications/$NAME" || die "could not copy the app"
    xattr -dr com.apple.quarantine "$HOME/Applications/$NAME" 2>/dev/null || true
    say "Installed $HOME/Applications/$NAME"
    echo "Note: the app may be unsigned. The download was verified with SHA-256 and the quarantine flag was removed for this app only."
    if [ -z "$NO_START" ]; then open "$HOME/Applications/$NAME" || true; fi
    ;;
  deb)
    command -v apt >/dev/null 2>&1 || die "--deb needs apt (Debian, Ubuntu). Use the AppImage instead."
    say "Installing the .deb with sudo apt (asks for your password)"
    sudo apt install -y "$TMP/$ASSET" || die "apt install failed"
    say "Installed. Start it from your applications menu."
    ;;
  appimage)
    BIN="$HOME/.local/bin"
    APPS="$HOME/.local/share/applications"
    mkdir -p "$BIN" "$APPS"
    cp "$TMP/$ASSET" "$BIN/t3lab-harness.new"
    chmod +x "$BIN/t3lab-harness.new"
    mv -f "$BIN/t3lab-harness.new" "$BIN/t3lab-harness"
    cat > "$APPS/t3lab-harness.desktop" <<DESK
[Desktop Entry]
Type=Application
Name=T3Lab Harness
Comment=T3Lab Harness
Exec=$BIN/t3lab-harness
Terminal=false
Categories=Development;
DESK
    say "Installed $BIN/t3lab-harness and $APPS/t3lab-harness.desktop"
    case ":$PATH:" in *":$BIN:"*) ;; *) echo "Note: $BIN is not on your PATH. Add it, or start the app from your applications menu." ;; esac
    echo "Note: AppImages need FUSE 2 on some systems (Ubuntu 22.04+: sudo apt install libfuse2)."
    if [ -z "$NO_START" ] && [ -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]; then
      nohup "$BIN/t3lab-harness" >/dev/null 2>&1 &
    fi
    ;;
esac
say "Done"
