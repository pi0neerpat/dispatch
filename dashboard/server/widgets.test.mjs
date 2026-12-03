import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fixture, serveTest } from './test-fixture.mjs'

test('AS4: widget command sandbox rejects escapes and caches authorized output', async (t) => {
  const config = fixture(t)
  const count = join(config.root, 'count')
  const script = join(config.widgetDir, 'collect with space.py')
  const overlayScript = join(config.vibeOverlayDir, 'action.py')
  const outside = join(config.root, 'x.py')
  writeFileSync(script, `with open(${JSON.stringify(count)}, 'a') as f: f.write('one\\n')\nprint('collected')\n`)
  writeFileSync(overlayScript, 'import sys\nprint(sys.argv[1])\n')
  writeFileSync(outside, 'raise RuntimeError("must never run")')
  symlinkSync(outside, join(config.widgetDir, 'symlink.py'))
  symlinkSync(overlayScript, join(config.widgetDir, 'overlay.py'))
  const { request, url } = await serveTest(t, config)
  const execute = (command, status) => request('/widgets/run', 'POST', { command }, status)
  await execute('/bin/sh', 403)
  await execute(`python3 -I "${script}"`, 403)
  await execute(`/usr/bin/../bin/python3 -I "${script}"`, 403)
  await execute(`/usr/bin/python3 "${script}"`, 403)
  await execute('/usr/bin/python3 -I', 403)
  await execute('/usr/bin/python3 -I -c "print(1)"', 403)
  await execute('/usr/bin/python3 -I overlay.py', 403)
  await execute(`/usr/bin/python3 -I "${config.widgetDir}/../x.py"`, 403)
  await execute(`/usr/bin/python3 -I "${config.widgetDir}/symlink.py"`, 403)
  await execute(`/usr/bin/python3 -I "${script}" | /bin/sh`, 403)
  assert.deepEqual(await execute(`/usr/bin/python3 -I "${config.widgetDir}/overlay.py" 'action argument'`),
    { output: 'action argument\n', error: null })
  const command = `'/usr/bin/python3' '-I' '${script}'`
  const [one, two] = await Promise.all([execute(command), execute(command)])
  assert.deepEqual(one, { output: 'collected\n', error: null })
  assert.deepEqual(two, one)
  assert.equal(readFileSync(count, 'utf8'), 'one\n')
  const external = await fetch(`${url}/widgets/run`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'http://elsewhere.invalid' }, body: JSON.stringify({ command }) })
  assert.equal(external.status, 403)
})
