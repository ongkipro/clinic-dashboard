#!/usr/bin/env bash
# Edge drill (HYG-AUDIT-79): runs a real Traefik with Coolify's static settings (entrypoints http/https, docker provider with
# exposedbydefault=false, file provider on /traefik/dynamic, the `letsencrypt` resolver) against the UNCHANGED klinikmu-edge.yaml and
# the UNCHANGED traefik.* labels of the `app` service in deploy/production/compose.yaml, with traefik/whoami standing in for the app.
# Only the label traefik.docker.network is pointed at the drill's network, and ${SITE_HOST:-site.invalid} is resolved as Compose does:
# first unset with the site's certificate files absent (production until the site opens), then as situs.example. Every client is a container with a fixed source address:
#   cf       197.234.240.2  inside a Cloudflare range (197.234.240.0/22)  -> stands in for a Cloudflare edge
#   office   10.250.77.2    in the drill's vendor allowlist               -> vendor office
#   stranger 10.250.77.3    neither                                        -> anyone else
# Test certificates are generated per run: a server CA (standing in for Let's Encrypt on app./vendor.), an origin CA (standing in
# for Cloudflare's Origin CA; its klinikmu.id certificate sits at the host path klinikmu-edge.yaml loads), the AOP CA (standing in for the owner's
# per-hostname AOP CA, mounted at the path the TLS option names) with the client certificate Cloudflare would present, and a rogue
# CA (another Cloudflare account / the shared global AOP certificate). No external call (the ACME server is a dead local address;
# Traefik's version check and usage data are off). The static flags add the recommended host step --core.strictTLSOptions=true.
# Also drilled: what an invalid or missing dynamic file does (live edit, proxy restart), and check-dynamic.sh.
# Run: heavy-run --lock clinic-dashboard-env -- deploy/production/traefik/edge-drill.sh   (needs docker and openssl; ~1 minute)
set -euo pipefail

# The production proxy's Traefik (`docker exec coolify-proxy traefik version` on the host: v3.7.20 on 2026-12-07; Coolify runs the
# floating tag traefik:v3.7). Keep it equal to the host, or override: TRAEFIK_IMAGE=traefik:vX.Y.Z edge-drill.sh. >= v3.1.3 (CVE-2024-45410)
export TRAEFIK_IMAGE=${TRAEFIK_IMAGE:-traefik:v3.7.20} # exported: check-dynamic.sh below uses the same image
WHOAMI_IMAGE=traefik/whoami:v1.12.0
CURL_IMAGE=curlimages/curl:8.23.0

here=$(cd "$(dirname "$0")" && pwd)
compose="$here/../compose.yaml"
id="edge-drill-$$"
work=$(mktemp -d)
images_before=$(docker images --format '{{.Repository}}:{{.Tag}}')
fail=0

cleanup() {
  docker rm -f "$id-proxy" "$id-app" >/dev/null 2>&1 || true
  for n in edge db cf office; do docker network rm "$id-$n" >/dev/null 2>&1 || true; done
  for img in "$TRAEFIK_IMAGE" "$WHOAMI_IMAGE" "$CURL_IMAGE"; do
    grep -qxF "$img" <<<"$images_before" || docker rmi "$img" >/dev/null 2>&1 || true
  done
  rm -rf "$work"
}
trap cleanup EXIT

check() { # name expected actual
  if [[ "$3" == "$2" ]]; then echo "PASS  $1 ($3)"; else echo "FAIL  $1: expected $2, got $3"; fail=1; fi
}

