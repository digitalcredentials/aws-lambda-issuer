/// <reference types="vite/client" />

interface ImportMetaEnv {
  // This stack's ExchangeApi output
  readonly VITE_EXCHANGE_API?: string
  // The web wallet's address, named to the browser's wallet chooser
  readonly VITE_WALLET_URL?: string
}

declare module 'credential-handler-polyfill';
