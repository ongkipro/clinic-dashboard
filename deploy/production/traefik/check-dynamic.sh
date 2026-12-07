#!/usr/bin/env bash
# Validate a Traefik dynamic file BEFORE it goes into /data/coolify/proxy/dynamic (HYG-AUDIT-79). Traefik reads that directory as one
# configuration: one unparsable file (bad YAML, a misspelt field) drops every file-provided middleware and TLS option, so a proxy
# restart with it in place answers 404 on every KlinikMu host (README.md "Edge"; edge-drill.sh). This loads the live directory with the
# candidate in place, under the candidate's file name, into a throwaway Traefik (no network, read-only mounts) and prints what the
# file provider reports. Image: $TRAEFIK_IMAGE if set (edge-drill.sh sets it), else the image ID the running coolify-proxy uses, so the
# check parses with exactly the Traefik that will load the file. Needs only docker (already on the host for Coolify).
# Usage (root, on the host): check-dynamic.sh <candidate.yaml> [dynamic dir, default /data/coolify/proxy/dynamic]
#   e.g. check-dynamic.sh /root/klinikmu-vendor-allow.yaml && install -m 0644 /root/klinikmu-vendor-allow.yaml /data/coolify/proxy/dynamic/
set -euo pipefail

# The running proxy's image ID (not its tag: Coolify uses the floating traefik:v3.7, which a later pull moves); --pull never below,
# so the check never downloads anything and never parses with a Traefik other than the one named here.
TRAEFIK_IMAGE=${TRAEFIK_IMAGE:-$(docker inspect -f '{{.Image}}' coolify-proxy 2>/dev/null || true)}
[[ -n "$TRAEFIK_IMAGE" ]] || { echo "cannot read the coolify-proxy image (no container, or docker unavailable): set TRAEFIK_IMAGE=traefik:vX.Y.Z" >&2; exit 2; }
cand=${1:?usage: check-dynamic.sh <candidate.yaml> [dynamic dir]}
dyn=${2:-/data/coolify/proxy/dynamic}
name="check-dynamic-$$"
tmp=$(mktemp -d)
trap 'docker rm -f "$name" >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT

[[ -d "$dyn" ]] && cp -a "$dyn"/. "$tmp"/
cp "$cand" "$tmp/$(basename "$cand")"
chmod -R a+rX "$tmp"
docker run -d --pull never --name "$name" --network none -v "$tmp:/traefik/dynamic:ro" "$TRAEFIK_IMAGE" \
  --global.checknewversion=false --global.sendanonymoususage=false --log.nocolor=true --log.level=DEBUG \
  --providers.file.directory=/traefik/dynamic/ >/dev/null
# Wait for a verdict from the file provider: a refusal (ERR) or the configuration it accepted (DBG "Configuration received").
# Neither within 20 s, or the container stopped: nothing was checked, so fail.
errors="" accepted=""
for _ in $(seq 1 40); do
  logs=$(docker logs "$name" 2>&1 || true)
  errors=$(grep -E ' ERR .*providerName=file' <<<"$logs" || true)
  accepted=$(grep -E 'Configuration received.*providerName=file' <<<"$logs" || true)
  [[ -n "$errors" || -n "$accepted" ]] && break
  [[ "$(docker inspect -f '{{.State.Running}}' "$name" 2>/dev/null)" == true ]] || break
  sleep 0.5
done
if [[ -n "$errors" ]]; then
  echo "INVALID ($TRAEFIK_IMAGE): Traefik's file provider refuses the directory with $(basename "$cand") in it:"
  echo "$errors"
  exit 1
fi
if [[ -z "$accepted" ]]; then
  echo "NOT CHECKED ($TRAEFIK_IMAGE): no verdict from Traefik's file provider (container stopped or too slow):" >&2
  docker logs "$name" 2>&1 | tail -5 >&2
  exit 3
fi
echo "OK ($TRAEFIK_IMAGE): $(basename "$cand") parses together with $dyn"
