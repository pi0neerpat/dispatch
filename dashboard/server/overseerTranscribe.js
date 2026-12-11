import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, relative } from 'node:path'
import { setTimeout } from 'node:timers/promises'
import { httpError, run } from './process.js'

const clientConfig = '/Volumes/My Shared Files/VMShare/.host-media/client.json'

export async function transcribeAudio(audio, { configPath = process.env.HOST_MEDIA_CLIENT_CONFIG || clientConfig,
  ffmpeg = '/opt/homebrew/bin/ffmpeg' } = {}) {
  const mediaDir = dirname(configPath)
  const share = dirname(mediaDir)
  let config, scratch
  try {
    config = JSON.parse(await readFile(configPath, 'utf8'))
    scratch = await mkdtemp(join(mediaDir, 'dispatch-whisper-'))
  } catch {
    throw httpError(503, 'Whisper needs the VMShare mount and host-media configuration')
  }
  const input = join(scratch, 'input')
  const wav = join(scratch, 'audio.wav')
  const output = join(scratch, 'transcript')
  const hostPath = (file) => join(config.vm_prefix, relative(share, file))
  let jobPath
  const call = async (path, body, signal = AbortSignal.timeout(15_000)) => {
    const response = await fetch(config.whisper_url.replace(/\/$/, '') + path, {
      signal,
      headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }),
    })
    if (!response.ok) throw new Error(`Whisper host returned ${response.status}`)
    return response.json()
  }
  try {
    await writeFile(input, audio)
    try {
      await run(ffmpeg, ['-nostdin', '-loglevel', 'error', '-protocol_whitelist', 'file', '-format_whitelist',
        'matroska,webm,ogg,mov,mp4,m4a,3gp,3g2,mj2,wav,aac', '-i', input, '-vn', '-t', '120',
        '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav])
    } catch {
      throw httpError(422, 'Could not decode the recording')
    }
    const signal = AbortSignal.timeout(120_000)
    const { id } = await call('/jobs', { argv: ['--model', 'ggml-small.en.bin', '--file', hostPath(wav),
      '--output-txt', '--output-file', hostPath(output)] }, signal)
    if (typeof id !== 'string' || !id) throw new Error('Missing Whisper job ID')
    jobPath = '/jobs/' + encodeURIComponent(id)
    while (true) {
      const job = await call(jobPath, undefined, signal)
      if (['done', 'failed', 'cancelled'].includes(job.status)) {
        jobPath = undefined
        if (job.status !== 'done' || job.result?.exit_code !== 0) throw new Error('Whisper job failed')
        return (await readFile(output + '.txt', 'utf8')).trim()
      }
      await setTimeout(500, undefined, { signal })
    }
  } catch (error) {
    if (error.status) throw error
    if (error.name === 'TimeoutError' || error.name === 'AbortError') {
      throw httpError(503, 'Whisper did not finish within two minutes. Try recording again.')
    }
    throw httpError(503, 'Whisper could not transcribe the recording. Check the host-media service and try again.')
  } finally {
    if (jobPath) await call(jobPath + '/cancel', {}, AbortSignal.timeout(3000)).catch(() => {})
    await rm(scratch, { recursive: true, force: true })
  }
}
