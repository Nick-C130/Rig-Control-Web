import { defineConfig, mergeConfig } from 'vitest/config';
import viteConfig from './vite.config';

// Two projects, picked by folder, so a new test file needs no configuration:
//   client  src/**                       jsdom (hooks, components, browser utils)
//   node    server/**, tests/unit/**     Node  (server modules, repo-wide checks)
// See tests/README.md for how to add a test.
//
// tests/fixtures/**/*.test.ts is deliberately in neither: those spawn a real
// rigctld / send real UDP to check the e2e fixtures. Run them with
// `npm run test:fixtures`.
export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      projects: [
        {
          extends: true,
          test: {
            name: 'client',
            environment: 'jsdom',
            include: ['src/**/*.test.{ts,tsx}'],
            setupFiles: ['./tests/unit/setup.ts'],
          },
        },
        {
          extends: true,
          test: {
            name: 'node',
            environment: 'node',
            include: ['server/**/*.test.ts', 'tests/unit/**/*.test.ts'],
          },
        },
      ],
      // `npm run test:coverage`. Unit tests only: e2e coverage is not counted.
      // Listing the sources makes files with no test at all show up as 0%.
      coverage: {
        include: ['src/**/*.{ts,tsx}', 'server/**/*.ts'],
        exclude: ['**/*.test.{ts,tsx}', '**/*.d.ts', 'src/types/**'],
        reporter: ['text-summary', 'html'],
      },
    },
  }),
);
