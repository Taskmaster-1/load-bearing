#!/bin/sh
# Checks, tests and builds the physics. Needs Blood 0.0.22, Clang 16+ and wasm-ld.
set -eu
cd "$(dirname "$0")/../engine"
blood check
blood test
blood build collapse.root --target wasm32-unknown-unknown --emit cdylib -o ../public/collapse.wasm
