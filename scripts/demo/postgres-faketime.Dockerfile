# Local presentation demo only (HYG-AUDIT-104): PostgreSQL 16 plus Debian's libfaketime, so the
# local seed can write history on past dates through the application's own writers. `local.ts seed`
# runs the server on the demo clock while seeding and recreates the container without it afterwards;
# nothing else (staging, production, CI, the test database) uses this image.
#
# The clock applies to the server only, after the entrypoint has dropped from root to the postgres user:
# libfaketime 0.9.10 has no FAKETIME_DISABLE_SHM, and a semaphore made by a preloaded root entrypoint
# (/faketime_sem_1) cannot be opened by the server after the drop. The entrypoint's final `exec "$@"`
# finds this wrapper first on PATH; initdb and the entrypoint's temporary server (pg_ctl) keep the real
# clock. KLINIKMU_FAKETIME_FILE names the offset file (mounted read-only); unset, the wrapper adds nothing.
FROM postgres:16.15-bookworm
LABEL klinikmu.demo="1" klinikmu.demo.image="2"
RUN apt-get update \
 && apt-get install -y --no-install-recommends faketime \
 && rm -rf /var/lib/apt/lists/*
RUN printf '%s\n' \
      '#!/bin/sh' \
      'if [ -n "${KLINIKMU_FAKETIME_FILE:-}" ]; then' \
      '  export LD_PRELOAD=/usr/lib/x86_64-linux-gnu/faketime/libfaketimeMT.so.1' \
      '  export FAKETIME_TIMESTAMP_FILE="$KLINIKMU_FAKETIME_FILE" FAKETIME_NO_CACHE=1 DONT_FAKE_MONOTONIC=1' \
      'fi' \
      'exec /usr/lib/postgresql/16/bin/postgres "$@"' \
      > /usr/local/bin/postgres \
 && chmod 0755 /usr/local/bin/postgres
