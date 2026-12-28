#!/usr/bin/env bash
# Build Particle, run its checks, and regenerate its manual.
#
# Written in bash rather than Goblin, which is the house shell. Goblin exists as
# a tree and a design, and on this machine it does not run yet; a script that
# cannot be run is not a script. When it runs, this is the first thing to move.
#
# The three frameworks Particle is built against are not vendored and not
# pinned here. Point the variables at your checkouts.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$here"

find_framework() {
  local root="$1" directory
  if [[ -d "$root/nilstd/src" ]]; then
    for directory in "$root/build/bin" "$root/build/cmake/bin"; do
      [[ -x "$directory/nilcompiler" ]] || continue
      compiler="$directory/nilcompiler"
      nilstd="$root/nilstd/src"
      return 0
    done
  fi
  for directory in "$root/sdk" "$root"; do
    if [[ -x "$directory/nilcompiler" && -d "$directory/nilstd/core" ]]; then
      compiler="$directory/nilcompiler"
      nilstd="$directory/nilstd"
      return 0
    fi
  done
  return 1
}

sibling_with_sources() {
  local previous="$here/../../$1" canonical="$here/../../$2"
  if [[ -d "$previous/src/$3" ]]; then
    printf '%s\n' "$previous"
  else
    printf '%s\n' "$canonical"
  fi
}

if [[ -n "${NIL_FRAMEWORK:-}" ]]; then
  if ! find_framework "$NIL_FRAMEWORK"; then
    printf 'No NIL compiler and standard library found at %s.\n' "$NIL_FRAMEWORK" >&2
    exit 1
  fi
elif ! find_framework "$here/../../exec-nil-framework" && ! find_framework "$here/../../exec-nilf"; then
  echo "Set NIL_FRAMEWORK to a built exec-nilf checkout or its installed SDK." >&2
  exit 1
fi

nil_shell="${NIL_SHELL:-$(sibling_with_sources exec-nil-framework-shell exec-nilf-shell nilshell)}"
nil_web="${NIL_WEB:-$(sibling_with_sources exec-nil-framework-web exec-nilf-web nilweb)}"
if [[ ! -d "$nil_shell/src/nilshell" ]]; then
  echo "no nil-shell at $nil_shell" >&2
  echo "Set NIL_SHELL to a checkout of exec-nilf-shell." >&2
  exit 1
fi

mkdir -p build

echo "building particle"
"$compiler" \
  -I "$nilstd" \
  -I "$nil_shell/src" \
  -I src \
  -o build/particle \
  src/particle/main.matrix >/dev/null

if [[ "${1:-}" == "--build-only" ]]; then
  echo "built  build/particle"
  exit 0
fi

echo "checking"
python3 -I tests/run_tests.py \
  --compiler "$compiler" \
  --nilstd "$nilstd" \
  --nilshell "$nil_shell/src"

# The manual needs nil-web's template engine, which nothing else here needs.
# Skipped rather than failed when it is absent: a person building the program
# should not be stopped by a documentation dependency.
if [[ -d "$nil_web/src/nilweb" ]]; then
  echo "generating the manual"
  "$compiler" \
    -I "$nilstd" \
    -I "$nil_shell/src" \
    -I "$nil_web/src" \
    -I src \
    -o build/make-docs \
    tools/make-docs.matrix >/dev/null
  ./build/make-docs
else
  echo "skipping the manual: no nil-web at $nil_web"
fi

echo
echo "built  build/particle"
