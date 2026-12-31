/// <reference types="vite/client" />

import type { TideApi } from '../../shared/api'

declare global {
  interface Window {
    tide: TideApi
  }
}

export {}
