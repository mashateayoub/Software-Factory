import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'node_modules/**',
      'var/**',
      'tests/fixtures/**',
      'evaluations/datasets/**',
      '**/dist/**',
      'prisma/migrations/**',
    ],
  },
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'child_process',
              message: 'Use the provider-sdk subprocess runner (argv arrays, no shell).',
            },
          ],
        },
      ],
    },
  },
);
