# @systemfsoftware/effect-daemon-process

## 2.1.0

### Minor Changes

- Add `WorkerMedium`, which supervises worker threads on Node.js and Bun, and `WorkerProgram`, which a worker runs. A worker that crashes, hangs, reports itself unhealthy or outgrows its heap limit is replaced while the others keep running.

## 2.0.0

### Major Changes

- Require Node.js 26 or later. The packages now declare `engines.node` as `>=26.0.0`, the line the workspace tests on.

### Patch Changes

- Updated dependencies:
  - @systemfsoftware/effect-daemon-conformance@2.0.0
  - @systemfsoftware/effect-daemon-spec@7.0.0

## 1.1.0

### Minor Changes

- Require `effect` 4.2.1 or newer.

## 1.0.6

### Patch Changes

- Updated dependency @systemfsoftware/effect-daemon-conformance to 1.0.6

## 1.0.5

### Patch Changes

- Depends on published @systemfsoftware packages by caret range, so the package installs from npm.

## 1.0.4

### Patch Changes

- Requires Effect ^4.1.2.

## 1.0.3

### Patch Changes

- First release tagged from this repository and published to npm through trusted publishing.
