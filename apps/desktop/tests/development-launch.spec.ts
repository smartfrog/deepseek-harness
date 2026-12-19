import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const runtimeProcess = process
const originalArgv = process.argv

const state = vi.hoisted(() => ({
  spawn: vi.fn<(command: string, args: readonly string[], options: { env: NodeJS.ProcessEnv }) => EventEmitter>(),
}))

vi.mock('node:child_process', () => ({ spawn: state.spawn, execFileSync: () => '24.17.0\n' }))
vi.mock('node:module', () => ({ createRequire: () => () => '/fixtures/electron' }))
vi.mock('node:fs', async importOriginal => ({
  ...await importOriginal<typeof import('node:fs')>(),
  existsSync: () => true,
}))
vi.mock('../scripts/development-project.ts', () => ({ prepareDevelopmentProject: vi.fn() }))
vi.mock('../scripts/development-app.ts', () => ({ prepareDevelopmentApp: vi.fn() }))
vi.mock('../scripts/prepare-primary-runtime.ts', () => ({ preparePrimaryRuntime: vi.fn() }))

beforeEach(() => {
  vi.resetModules()
  state.spawn.mockReset()
  state.spawn.mockImplementation(() => {
    const child = new EventEmitter()
    queueMicrotask(() => child.emit('exit', 0, null))
    return child
  })
  runtimeProcess.argv = ['node', 'dev.ts', '--skip-build']
  vi.stubGlobal('process', { ...runtimeProcess, platform: 'linux', arch: 'arm64' })
  vi.stubEnv('DSH_DESKTOP_MAIN_INSPECT_PORT', '19329')
  vi.stubEnv('DSH_DESKTOP_RENDERER_DEBUG_PORT', '19322')
  vi.stubEnv('DSH_DESKTOP_HOST_INSPECT_PORT', '19330')
  vi.stubEnv('DSH_DESKTOP_OPEN_DEVTOOLS', '1')
  vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  runtimeProcess.argv = originalArgv
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
})

it('starts normally without inspector flags or automatic DevTools', async () => {
  await import('../scripts/dev.ts')
  const call = state.spawn.mock.calls[0]
  expect(call?.[1].some(argument => argument.startsWith('--inspect') || argument.startsWith('--remote-debugging'))).toBe(false)
  expect(call?.[2].env.DSH_DESKTOP_HOST_INSPECT_PORT).toBeUndefined()
  expect(call?.[2].env.DSH_DESKTOP_OPEN_DEVTOOLS).toBe('0')
})

it('enables all inspectors with an explicit debug option', async () => {
  process.argv.push('--debug')
  await import('../scripts/dev.ts')
  const call = state.spawn.mock.calls[0]
  expect(call?.[1]).toContain('--inspect=127.0.0.1:19329')
  expect(call?.[1]).toContain('--remote-debugging-port=19322')
  expect(call?.[2].env.DSH_DESKTOP_HOST_INSPECT_PORT).toBe('19330')
  expect(call?.[2].env.DSH_DESKTOP_OPEN_DEVTOOLS).toBe('1')
})

it('does not validate unused inspector ports during a normal launch', async () => {
  vi.stubEnv('DSH_DESKTOP_MAIN_INSPECT_PORT', 'not-a-port')
  await import('../scripts/dev.ts')
  expect(state.spawn).toHaveBeenCalledOnce()
})

it.each([
  'DSH_DESKTOP_MAIN_INSPECT_PORT',
  'DSH_DESKTOP_RENDERER_DEBUG_PORT',
  'DSH_DESKTOP_HOST_INSPECT_PORT',
])('rejects an invalid %s when debugging is enabled', async (name) => {
  process.argv.push('--debug')
  vi.stubEnv(name, '0')
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  await import('../scripts/dev.ts')
  expect(state.spawn).not.toHaveBeenCalled()
  expect(process.exitCode).toBe(1)
  expect(report).toHaveBeenCalledWith(`desktop development: ${name} must be an integer from 1 through 65535`)
})
