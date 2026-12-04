// Configuration ESLint (flat config) : typescript-eslint (avec types), react-hooks, jsx-a11y.
import js from '@eslint/js';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import { defineConfig } from 'eslint/config';

export default defineConfig(
  {
    ignores: ['dist', 'dev-dist', 'coverage', 'playwright-report', 'test-results', 'node_modules', '.netlify'],
  },
  js.configs.recommended,
  {
    files: ['**/*.{ts,tsx,mts}'],
    extends: [...tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: {
        project: ['./tsconfig.app.json', './tsconfig.node.json', './tsconfig.serveur.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { attributes: false } }],
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      eqeqeq: ['error', 'always'],
      'no-console': ['warn', { allow: ['warn', 'error'] }],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'jsx-a11y': jsxA11y,
    },
    rules: {
      ...reactHooks.configs.flat.recommended.rules,
      ...jsxA11y.flatConfigs.recommended.rules,
      // Interdit explicitement par D-12.
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']",
          message: 'dangerouslySetInnerHTML est interdit (D-12).',
        },
      ],
    },
  },
  {
    // Règles de dépendance entre couches (D-02) : le domaine est pur.
    files: ['src/domaine/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['react', 'react-*', 'react/*'], message: 'Le domaine doit rester pur (pas de React).' },
            { group: ['dexie', 'dexie-*'], message: 'Le domaine doit rester pur (pas de Dexie).' },
            { group: ['@/donnees/*', '@/ui/*', '@/pages/*', '@/export/*'], message: 'Le domaine ne dépend de rien.' },
          ],
        },
      ],
    },
  },
  {
    files: ['src/donnees/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@/ui/*', '@/pages/*'], message: 'La couche données ne dépend pas de l’UI.' },
          ],
        },
      ],
    },
  },
  {
    files: ['src/ui/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@/pages/*', '@/coquille/*'], message: 'Les composants UI ne dépendent pas des pages.' },
            {
              group: ['@/donnees/*', '!@/donnees/erreurs'],
              message: 'Les composants UI reçoivent leurs données par props (seul @/donnees/erreurs est permis).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/export/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@/ui/*', '@/pages/*', '@/coquille/*'], message: 'L’export ne dépend pas de l’UI.' },
            { group: ['@/donnees/*', '!@/donnees/audit'], message: 'L’export ne dépend que du journal d’audit.' },
          ],
        },
      ],
    },
  },
  {
    files: ['src/**/*.test.{ts,tsx}', 'src/test/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/unbound-method': 'off',
      'no-restricted-imports': 'off',
    },
  },
  {
    // Serveur (Netlify Functions) : Node, pas de dépendance au client.
    files: ['serveur/**/*.ts', 'netlify/**/*.mts', 'scripts/**/*.ts'],
    languageOptions: {
      globals: globals.node,
    },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@/*'], message: 'Le serveur importe par chemins relatifs (le bundler Netlify ignore l’alias @/).' },
            { group: ['react', 'react-*', 'react/*'], message: 'Le serveur ne dépend pas de React.' },
            { group: ['dexie', 'dexie-*'], message: 'Le serveur ne dépend pas de Dexie.' },
          ],
        },
      ],
    },
  },
  {
    files: ['serveur/**/*.test.ts', 'scripts/**/*.test.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'off',
      '@typescript-eslint/unbound-method': 'off',
    },
  },
  {
    files: ['scripts/serveur-local.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    files: ['*.config.{ts,js}', 'e2e/**/*.ts', 'eslint.config.js'],
    languageOptions: {
      globals: globals.node,
    },
  },
);
