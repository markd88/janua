// typescript-eslint needs the TypeScript 6 compiler API, which TypeScript 7 no longer ships.
// Give the lint tooling its own private copy; the project still builds and type-checks with 7.
// Delete this file once typescript-eslint supports 7:
// https://github.com/typescript-eslint/typescript-eslint/issues/10940
const NEEDS_TS6 = /^(typescript-eslint|ts-api-utils|@typescript-eslint\/.+)$/;

function readPackage(pkg) {
  if (NEEDS_TS6.test(pkg.name) && pkg.peerDependencies?.typescript) {
    delete pkg.peerDependencies.typescript;
    pkg.dependencies = { ...pkg.dependencies, typescript: "~6.0.3" };
  }
  return pkg;
}

export const hooks = { readPackage };
