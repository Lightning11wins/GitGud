#!/usr/bin/env bash
# GitGud, a fast client for GitHub issues and pull requests.
# Copyright (C) 2026  LightSys Technology Services, Inc.
#
# This program is free software: you can redistribute it and/or modify
# it under the terms of the GNU General Public License as published by
# the Free Software Foundation, either version 3 of the License, or
# (at your option) any later version.
#
# This program is distributed in the hope that it will be useful,
# but WITHOUT ANY WARRANTY; without even the implied warranty of
# MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
# GNU General Public License for more details.
#
# You should have received a copy of the GNU General Public License
# along with this program.  If not, see <https://www.gnu.org/licenses/>.

# Installs or updates GitGud from a GitHub Release into a directory that a static web server serves.
# Usage: deploy.sh [--dir DIR] [--base PATH] [--version TAG]
#   --dir      where to install, e.g. /srv/www.example.org/www/projects/gitgud
#   --base     the URL path the site is served at, e.g. /projects/gitgud/
#   --version  a release tag like v0.2.0; defaults to the latest release
# --dir and --base are required the first time. Each deploy saves them to $XDG_CONFIG_HOME/gitgud/deploy.conf
# (~/.config by default), and later runs reuse what's saved there unless given new ones.
# Files only the previous release had stay until the next deploy, so pages open during an update keep working.
# Needs bash, curl, tar, and coreutils.
set -euo pipefail
export LC_ALL=C

REPO=Lightning11wins/gitgud
PLACEHOLDER=/__GITGUD_BASE__/

usage() {
  echo "Usage: $0 [--dir DIR] [--base PATH] [--version TAG]" >&2
  echo "--dir and --base are required until a deploy saves them to $config" >&2
  exit 2
}
fail() {
  echo "Failed to deploy GitGud: $*" >&2
  exit 1
}
# Fails when a ./-relative path in $dir, or a directory on the way to it, is a symlink.
refuse_symlinks() {
  local path=$dir part parts
  IFS=/ read -ra parts <<<"${1#./}"
  for part in "${parts[@]}"; do
    path+=/$part
    [[ ! -L $path ]] || fail "$path is a symlink"
  done
}

config=${XDG_CONFIG_HOME:-$HOME/.config}/gitgud/deploy.conf
dir= base= version=
while (($#)); do
  (($# >= 2)) || usage
  case $1 in
    --dir) dir=$2 ;;
    --base) base=$2 ;;
    --version) version=$2 ;;
    *) usage ;;
  esac
  shift 2
done
if [[ -f $config ]]; then
  while IFS= read -r line; do
    case $line in
      dir=*) if [[ -z $dir ]]; then dir=${line#dir=} && echo "Using --dir $dir saved in $config"; fi ;;
      base=*) if [[ -z $base ]]; then base=${line#base=} && echo "Using --base $base saved in $config"; fi ;;
      *) fail "$config has an unknown line: $line" ;;
    esac
  done <"$config"
fi
[[ -n $dir && -n $base ]] || usage
dir=$(realpath -ms -- "$dir")
[[ $dir != *$'\n'* ]] || fail "--dir can't contain a newline (got $dir)"
[[ $base == */ ]] || base+=/
[[ $base =~ ^/([A-Za-z0-9._~-]+/)*$ ]] || fail "--base must be a URL path like /projects/gitgud/ (got $base)"

if [[ -z $version ]]; then
  latest=$(curl -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/$REPO/releases/latest") ||
    fail "couldn't reach https://github.com/$REPO/releases/latest"
  [[ $latest == */releases/tag/* ]] || fail "no release found at https://github.com/$REPO/releases (latest led to $latest)"
  version=${latest##*/}
fi
[[ $version =~ ^[A-Za-z0-9._-]+$ ]] || fail "--version must be a release tag like v0.2.0 (got $version)"

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
url=https://github.com/$REPO/releases/download/$version
for file in gitgud.tar.gz gitgud.tar.gz.sha256; do
  curl -fsSL -o "$work/$file" "$url/$file" || fail "couldn't download $url/$file"
done
(cd "$work" && sha256sum --quiet -c gitgud.tar.gz.sha256) || fail "$url/gitgud.tar.gz doesn't match its checksum"

site=$work/site
mkdir "$site"
tar -xzf "$work/gitgud.tar.gz" -C "$site" --no-same-owner --no-same-permissions
grep -qF "$PLACEHOLDER" "$site/index.html" || fail "$version's index.html has no base path placeholder $PLACEHOLDER"
grep -rlZF "$PLACEHOLDER" "$site" | xargs -0 sed -i "s#$PLACEHOLDER#$base#g"
if grep -rlF "${PLACEHOLDER//\//}" "$site"; then fail "the files above still name the base path placeholder"; fi

# Manifests of the current and previous releases' files, for pruning.
current=$dir/.gitgud-files
previous=$dir/.gitgud-files.previous
(cd "$site" && find . -type f | sort) >"$work/files"

# Only regular files in $dir get written or deleted.
for file in ./.index.html.new ./.gitgud-files ./.gitgud-files.previous; do refuse_symlinks "$file"; done
while IFS= read -r file; do refuse_symlinks "$file"; done <"$work/files"
: >"$work/prune"
if [[ -f $previous ]]; then comm -23 "$previous" <(sort -u "$current" "$work/files") >"$work/prune"; fi
while IFS= read -r file; do
  [[ $file == ./* && /$file/ != */../* ]] || fail "$previous lists $file, which isn't a ./ path inside $dir"
  refuse_symlinks "$file"
done <"$work/prune"

# index.html goes last, so it only names assets that are already in place.
mkdir -p "$dir"
mv "$site/index.html" "$work/index.html"
cp -R "$site/." "$dir/"
cp "$work/index.html" "$dir/.index.html.new"
mv -f "$dir/.index.html.new" "$dir/index.html"

while IFS= read -r file; do rm -f "$dir/$file"; done <"$work/prune"
if [[ -f $current ]]; then mv -f "$current" "$previous"; fi
cp "$work/files" "$current"

mkdir -p "${config%/*}"
printf 'dir=%s\nbase=%s\n' "$dir" "$base" >"$config"

echo "Deployed GitGud $version to $dir, served at $base"
