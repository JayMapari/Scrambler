import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    watch: { ignored: ['**/.playwright-mcp/**', '**/.tools/**'] },
    proxy: {
      '^/api/v1/(analysis|criterion|projects|me|auth)(/|$)': 'http://127.0.0.1:8000',
    },
  },
})
