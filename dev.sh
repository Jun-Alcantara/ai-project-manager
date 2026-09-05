#!/usr/bin/env bash
#
# Start both dev servers together:
#   backend/   NestJS  (npm run start:dev, watch mode)  → http://localhost:3001
#   frontend/  Next.js (npm run dev, Turbopack)         → http://localhost:3000
#
# Output from both is line-prefixed so you can tell them apart. Ctrl-C stops
# both. If either server exits on its own, the other is shut down too, so you
# never end up with half the stack running.
#
# Usage: ./dev.sh
# Env:   BACKEND_PORT (3001), FRONTEND_PORT (3000) — only used for the
#        "port already in use" preflight check; the servers read their own.

set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_PORT="${BACKEND_PORT:-3001}"
FRONTEND_PORT="${FRONTEND_PORT:-3000}"

if [ -t 1 ]; then
  C_BE=$'\033[36m'; C_FE=$'\033[35m'; C_WARN=$'\033[33m'; C_ERR=$'\033[31m'; C_OFF=$'\033[0m'
else
  C_BE=''; C_FE=''; C_WARN=''; C_ERR=''; C_OFF=''
fi

note() { printf 'dev      | %s\n' "$*"; }
warn() { printf '%sdev      | %s%s\n' "$C_WARN" "$*" "$C_OFF" >&2; }
die()  { printf '%sdev      | %s%s\n' "$C_ERR" "$*" "$C_OFF" >&2; exit 1; }

port_busy() { ss -ltnH "sport = :$1" 2>/dev/null | grep -q .; }

# ---------------------------------------------------------------- preflight

[ -d "$ROOT/backend" ]  || die "no backend/ next to this script"
[ -d "$ROOT/frontend" ] || die "no frontend/ next to this script"

[ -f "$ROOT/backend/.env" ] || warn "backend/.env is missing — copy backend/.env.example and fill in DB_* / JWT_SECRET, or the API will fail to boot"

for app in backend frontend; do
  if [ ! -d "$ROOT/$app/node_modules" ]; then
    note "installing $app dependencies (first run)…"
    (cd "$ROOT/$app" && npm install) || die "npm install failed in $app/"
  fi
done

busy=()
port_busy "$BACKEND_PORT"  && busy+=("$BACKEND_PORT (backend)")
port_busy "$FRONTEND_PORT" && busy+=("$FRONTEND_PORT (frontend)")
if [ ${#busy[@]} -gt 0 ]; then
  die "already listening on ${busy[*]} — stop the running server first, or set BACKEND_PORT/FRONTEND_PORT"
fi

# ------------------------------------------------------------------ runners

pids=()

run() {
  local label=$1 color=$2 dir=$3; shift 3
  local -a cmd=("$@")
  # The subshell's own stderr is silenced so bash's "Terminated" job notice at
  # shutdown stays out of the log; the server's stderr is not lost — the 2>&1
  # below folds it into the prefixed stream.
  (
    cd "$dir" || { echo "dev      | cannot enter $dir"; exit 1; }
    # Children see a pipe, not a tty, and would drop their own colouring.
    FORCE_COLOR=1 "${cmd[@]}" 2>&1 | while IFS= read -r line; do
      printf '%s%-8s%s | %s\n' "$color" "$label" "$C_OFF" "$line"
    done
  ) 2>/dev/null &
  pids+=("$!")
}

# `npm run` wraps nest/next, which in turn spawn compilers, so killing the pid
# we backgrounded leaves the real server holding the port. Walk the tree from
# the leaves up instead.
kill_tree() {
  local pid=$1 child
  while read -r child; do
    [ -n "$child" ] && kill_tree "$child"
  done < <(pgrep -P "$pid" 2>/dev/null)
  kill -TERM "$pid" 2>/dev/null
}

cleanup() {
  trap - INT TERM EXIT
  note 'stopping both servers…'
  local pid
  for pid in "${pids[@]}"; do kill_tree "$pid"; done
  wait 2>/dev/null
}
trap 'cleanup; exit 130' INT
trap 'cleanup; exit 143' TERM
trap cleanup EXIT

note "backend  → http://localhost:$BACKEND_PORT"
note "frontend → http://localhost:$FRONTEND_PORT"
run backend  "$C_BE" "$ROOT/backend"  npm run start:dev
run frontend "$C_FE" "$ROOT/frontend" npm run dev

# First one to exit ends the run; the EXIT trap stops the survivor.
wait -n
status=$?
warn "a server exited (status $status)"
exit "$status"
