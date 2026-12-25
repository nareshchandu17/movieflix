import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const seedRouteFiles = [
  "app/api/seed-narrative/route.ts",
  "app/api/seed-moments/route.ts",
  "app/api/seed-mood/route.ts",
  "app/api/seed-streaks/route.ts",
];

test("AUD-003 public seed route files are not exposed", () => {
  const testDirectory = path.dirname(fileURLToPath(import.meta.url));
  const repositoryRoot = path.resolve(testDirectory, "..");

  for (const relativePath of seedRouteFiles) {
    assert.equal(
      fs.existsSync(path.join(repositoryRoot, relativePath)),
      false,
      `${relativePath} must remain absent from production route exposure`
    );
  }
});
