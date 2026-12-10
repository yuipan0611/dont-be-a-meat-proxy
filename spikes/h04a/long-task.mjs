#!/usr/bin/env node
// H-04a spike: a long foreground tool call (Claude Code refuses a bare `sleep 45`).
const secs = Number(process.argv[2] || 45);
setTimeout(() => console.log(`long-task done after ${secs}s`), secs * 1000);
