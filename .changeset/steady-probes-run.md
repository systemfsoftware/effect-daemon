---
"@systemfsoftware/effect-daemon-spec": patch
---

Probe running children on every liveness tick. The supervisor armed the tick and never asked the child, so a hung child was never replaced. An answer that takes longer than one tick counts as a failed probe.

Stop children before releasing what their start acquired when a supervisor's scope closes. Until now the release came first, so a child was cut off instead of stopped in its own shutdown mode.