# --- certificates -------------------------------------------------------------------------------------------------------------
c="$work/certs"
mkdir -p "$c"
ca() { openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 2 -subj "/CN=$2" -keyout "$c/$1.key" -out "$c/$1.pem" 2>/dev/null; }
leaf() { # name ca cn ext
  openssl req -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj "/CN=$3" -keyout "$c/$1.key" -out "$c/$1.csr" 2>/dev/null
  openssl x509 -req -in "$c/$1.csr" -CA "$c/$2.pem" -CAkey "$c/$2.key" -CAcreateserial -days 2 -extfile <(printf '%s\n' "$4") -out "$c/$1.pem" 2>/dev/null
}
ca server-ca "drill server CA"
ca aop-ca "drill AOP CA (owner per-hostname AOP stand-in)"
ca rogue-ca "drill rogue CA"
ca origin-ca "drill origin CA (Cloudflare Origin CA stand-in)"
leaf server server-ca app.klinikmu.com "subjectAltName=DNS:app.klinikmu.com,DNS:vendor.klinikmu.com
extendedKeyUsage=serverAuth"
leaf origin origin-ca klinikmu.id "subjectAltName=DNS:klinikmu.id,DNS:*.klinikmu.id
extendedKeyUsage=serverAuth"
leaf site origin-ca situs.example "subjectAltName=DNS:situs.example
extendedKeyUsage=serverAuth"
leaf cloudflare aop-ca "Cloudflare AOP client" "extendedKeyUsage=clientAuth"
leaf rogue rogue-ca "Cloudflare AOP client" "extendedKeyUsage=clientAuth"
cat "$c/server-ca.pem" "$c/origin-ca.pem" >"$c/trust.pem"
chmod 0644 "$c"/*

# --- proxy directory, as Coolify lays out /data/coolify/proxy ------------------------------------------------------------------
p="$work/proxy"
mkdir -p "$p/dynamic" "$p/aop" "$p/origin" "$p/drill"
cp "$c/origin.pem" "$p/origin/klinikmu-id.pem"
cp "$c/origin.key" "$p/origin/klinikmu-id.key"
cp "$here/klinikmu-edge.yaml" "$p/dynamic/klinikmu-edge.yaml"
cp "$c/aop-ca.pem" "$p/aop/klinikmu-aop-ca.pem"
cp "$c/server.pem" "$c/server.key" "$p/drill/"
vendor_allow() { printf 'http:\n  middlewares:\n    vendor-allow:\n      ipAllowList:\n        sourceRange:%s\n' "$1" >"$p/dynamic/klinikmu-vendor-allow.yaml"; }
vendor_allow $'\n          - 10.250.77.2/32'
cat >"$p/dynamic/drill-certs.yaml" <<'EOF'
tls:
  certificates:
    - certFile: /traefik/drill/server.pem
      keyFile: /traefik/drill/server.key
EOF
chmod -R a+rX "$p"
chmod 0600 "$p/origin/klinikmu-id.pem" "$p/origin/klinikmu-id.key" # as on the host (Traefik runs as root)

# --- networks and containers -------------------------------------------------------------------------------------------------
docker network create "$id-edge" >/dev/null
docker network create "$id-db" >/dev/null
docker network create --subnet 197.234.240.0/29 "$id-cf" >/dev/null
docker network create --subnet 10.250.77.0/29 "$id-office" >/dev/null

sock=/var/run/docker.sock
[[ "${DOCKER_HOST:-}" == unix://* ]] && sock=${DOCKER_HOST#unix://}
docker run -d --name "$id-proxy" --network "$id-edge" -p 127.0.0.1::80 -p 127.0.0.1::443 \
  -v "$sock:/var/run/docker.sock:ro" -v "$p:/traefik" "$TRAEFIK_IMAGE" \
  --ping=true --ping.entrypoint=http \
  --entrypoints.http.address=:80 --entrypoints.https.address=:443 \
  --providers.docker=true --providers.docker.exposedbydefault=false \
  --providers.file.directory=/traefik/dynamic/ --providers.file.watch=true \
  --certificatesresolvers.letsencrypt.acme.httpchallenge=true \
  --certificatesresolvers.letsencrypt.acme.httpchallenge.entrypoint=http \
  --certificatesresolvers.letsencrypt.acme.storage=/tmp/acme.json \
  --certificatesresolvers.letsencrypt.acme.caserver=https://127.0.0.1:9/directory \
  --core.strictTLSOptions=true \
  --global.checknewversion=false --global.sendanonymoususage=false \
  --log.level=INFO >/dev/null
docker network connect --ip 197.234.240.6 "$id-cf" "$id-proxy"
docker network connect --ip 10.250.77.6 "$id-office" "$id-proxy"

SITE_VAR='${SITE_HOST:-site.invalid}'
grep -qF "$SITE_VAR" "$compose" || { echo "no $SITE_VAR label in $compose"; exit 1; }
start_app() { # what the site label's variable becomes
  local labels=() l
  while IFS= read -r l; do
    [[ "$l" == traefik.docker.network=* ]] && l="traefik.docker.network=$id-edge"
    labels+=(--label "${l//"$SITE_VAR"/"$1"}")
  done < <(sed -n 's/^ *- \(traefik\..*\)$/\1/p' "$compose")
  [[ ${#labels[@]} -gt 0 ]] || { echo "no traefik labels found in $compose"; exit 1; }
  docker rm -f "$id-app" >/dev/null 2>&1 || true
  # Attached to the database-side network first, so a router that ignored traefik.docker.network could pick an unreachable address.
  docker create --name "$id-app" --network "$id-db" "${labels[@]}" "$WHOAMI_IMAGE" --port 3000 >/dev/null
  docker network connect "$id-edge" "$id-app"
  docker start "$id-app" >/dev/null
}
start_app site.invalid

ip_on() { docker inspect -f "{{(index .NetworkSettings.Networks \"$id-$2\").IPAddress}}" "$1"; }
P_CF=$(ip_on "$id-proxy" cf)
P_OFFICE=$(ip_on "$id-proxy" office)
port80=$(docker port "$id-proxy" 80/tcp | head -1 | sed 's/.*://')
port443=$(docker port "$id-proxy" 443/tcp | head -1 | sed 's/.*://')

# curl from a client container: who (cf|office|stranger), then curl arguments. Prints the status code (000: no HTTP answer).
docker pull -q "$CURL_IMAGE" >/dev/null
client() {
  local who=$1 net ip proxy
  shift
  case $who in
    cf) net=cf ip=197.234.240.2 proxy=$P_CF ;;
    office) net=office ip=10.250.77.2 proxy=$P_OFFICE ;;
    stranger) net=office ip=10.250.77.3 proxy=$P_OFFICE ;;
  esac
  docker run --rm --network "$id-$net" --ip "$ip" -v "$c:/c:ro" "$CURL_IMAGE" -s --max-time 5 --cacert "${CA:-/c/trust.pem}" \
    --resolve "app.klinikmu.com:443:$proxy" --resolve "vendor.klinikmu.com:443:$proxy" --resolve "klinikmu.id:443:$proxy" \
    --resolve "situs.example:443:$proxy" --resolve "situs.example:80:$proxy" --resolve "site.invalid:443:$proxy" \
    --resolve "app.klinikmu.com:80:$proxy" --resolve "klinikmu.id:80:$proxy" --resolve "unknown.example:443:$proxy" \
    --resolve "unknown.example:80:$proxy" --resolve "klinik-a.klinikmu.id:443:$proxy" --resolve "klinik-a.klinikmu.id:80:$proxy" \
    --resolve "www.klinik-a.example:443:$proxy" "$@" || true
}
code() { client "$@" -o /dev/null -w '%{http_code}'; }
await_code() { # who expected curl-args... (polls up to 10 s)
  local who=$1 want=$2 got
  shift 2
  for _ in $(seq 1 20); do
    got=$(code "$who" "$@")
    [[ "$got" == "$want" ]] && break
    sleep 0.5
  done
  echo "$got"
}
AOP=(--cert /c/cloudflare.pem --key /c/cloudflare.key)
ROGUE=(--cert /c/rogue.pem --key /c/rogue.key)

for _ in $(seq 1 60); do
  [[ "$(code stranger https://app.klinikmu.com/)" == 200 ]] && break
  sleep 0.5
done
echo "Traefik $(docker exec "$id-proxy" traefik version | sed -n 's/^Version: *//p'); proxy published on 127.0.0.1:$port80 / :$port443"

