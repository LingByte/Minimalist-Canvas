#!/usr/bin/env bun
/**
 * Run `tauri dev` while filtering a known-benign macOS Input Method Kit stderr line:
 *   error messaging the mach port for IMKCFRunLoopWakeUpReliable
 * That message comes from the system IMK/HIToolbox stack (WebKit focus / IME), not our app.
 * Electron/Tauri cannot fix it; filtering keeps the terminal readable.
 */
import { spawn } from "node:child_process";

const NOISE = /IMKCFRunLoopWakeUpReliable/;

const child = spawn("bunx", ["tauri", "dev", ...process.argv.slice(2)], {
    stdio: ["inherit", "inherit", "pipe"],
    env: process.env,
});

child.stderr?.on("data", (chunk) => {
    const text = chunk.toString("utf8");
    for (const line of text.split(/(\r?\n)/)) {
        if (!line || line === "\n" || line === "\r\n") {
            process.stderr.write(line);
            continue;
        }
        if (NOISE.test(line)) continue;
        process.stderr.write(line);
    }
});

child.on("exit", (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    process.exit(code ?? 1);
});
