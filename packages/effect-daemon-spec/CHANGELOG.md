# @systemfsoftware/effect-daemon-spec

## 6.1.0

### Minor Changes

- Require `effect` 4.2.1 or newer.

### Patch Changes

- A supervisor step no longer validates its whole state several times. The supervisor builds that state itself from a policy checked once, so a step now costs about the same however many children the supervisor has.

## 6.0.8

### Patch Changes

- Releases are versioned by pnpm from this version on. The published code is unchanged.

## 6.0.6

### Patch Changes

- Standby singletons no longer report ready before shard acquisition. A cluster singleton whose shard another runner owns now registers as a `standby`: it is not ready, children declared after it do not start until it owns its shard and its run signals ready, and `startTimeoutMillis` is measured from shard acquisition rather than registration. Losing the shard is a handoff, not a failure: the child returns to standby without a termination, restart, or intensity charge. The supervisor starts children in declared order, each gated on the readiness of the ones before it, and status and the trace expose `standby`, `acquired`, `ready` and `released` transitions for every child.

## 6.0.5

### Patch Changes

- Depends on published @systemfsoftware packages by caret range, so the package installs from npm.

## 6.0.4

### Patch Changes

- Requires Effect ^4.1.2.

## 6.0.3

### Patch Changes

- First release tagged from this repository and published to npm through trusted publishing.
