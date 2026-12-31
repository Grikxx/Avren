import origins from "./origins.json";

export function nativeBridge() {
  return typeof navigator !== "undefined" && navigator.userAgent.includes("AvrenLocal/");
}

// Only a self-hosted installation served on the device's loopback address
// can run its own local API resolver. A deployed web origin must use the
// desktop companion, even when its normal metadata request fails.
export function loopbackInstallation() {
  return !nativeBridge() && typeof location !== "undefined" &&
    ["127.0.0.1", "localhost", "[::1]"].includes(location.hostname);
}

export function browserBridge() {
  return typeof location !== "undefined" && !nativeBridge() && !loopbackInstallation();
}

export function devicePath(path: string) {
  return (nativeBridge() ? "" : origins.bridge) + "/__avren/" + path;
}

export function mediaPath(path: string) {
  return loopbackInstallation() ? "/api/" + path : devicePath(path);
}
