# @systemfsoftware/effect-daemon-conformance

## 2.0.0

### Major Changes

- Require Node.js 26 or later. The packages now declare `engines.node` as `>=26.0.0`, the line the workspace tests on.

### Patch Changes

- Updated dependencies:
  - @systemfsoftware/effect-daemon-spec@7.0.0

## 1.1.0

### Minor Changes

- Require `effect` 4.2.1 or newer.

## 1.0.6

### Patch Changes

- Standby singletons no longer report ready before shard acquisition. A cluster singleton whose shard another runner owns now registers as a `standby`: it is not ready, children declared after it do not start until it owns its shard and its run signals ready, and `startTimeoutMillis` is measured from shard acquisition rather than registration. Losing the shard is a handoff, not a failure: the child returns to standby without a termination, restart, or intensity charge. The supervisor starts children in declared order, each gated on the readiness of the ones before it, and status and the trace expose `standby`, `acquired`, `ready` and `released` transitions for every child.

## 1.0.5

### Patch Changes

- Depends on published @systemfsoftware packages by caret range, so the package installs from npm.

## 1.0.4

### Patch Changes

- Requires Effect ^4.1.2.

## 1.0.3

### Patch Changes

- First release tagged from this repository and published to npm through trusted publishing.
