export default [
  {
    ignores: ['dist/**', 'dev-dist/**', 'node_modules/**', 'public/**'],
  },
  {
    // Note: @typescript-eslint/parser does not yet support TypeScript 7.0.
    // TypeScript static analysis runs via `npm run lint` (`tsc --noEmit`).
    // ESLint enforces core security & code-quality rules on JS/MJS/CJS files.
    files: ['**/*.{js,mjs,cjs}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
    },
    rules: {
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-script-url': 'error',
      'no-debugger': 'error',
      'eqeqeq': ['warn', 'smart'],
      'no-var': 'warn',
      'prefer-const': 'warn',
    },
  },
];
