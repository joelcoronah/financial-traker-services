// Config mínima (flat config, ESLint 9+) para TypeScript.
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'generated/**'] },
  ...tseslint.configs.recommended,
  {
    rules: {
      // El compilador de TS ya avisa de esto; con decorators de Nest da falsos positivos.
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },
);
