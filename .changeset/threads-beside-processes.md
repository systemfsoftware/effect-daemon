---
"@systemfsoftware/effect-daemon-process": minor
---

Add `WorkerMedium`, which supervises worker threads on Node.js and Bun, and `WorkerProgram`, which a worker runs. A worker that crashes, hangs, reports itself unhealthy or outgrows its heap limit is replaced while the others keep running.
