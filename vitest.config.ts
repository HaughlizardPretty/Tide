import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src/renderer/src'),
      '@shared': resolve(__dirname, 'src/shared')
    }
  },
  test: {
    include: ['src/main/**/*.spec.ts', 'src/renderer/src/**/*.spec.ts', 'src/shared/**/*.spec.ts']
  }
})
