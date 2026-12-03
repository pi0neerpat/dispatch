import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { resolve } from 'node:path'

const exec = promisify(execFile)
export const run = (file, args, options) => exec(file, args, {
  timeout: 30_000, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024, ...options,
})
export const failure = (error) => (error.stderr?.trim() || (error.killed ? 'Command timed out' : error.message)).slice(-1600)
export const cwfEnv = (config) => ({ ...process.env, CWF_STATE_HOME: resolve(config.cwfStateRoot, 'workflows') })
export const httpError = (status, message) => Object.assign(new Error(message), { status })
export const route = (fn) => (req, res, next) => Promise.resolve().then(() => fn(req, res)).catch(next)