echo "--- booking host klinikmu.id: Cloudflare ranges + per-hostname AOP (mTLS)"
check "cf source + AOP client cert" 200 "$(code cf "${AOP[@]}" https://klinikmu.id/)"
check "booking serves the file-provided origin certificate (verified against the origin CA alone; no ACME)" 200 \
  "$(CA=/c/origin-ca.pem code cf "${AOP[@]}" https://klinikmu.id/)"
check "app. is not served the origin certificate" 000 "$(CA=/c/origin-ca.pem code stranger https://app.klinikmu.com/)"
check "cf source, no client cert (handshake refused)" 000 "$(code cf https://klinikmu.id/)"
check "cf source, client cert from another CA (refused)" 000 "$(code cf "${ROGUE[@]}" https://klinikmu.id/)"
check "non-Cloudflare source + AOP client cert" 403 "$(code stranger "${AOP[@]}" https://klinikmu.id/)"
check "plain http to the booking host (no router)" 404 "$(code cf http://klinikmu.id/)"
check "SNI app. with Host klinikmu.id, no cert (no fronting into the mTLS host)" 421 "$(code cf -H 'Host: klinikmu.id' https://app.klinikmu.com/)"

echo "--- clinics: any subdomain and any own domain, behind the default TLS option (which of them is a clinic, the app decides)"
check "subdomain: cf source + AOP client cert, on the origin certificate" 200 "$(CA=/c/origin-ca.pem code cf "${AOP[@]}" https://klinik-a.klinikmu.id/)"
check "own domain: cf source + AOP client cert (-k: shown our certificate, not one for that name)" 200 "$(code cf -k "${AOP[@]}" https://www.klinik-a.example/)"
seen=$(client cf -k "${AOP[@]}" -w '%{certs}' -o /dev/null https://www.klinik-a.example/ | sed -n 's/^Subject:CN *= *//p' | head -1)
check "own domain: shown our origin certificate, not Traefik's own" klinikmu.id "$seen"
for name in klinik-a.klinikmu.id www.klinik-a.example; do
  check "$name: no client cert (handshake refused)" 000 "$(code cf -k "https://$name/")"
  check "$name: client cert from another CA (refused)" 000 "$(code cf -k "${ROGUE[@]}" "https://$name/")"
  check "$name: non-Cloudflare source + AOP client cert" 403 "$(code stranger -k "${AOP[@]}" "https://$name/")"
  check "SNI app. with Host $name, no cert (no fronting into the clinics)" 421 "$(code cf -H "Host: $name" https://app.klinikmu.com/)"
  check "SNI $name with Host vendor. (no fronting past the vendor allowlist)" 421 "$(code cf -k "${AOP[@]}" -H 'Host: vendor.klinikmu.com' "https://$name/")"
done
check "plain http to a subdomain (no router)" 404 "$(code cf http://klinik-a.klinikmu.id/)"

echo "--- site host (SITE_HOST): off, then on"
check "SITE_HOST unset: the future name is an unknown name like any other, for our Cloudflare pulls alone" "200 000" "$(code cf -k "${AOP[@]}" https://situs.example/) $(code cf -k https://situs.example/)"
start_app "$SITE_VAR" # Coolify's label escaping left on: the rule holds the literal text
check "label escaped: the booking host is unaffected" 200 "$(await_code cf 200 "${AOP[@]}" https://klinikmu.id/)"
check "label escaped: the site has no router of its own" 000 "$(code cf https://situs.example/)"
cp "$c/site.pem" "$p/origin/klinikmu-site.pem"
cp "$c/site.key" "$p/origin/klinikmu-site.key"
chmod 0600 "$p/origin/klinikmu-site.pem" "$p/origin/klinikmu-site.key"
printf '\n# reload for the site certificate\n' >>"$p/dynamic/klinikmu-edge.yaml"
start_app situs.example
check "cf source + AOP client cert, on its own origin certificate" 200 "$(CA=/c/origin-ca.pem await_code cf 200 "${AOP[@]}" https://situs.example/)"
check "cf source, no client cert (handshake refused)" 000 "$(code cf https://situs.example/)"
check "cf source, client cert from another CA (refused)" 000 "$(code cf "${ROGUE[@]}" https://situs.example/)"
check "non-Cloudflare source + AOP client cert, with a forged Cf-Connecting-Ip" 403 "$(code stranger "${AOP[@]}" -H 'Cf-Connecting-Ip: 198.51.100.1' https://situs.example/)"
check "SNI app. with the site's Host, no cert (no fronting into the mTLS host)" 421 "$(code cf -H 'Host: situs.example' https://app.klinikmu.com/)"
check "plain http to the site (no router)" 404 "$(code cf http://situs.example/)"
check "booking host still served beside it" 200 "$(await_code cf 200 "${AOP[@]}" https://klinikmu.id/)"
check "booking host still needs the client cert" 000 "$(code cf https://klinikmu.id/)"

echo "--- app host"
check "any source" 200 "$(code stranger https://app.klinikmu.com/)"
check "http redirects to https (permanent: 301 for GET)" "301 https://app.klinikmu.com/" "$(client stranger -o /dev/null -w '%{http_code} %{redirect_url}' http://app.klinikmu.com/)"
seen=$(client stranger -H 'X-Real-Ip: 6.6.6.6' -H 'X-Forwarded-For: 6.6.6.6' https://app.klinikmu.com/ | tr -d '\r' | sed -n 's/^X-Real-Ip: //p')
check "client-sent X-Real-Ip replaced by the TCP peer (vendor reads x-real-ip)" 10.250.77.3 "$seen"

echo "--- vendor host: edge allowlist (host-only file) before the console's own"
check "allowlisted office" 200 "$(code office https://vendor.klinikmu.com/)"
check "other source" 403 "$(code stranger https://vendor.klinikmu.com/)"
check "Cloudflare source" 403 "$(code cf https://vendor.klinikmu.com/)"

echo "--- unknown host and direct IP"
check "unknown Host over http" 404 "$(code stranger http://unknown.example/)"
check "unknown SNI over https (sniStrict: no handshake)" 000 "$(code stranger https://unknown.example/)"
check "https://127.0.0.1 (no SNI): no handshake" 000 "$(curl -sk --max-time 5 -o /dev/null -w '%{http_code}' "https://127.0.0.1:$port443/" || true)"
check "http://127.0.0.1 (IP as Host)" 404 "$(curl -s --max-time 5 -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port80/" || true)"

echo "--- rate limits (production values)"
read -r ok limited < <(client stranger --parallel --parallel-max 64 -o /dev/null -w '%{http_code}\n' "https://app.klinikmu.com/?[1-1500]" | awk '$1==200{a++} $1==429{b++} END{print a+0, b+0}')
echo "      app: 1500 requests from one source: $ok x 200, $limited x 429"
check "app: the first 600 pass" 1 "$((ok >= 600))"
check "app: 429 after the burst" 1 "$((limited > 0))"
read -r ok limited < <(client office --parallel --parallel-max 64 -o /dev/null -w '%{http_code}\n' "https://vendor.klinikmu.com/?[1-600]" | awk '$1==200{a++} $1==429{b++} END{print a+0, b+0}')
echo "      vendor: 600 requests from the office: $ok x 200, $limited x 429"
check "vendor: the first 200 pass" 1 "$((ok >= 200))"
check "vendor: 429 after the burst" 1 "$((limited > 0))"
read -r ok limited < <(client cf "${AOP[@]}" -H 'Cf-Connecting-Ip: 198.51.100.9' --parallel --parallel-max 64 -o /dev/null -w '%{http_code}\n' "https://klinikmu.id/?[1-600]" | awk '$1==200{a++} $1==429{b++} END{print a+0, b+0}')
echo "      booking: 600 requests for visitor 198.51.100.9: $ok x 200, $limited x 429"
check "booking: the first 200 pass" 1 "$((ok >= 200))"
check "booking: 429 after the burst" 1 "$((limited > 0))"
check "booking: another visitor behind the same Cloudflare edge is not limited" 200 "$(code cf "${AOP[@]}" -H 'Cf-Connecting-Ip: 198.51.100.10' https://klinikmu.id/)"

echo "--- vendor allowlist file: missing or empty fails closed, rewriting it recovers without a restart"
await() { # who url expected
  local got
  for _ in $(seq 1 20); do
    got=$(code "$1" "$2")
    [[ "$got" == "$3" ]] && break
    sleep 0.5
  done
  echo "$got"
}
rm "$p/dynamic/klinikmu-vendor-allow.yaml"
# Its router is gone, so the clinics' catch-all has the name, whose TLS option is another one: 421, never the application.
check "file removed: vendor host from the office" 421 "$(await office https://vendor.klinikmu.com/ 421)"
check "file removed: app host unaffected" 200 "$(code stranger https://app.klinikmu.com/?after-limit)"
vendor_allow ' []'
check "empty sourceRange: vendor host from the office" 421 "$(await office https://vendor.klinikmu.com/ 421)"
vendor_allow $'\n          - 10.250.77.2/32'
check "file restored: vendor host from the office" 200 "$(await office https://vendor.klinikmu.com/ 200)"

reload() { printf '\n# reload %s\n' "$(date +%s%N)" >>"$p/dynamic/klinikmu-edge.yaml"; sleep 3; }
echo "--- AOP CA file missing: the booking host must not fall back to accepting any client"
mv "$p/aop/klinikmu-aop-ca.pem" "$p/aop/moved.pem"
reload
check "CA missing: cf source without a client cert" 000 "$(code cf https://klinikmu.id/)"
check "CA missing: cf source with the AOP client cert" 000 "$(code cf "${AOP[@]}" https://klinikmu.id/)"
check "CA missing: app host still served" 200 "$(code stranger https://app.klinikmu.com/?ca-missing)"
mv "$p/aop/moved.pem" "$p/aop/klinikmu-aop-ca.pem"
reload
check "CA restored: booking with the AOP client cert" 200 "$(await_code cf 200 "${AOP[@]}" https://klinikmu.id/)"

echo "--- origin certificate files missing: no certificate for klinikmu.id, sniStrict refuses the handshake"
mv "$p/origin/klinikmu-id.pem" "$p/origin/moved.pem"
reload
check "origin cert missing: booking with the AOP client cert" 000 "$(code cf "${AOP[@]}" https://klinikmu.id/)"
mv "$p/origin/moved.pem" "$p/origin/klinikmu-id.pem"
reload
check "origin cert restored: booking" 200 "$(await_code cf 200 "${AOP[@]}" https://klinikmu.id/)"

echo "--- a second router for klinikmu.id with other TLS options (strictTLSOptions: no fallback to the default option)"
printf '%s\n' 'http:' '  routers:' '    drill-conflict:' '      rule: Host(`klinikmu.id`) && PathPrefix(`/conflict`)' \
  '      entryPoints: [https]' '      service: klinikmu-app@docker' '      tls: {}' >"$p/dynamic/drill-conflict.yaml"
sleep 3
check "conflict: cf source without a client cert gets no booking page" 000 "$(client cf -k -o /dev/null -w '%{http_code}' https://klinikmu.id/)"
rm "$p/dynamic/drill-conflict.yaml"
check "conflict removed: booking without a client cert refused again" 000 "$(await_code cf 000 https://klinikmu.id/)"

# Status as seen over HTTP (-k: in the drill the app./vendor. stand-in certificate is file-provided too; in production it is ACME).
statuses() {
  echo "app=$(client stranger -k -o /dev/null -w '%{http_code}' https://app.klinikmu.com/)" \
    "vendor=$(client office -k -o /dev/null -w '%{http_code}' https://vendor.klinikmu.com/)" \
    "booking=$(client cf -k "${AOP[@]}" -o /dev/null -w '%{http_code}' https://klinikmu.id/)"
}
await_statuses() { local got; for _ in $(seq 1 20); do got=$(statuses); [[ "$got" == "$1" ]] && break; sleep 0.5; done; echo "$got"; }
all_ok="app=200 vendor=200 booking=200"
all_down="app=000 vendor=000 booking=000" # routers in error, no TLS option for the names -> no handshake
invalid_allow() {
  printf '%s\n' 'http:' '  middlewares:' '    vendor-allow:' '      ipAllowList:' '        sourceRange:' '          - 10.250.77.2/32' \
    '         - broken-indent' >"$p/dynamic/klinikmu-vendor-allow.yaml"
}

echo "--- (1a) live edit leaves the vendor allowlist invalid YAML"
invalid_allow
sleep 3
check "1a: last good configuration kept on every host" "$all_ok" "$(statuses)"

echo "--- check-dynamic.sh"
check "check-dynamic.sh refuses the invalid file" 1 "$("$here/check-dynamic.sh" "$p/dynamic/klinikmu-vendor-allow.yaml" "$p/dynamic" >/dev/null 2>&1; echo $?)"
printf '%s\n' 'http:' '  middlewares:' '    vendor-allow:' '      ipAllowList:' '        sourceRange:' '          - 10.250.77.2/32' \
  >"$work/klinikmu-vendor-allow.yaml"
check "check-dynamic.sh accepts a valid replacement" 0 "$("$here/check-dynamic.sh" "$work/klinikmu-vendor-allow.yaml" "$p/dynamic" >/dev/null 2>&1; echo $?)"

echo "--- (1b) proxy restart with that invalid file in place"
docker restart "$id-proxy" >/dev/null
for _ in $(seq 1 30); do [[ "$(code stranger http://unknown.example/)" != 000 ]] && break; sleep 0.5; done
sleep 2
check "1b: every KlinikMu host down (no file configuration at all)" "$all_down" "$(statuses)"
check "1b: an unknown name over https now completes a handshake (the default sniStrict came from the file)" 404 \
  "$(client stranger -k -o /dev/null -w '%{http_code}' https://unknown.example/)"
cp "$work/klinikmu-vendor-allow.yaml" "$p/dynamic/klinikmu-vendor-allow.yaml"
check "1b: replacing the file with the checked one recovers live, no restart" "$all_ok" "$(await_statuses "$all_ok")"

echo "--- (1c) klinikmu-edge.yaml missing (live)"
mv "$p/dynamic/klinikmu-edge.yaml" "$work/edge.moved"
check "1c: every KlinikMu host down (routers reference missing middlewares / TLS option)" "$all_down" "$(await_statuses "$all_down")"
mv "$work/edge.moved" "$p/dynamic/klinikmu-edge.yaml"
check "1c: restored live" "$all_ok" "$(await_statuses "$all_ok")"

echo
if [[ $fail -ne 0 ]]; then echo "EDGE DRILL FAILED"; exit 1; fi
echo "EDGE DRILL PASSED"
