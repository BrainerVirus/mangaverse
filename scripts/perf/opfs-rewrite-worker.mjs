// Run the product worker unchanged. Count successful native writes/flushes, not
// estimates from file growth (overwriting an existing slot does not grow it).
import "../../apps/web/app/lib/browser-data-host/worker.ts";

const access = globalThis.FileSystemSyncAccessHandle.prototype;
const nativeWrite = access.write;
const nativeFlush = access.flush;
let payloadBytes = 0;
let headerBytes = 0;
let flushes = 0;

access.write = function (bytes, options) {
  const written = nativeWrite.call(this, bytes, options);
  if (options?.at === 0) headerBytes += written;
  else payloadBytes += written;
  return written;
};

access.flush = function () {
  nativeFlush.call(this);
  flushes += 1;
};

// A separate exchange, after the timed durable reply, samples and resets counters.
self.addEventListener("message", ({ data }) => {
  if (data !== "opfs-io") return;
  self.postMessage({ payloadBytes, headerBytes, flushes });
  payloadBytes = 0;
  headerBytes = 0;
  flushes = 0;
});
