// A studio can change account or enter private mode without a page reload.
// Cancel old requests before resetting module caches and delayed writes.
let scope = { owner: "", privateMode: false, controller: new AbortController() };
const resets = new Set<() => void>();

export function onCatalogReset(reset: () => void) {
  resets.add(reset);
}

export function setCatalogSession(owner: string, privateMode: boolean) {
  if (scope.owner === owner && scope.privateMode === privateMode) return;
  scope.controller.abort();
  scope = { owner, privateMode, controller: new AbortController() };
  for (const reset of resets) reset();
}

export function catalogSignal(signal?: AbortSignal) {
  const epoch = scope.controller.signal;
  return signal ? AbortSignal.any([epoch, signal]) : epoch;
}

export function catalogStorageKey(key: string) {
  return scope.owner && !scope.privateMode ? key + "-" + scope.owner : undefined;
}
