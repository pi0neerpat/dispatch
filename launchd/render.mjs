import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { loadConfig } from '../dashboard/server/config.js'
import { atomicWrite } from '../dashboard/server/drafts.js'

const [root, node, cwf, claude, log, plist] = process.argv.slice(2)
const local = join(root, 'config.local.json')
const settings = existsSync(local) ? JSON.parse(readFileSync(local, 'utf8')) : {}
if (!settings.cwfBin || !settings.claudeBin) {
  settings.cwfBin ||= cwf
  settings.claudeBin ||= claude
  atomicWrite(local, JSON.stringify(settings, null, 2) + '\n')
}
const config = loadConfig(root)
const path = [...new Set([node, cwf, claude, config.cwfBin, config.claudeBin].map(dirname)
  .concat(['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']))].join(':')
const values = { NODE: node, REPO: root, LOG: log, PATH: path, HOME: homedir() }
const xml = (value) => value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c])
const template = readFileSync(join(root, 'launchd/com.dispatch.server.plist.template'), 'utf8')
atomicWrite(plist, template.replace(/@@(NODE|REPO|LOG|PATH|HOME)@@/g, (_, key) => xml(values[key])))
console.log(config.port)
