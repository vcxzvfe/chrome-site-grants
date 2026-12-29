#!/bin/sh
# Private stdio service for the OpenAI Secure MCP Tunnel client. Never forward
# tunnel credentials, command-line options or NODE_OPTIONS to the MCP process.
set -eu
if [ "$#" -ne 0 ]; then
  echo 'The read-only service takes no arguments.' >&2
  exit 64
fi
root=$(CDPATH='' cd -P -- "$(dirname "$0")/.." && pwd)
PATH=/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin
export PATH
exec /usr/bin/env -i HOME="$HOME" PATH="$PATH" node "$root/src/mcp.mjs" --read-only
