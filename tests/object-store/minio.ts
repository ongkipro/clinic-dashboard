// HYG-AUDIT-53: a throwaway local MinIO for the RUN_S3 suites (never a cloud endpoint). Credentials are generated per run; the
// container is removed by stop(). Image: MinIO RELEASE.2025-04-22T22-12-26Z as packaged by Bitnami (bitnamilegacy/minio:2025.4.22,
// digest pinned; the minio/minio Docker Hub repository no longer serves pulls). Override with S3_TEST_IMAGE.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createObjectStore, type ObjectStore } from "../../src/lib/object-store/client";
import type { ObjectStoreConfig } from "../../src/lib/object-store/config";

const IMAGE = process.env.S3_TEST_IMAGE ?? "bitnamilegacy/minio:2025.4.22@sha256:50cec18ac4184af4671a78aedd5554942c8ae105d51a465fa82037949046da01";

export async function startMinio(bucket = "klinik-uji"): Promise<{ cfg: ObjectStoreConfig; os: ObjectStore; stop: () => void }> {
  const user = `uji${randomBytes(6).toString("hex")}`;
  const pass = randomBytes(18).toString("hex"); // hex: the image passes it to `mc alias set`, where a leading "-" would read as a flag
  const container = `klinik-s3-uji-${randomBytes(4).toString("hex")}`;
  const stop = () => execFileSync("docker", ["rm", "-f", container], { stdio: "ignore" });
  execFileSync("docker", ["run", "--rm", "-d", "--name", container, "-p", "127.0.0.1::9000",
    "-e", `MINIO_ROOT_USER=${user}`, "-e", `MINIO_ROOT_PASSWORD=${pass}`, "-e", `MINIO_DEFAULT_BUCKETS=${bucket}`, IMAGE], { stdio: "ignore" });
  try {
    const port = execFileSync("docker", ["port", container, "9000/tcp"], { encoding: "utf8" }).trim().split("\n")[0].split(":").pop();
    const cfg: ObjectStoreConfig = { endpoint: new URL(`http://127.0.0.1:${port}`), region: "us-east-1", bucket, accessKeyId: user, secretAccessKey: pass, pathStyle: true };
    const os = createObjectStore(cfg, { timeoutMs: 5_000 });
    for (let i = 0; ; i++) { // the server and its default bucket are up when a probe object can be written
      try {
        await os.put("probe/ready", Buffer.from("ok"));
        break;
      } catch (e) {
        if (i > 120) throw e;
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    return { cfg, os, stop };
  } catch (e) {
    stop();
    throw e;
  }
}
