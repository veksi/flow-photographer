#!/bin/sh
# Adds "Flow Photographer" to ~/Applications: a small launcher that starts the app from this
# folder with `pnpm start`. It is built on this Mac, so macOS opens it without a signing warning.
# Run it again if this folder moves.
set -eu

repo=$(cd "$(dirname "$0")/.." && pwd)
apps="$HOME/Applications"
launcher="$apps/Flow Photographer.app"

command -v osacompile >/dev/null || { echo "osacompile not found: this script is for macOS." >&2; exit 1; }
command -v pnpm >/dev/null || { echo "pnpm not found: run corepack enable first." >&2; exit 1; }
[ -d "$repo/node_modules" ] || { echo "Run pnpm install in $repo first." >&2; exit 1; }

mkdir -p "$apps"
rm -rf "$launcher"

# The repo path as an AppleScript string: backslashes and double quotes escaped.
repo_as=$(printf '%s' "$repo" | sed 's/\\/\\\\/g; s/"/\\"/g')

# A login shell, so the app finds the same node, pnpm and claude as Terminal does.
# `quoted form of` keeps the path a single, literal shell word.
osacompile -o "$launcher" \
	-e "set repo to \"$repo_as\"" \
	-e 'do shell script "/bin/zsh -ilc " & quoted form of ("cd " & quoted form of repo & " && exec pnpm start") & " > /dev/null 2>&1 &"'

echo "Added $launcher"
echo "Open it from Applications, Spotlight or the Dock. It runs the app from $repo."
