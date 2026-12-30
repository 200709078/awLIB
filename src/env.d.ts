/// <reference types="vite/client" />
declare const __APP_VERSION__: string

interface Window {
  awLIB: { call(name: string, values: unknown[]): Promise<unknown> }
}
