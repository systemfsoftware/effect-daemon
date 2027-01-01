import * as nodeModule from 'node:module'

const PACKAGE = '@systemfsoftware/effect-daemon-process'

// A worker thread starts a plain runtime, outside the test runner. Node runs the sources as
// they are, once their imports of built files point at them. Bun does that itself, has no
// such hook, and finds the sources through the condition it is started with.
if (typeof nodeModule.registerHooks === 'function') {
  nodeModule.registerHooks({
    resolve: (specifier, context, next) => {
      if (specifier === PACKAGE) return next(new URL('../../src/mod.ts', import.meta.url).href, context)
      const ours = specifier.startsWith('.') === true && /\/(?:src|tests)\//.test(String(context.parentURL))
      return next(ours ? specifier.replace(/\.js$/, '.ts') : specifier, context)
    },
  })
}
