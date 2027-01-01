// The camera test (/saya/uji-kamera): does a photo taken inside the web page reach the server and leave nothing on the phone? Staging and local runs only.
// Anywhere else, an unset or unknown DEPLOY_ENV included, the page and its address answer "not found" and the camera stays switched off for the whole app.
export const CAMERA_TEST = "/saya/uji-kamera";

export const cameraTestOpen = (deployEnv: string | undefined) => deployEnv === "staging" || deployEnv === "local";

/** The camera part of the permissions policy of the staff app (src/proxy.ts): our own page may ask for it on the test page, nobody anywhere else. */
export const cameraPolicy = (path: string, deployEnv: string | undefined) => (path === CAMERA_TEST && cameraTestOpen(deployEnv) ? "camera=(self)" : "camera=()");
