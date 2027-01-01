import recommended from '@systemfsoftware/oxlint-config-recommended'
import { defineConfig } from 'oxlint'

export default defineConfig({
  extends: [recommended],
  overrides: [
    {
      // The one door to the runtime's threads: Effect's own worker module hides the exit code
      // and the exit event, and this medium reports both.
      files: ['src/worker-threads.ts'],
      rules: { 'no-restricted-imports': 'off' },
    },
  ],
})
