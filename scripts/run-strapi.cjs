"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

function readCgroupLimitBytes() {
  const candidates = [
    "/sys/fs/cgroup/memory.max",
    "/sys/fs/cgroup/memory/memory.limit_in_bytes",
  ];
  for (const filePath of candidates) {
    try {
      const raw = fs.readFileSync(filePath, "utf8").trim();
      if (!raw || raw === "max") continue;
      const parsed = Number(raw);
      if (Number.isFinite(parsed) && parsed > 0 && parsed < os.totalmem()) {
        return parsed;
      }
    } catch {
      // Not running under Linux cgroups or file is inaccessible
    }
  }
  return os.totalmem();
}

function computeHeapLimitMb(command) {
  const overrideMb = Number(process.env.STRAPI_HEAP_MB);
  if (Number.isFinite(overrideMb) && overrideMb >= 128) {
    return Math.round(overrideMb);
  }

  const totalMb = Math.max(256, Math.floor(readCgroupLimitBytes() / (1024 * 1024)));
  const isBuildOrDev = command === "build" || command === "develop" || command === "dev";

  if (isBuildOrDev) {
    const cap = totalMb >= 4096 ? 4096 : Math.round(totalMb * 0.75);
    return Math.max(360, cap);
  }

  // Leave ~28% of RAM for V8 native allocations, buffers, Socket.IO, and OS
  return Math.max(300, Math.min(2048, Math.round(totalMb * 0.72)));
}

function resolveStrapiBin() {
  const strapiPkgDir = path.dirname(require.resolve("@strapi/strapi/package.json"));
  return path.join(strapiPkgDir, "bin", "strapi.js");
}

function main() {
  const args = process.argv.slice(2);
  const command = args[0] || "";
  const env = { ...process.env };
  const currentOptions = String(env.NODE_OPTIONS || "").trim();

  if (!/--max-old-space-size(?:=|\s+)/i.test(currentOptions)) {
    const heapMb = computeHeapLimitMb(command);
    env.NODE_OPTIONS = [currentOptions, `--max-old-space-size=${heapMb}`]
      .filter(Boolean)
      .join(" ");
  }

  const strapiBin = resolveStrapiBin();
  const result = spawnSync(process.execPath, [strapiBin, ...args], {
    stdio: "inherit",
    env,
  });

  if (result.error) {
    console.error("[run-strapi] Failed to start Strapi:", result.error);
    process.exit(1);
  }
  process.exit(result.status ?? (result.signal ? 1 : 0));
}

main();
