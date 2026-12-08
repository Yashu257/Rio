#!/usr/bin/env bash
# Compatibility shim (2026-11-19 rename): JARVIS is now RIO.
# This old entry point simply forwards to start-rio.sh.
exec "$(dirname "$0")/start-rio.sh" "$@"
