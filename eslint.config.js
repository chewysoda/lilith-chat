// npm run lint. Catches real mistakes (undefined names, unreachable code, typos in variable names), not style.
import js from '@eslint/js'
import globals from 'globals'

export default [
  { ignores: ['node_modules/', 'dist/', 'android/', 'desktop/public/vendor/', 'desktop/data/', 'chats/'] },
  js.configs.recommended,
  {
    rules: {
      // `catch {}` and `.catch(() => {})` are used on purpose for best-effort work (caches, cleanup, optional features)
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none', ignoreRestSiblings: true }],
      // control characters are matched on purpose when cleaning terminal and model output
      'no-control-regex': 'off',
      'no-useless-assignment': 'warn',
    },
  },
  { // the server, terminal app, electron shell and tests
    files: ['**/*.mjs', '**/*.cjs'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node } },
  },
  { files: ['**/*.cjs'], languageOptions: { sourceType: 'commonjs' } },
  { // the page: plain browser JS, plus the libraries index.html loads with <script> tags
    files: ['desktop/public/**/*.js'],
    languageOptions: {
      ecmaVersion: 'latest', sourceType: 'module',
      globals: { ...globals.browser, marked: 'readonly', DOMPurify: 'readonly', katex: 'readonly', hljs: 'readonly', QRCode: 'readonly', qrcode: 'readonly', renderMathInElement: 'readonly' },
    },
  },
]
