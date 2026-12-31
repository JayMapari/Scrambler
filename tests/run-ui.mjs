import { spawn } from 'node:child_process'
import assert from 'node:assert/strict'
import { createServer } from 'vite'

for (const [mode, port, suite] of [
  ['analysis', 5184, 'tests/acceptance_ui.py'],
  ['projects', 5185, 'tests/local_auth_ui.py'],
  ['projects', 5186, 'tests/server_ui.py'],
]) {
  const cognito = suite === 'tests/server_ui.py'
  process.env.VITE_COGNITO_ORIGIN = cognito ? 'https://identity.invalid' : ''
  process.env.VITE_COGNITO_CLIENT_ID = cognito ? 'fixture' : ''
  const server = await createServer({
    mode,
    server: { host: '127.0.0.1', port, strictPort: true, hmr: false },
    logLevel: 'error',
  })
  try {
    // Browser fixtures intercept API calls before Vite can exercise the proxy.
    const routes = Object.keys(server.config.server.proxy ?? {})
    for (const endpoint of ['me', 'projects', 'projects/id/access', 'projects/id/briefs/1', 'analysis', 'analysis/extract', 'criterion', 'auth/login', 'auth/signup', 'auth/logout', 'auth/config']) {
      assert(routes.some(route => new RegExp(route).test('/api/v1/' + endpoint)), 'Missing proxy for ' + endpoint)
    }
    await server.listen()
    const child = spawn('python', ['-B', suite], { stdio: 'inherit' })
    process.exitCode = await new Promise((resolve, reject) => {
      child.on('error', reject)
      child.on('close', code => resolve(code ?? 1))
    })
    if (process.exitCode) break
  } finally {
    await server.close()
  }
}
