import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

export default defineConfig([
  globalIgnores(['.next/', 'node_modules/', 'test-results/', 'playwright-report/', 'next-env.d.ts']),
  js.configs.recommended,
  tseslint.configs.recommended,
]);
