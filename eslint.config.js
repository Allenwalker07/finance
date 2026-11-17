// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config');
const expoConfig = require("eslint-config-expo/flat");

const OFFLINE = 'The app makes no network calls (CLAUDE.md: no backend, no network).';

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ["dist/*"],
  },
  {
    // Offline by construction (Deliverable 9): no networking APIs or HTTP libraries in app code.
    files: ['src/**/*.{ts,tsx}', 'modules/**/*.ts'],
    rules: {
      'no-restricted-globals': ['error', ...['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'].map((name) => ({ name, message: OFFLINE }))],
      'no-restricted-imports': ['error', { paths: ['axios', 'expo-updates', 'expo-network', 'expo-web-browser', 'expo-auth-session'].map((name) => ({ name, message: OFFLINE })) }],
    },
  },
]);
