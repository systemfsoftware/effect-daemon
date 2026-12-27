---
'@systemfsoftware/effect-daemon-spec': patch
---

A supervisor step no longer validates its whole state several times. The supervisor builds that state itself from a policy checked once, so a step now costs about the same however many children the supervisor has.
