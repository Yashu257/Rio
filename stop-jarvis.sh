#!/usr/bin/env bash
# Compatibility shim (2026-11-19 rename): JARVIS is now RIO.
exec "$(dirname "$0")/stop-rio.sh" "$@"
