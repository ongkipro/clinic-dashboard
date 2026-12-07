#!/usr/bin/env bash
# Validate a Traefik dynamic file BEFORE it goes into /data/coolify/proxy/dynamic (HYG-AUDIT-79). Traefik reads that directory as one
# configuration: one unparsable file (bad YAML, a misspelt field) drops every file-provided middleware and TLS option, so a proxy
# restart with it in place answers 404 on every KlinikMu host (README.md "Edge"; edge-drill.sh). This loads the live directory with the
# candidate in place, under the candidate's file name, into a throwaway Traefik (the drill's pinned image, no network, read-only
# mounts) and prints what the file provider reports. Needs only docker (already on the host for Coolify).
# Usage (root, on the host): check-dynamic.sh <candidate.yaml> [dynamic dir, default /data/coolify/proxy/dynamic]
#   e.g. check-dynamic.sh /root/klinikmu-vendor-allow.yaml && install -m 0644 /root/klinikmu-vendor-allow.yaml /data/coolify/proxy/dynamic/
set -euo pipefail

TRAEFIK_IMAGE=traefik:v3.8.0
cand=${1:?usage: check-dynamic.sh <candidate.yaml> [dynamic dir]}
dyn=${2:-/data/coolify/proxy/dynamic}
name="check-dynamic-$$"
tmp=$(mktemp -d)
trap 'docker rm -f "$name" >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT

[[ -d "$dyn" ]] && cp -a "$dyn"/. "$tmp"/
cp "$cand" "$tmp/$(basename "$cand")"
chmod -R a+rX "$tmp"
docker run -d --name "$name" --network none -v "$tmp:/traefik/dynamic:ro" "$TRAEFIK_IMAGE" \
  --global.checknewversion=false --global.sendanonymoususage=false --log.nocolor=true \
  --providers.file.directory=/traefik/dynamic/ >/dev/null
sleep 3
errors=$(docker logs "$name" 2>&1 | grep -E ' ERR .*providerName=file' || true)
if [[ -n "$errors" ]]; then
  echo "INVALID: Traefik's file provider refuses the directory with $(basename "$cand") in it:"
  echo "$errors"
  exit 1
fi
echo "OK: $(basename "$cand") parses together with $dyn"
