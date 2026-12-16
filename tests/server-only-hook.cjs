/* eslint-disable @typescript-eslint/no-require-imports -- CommonJS preload hook for tsx */
// Lets server modules run under tsx in integration tests: `server-only` throws
// outside the React server runtime, so it is mapped to an empty module.
//   npx tsx --require ./tests/server-only-hook.cjs tests/sim.integration.ts
const Module = require("module");
const orig = Module._resolveFilename;
Module._resolveFilename = function (request, ...rest) {
  if (request === "server-only") return require.resolve("./server-only-empty.cjs");
  return orig.call(this, request, ...rest);
};
