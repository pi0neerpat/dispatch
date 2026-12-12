import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronUp, Mic, Send, Square } from 'lucide-react'
import { Button, Input } from '../components/ui/index.jsx'
import claudeIcon from './agents/claude.png'
import codexIcon from './agents/codex.png'

const tab = crypto.randomUUID()
const chatKey = ['overseer', 'chat']
export const snapshotKey = ['overseer', 'snapshot']
const initialChat = { messages: [], sending: false, error: '' }
const providers = {
  claude: { label: 'Claude', icon: claudeIcon },
  codex: { label: 'Codex', icon: codexIcon },
}

function ProviderIcon({ agent, labeled = false }) {
  const provider = providers[agent]
  return <img className="overseer-provider-icon" src={provider.icon} alt={labeled ? provider.label : ''} />
}

async function post(path, body, type, signal) {
  const response = await fetch('/api/overseer/' + path, {
    method: 'POST', body, signal, headers: { 'Content-Type': type },
  })
  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    throw new Error(payload?.error ?? `Request failed (${response.status})`)
  }
  return response
}

export default function OverseerChat({ busy, hidden }) {
  const client = useQueryClient()
  const { data: chat } = useQuery({ queryKey: chatKey, enabled: false, initialData: initialChat, gcTime: Infinity })
  const [input, setInput] = useState('')
  const [agent, setAgent] = useState('claude')
  const [expanded, setExpanded] = useState(true)
  const [mic, setMic] = useState('')
  const [micError, setMicError] = useState('')
  const media = useRef(null)
  const list = useRef(null)

  useEffect(() => () => {
    const recording = media.current
    media.current = null
    recording?.controller.abort()
    recording?.stream?.getTracks().forEach((track) => track.stop())
    clearTimeout(recording?.timer)
  }, [])

  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight
  }, [chat.messages, expanded])

  async function send(event) {
    event.preventDefault()
    const message = input.trim()
    if (!message || mic || busy || client.getQueryData(chatKey).sending) return
    const update = (fn) => client.setQueryData(chatKey, fn)
    update((state) => ({ ...state, sending: true, error: '' }))
    try {
      const response = await post('chat', JSON.stringify({ message, tab, agent }), 'application/json')
      update((state) => ({ ...state, messages: [...state.messages, { role: 'You', text: message }, { role: agent, text: '' }] }))
      setInput((current) => current.trim() === message ? '' : current)
      setExpanded(true)
      let buffer = ''
      let finished = false
      for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
        const frames = (buffer + chunk).split('\n\n')
        buffer = frames.pop()
        for (const frame of frames) {
          if (!frame.startsWith('data: ')) continue
          const event = JSON.parse(frame.slice(6))
          if (event.type === 'activity') client.setQueryData(snapshotKey, (current) => current && {
            ...current, agentActive: event.agentActive, inspecting: event.inspecting,
          })
          if (event.type === 'text') update((state) => ({
            ...state, messages: [...state.messages.slice(0, -1), { role: state.messages.at(-1).role, text: state.messages.at(-1).text + event.text }],
          }))
          if (event.type === 'turn_error') throw new Error(event.error)
          if (event.type === 'turn_done') finished = true
        }
      }
      if (!finished) throw new Error('The Overseer reply was interrupted')
    } catch (error) {
      update((state) => ({ ...state, error: error.message }))
    } finally {
      update((state) => ({ ...state, sending: false }))
      void client.invalidateQueries({ queryKey: snapshotKey })
    }
  }

  async function record() {
    if (mic === 'recording') {
      media.current.recorder.stop()
      setMic('transcribing')
      return
    }
    if (media.current) return
    setMicError('')
    const recording = { controller: new AbortController() }
    media.current = recording
    setMic('requesting')
    const finish = () => {
      clearTimeout(recording.timer)
      recording.stream?.getTracks().forEach((track) => track.stop())
      if (media.current === recording) {
        media.current = null
        setMic('')
      }
    }
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('Microphone recording is unavailable')
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      recording.stream = stream
      if (media.current !== recording) return finish()
      const mimeType = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((type) => MediaRecorder.isTypeSupported(type))
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined)
      recording.recorder = recorder
      const chunks = []
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data) }
      recorder.onerror = () => {
        if (media.current === recording) setMicError('Microphone recording failed')
        finish()
      }
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop())
        if (media.current !== recording) return
        setMic('transcribing')
        try {
          const type = recorder.mimeType || chunks[0]?.type || 'audio/webm'
          const audio = new Blob(chunks, { type })
          const response = await post('transcribe', audio, type, recording.controller.signal)
          const { text } = await response.json()
          if (media.current !== recording) return
          if (text) setInput((current) => [current.trimEnd(), text].filter(Boolean).join(' '))
          else setMicError('Whisper did not detect any speech')
        } catch (error) {
          if (media.current === recording) setMicError(error.message)
        } finally {
          finish()
        }
      }
      recorder.start()
      recording.timer = setTimeout(() => { if (recorder.state === 'recording') recorder.stop() }, 120_000)
      setMic('recording')
    } catch (error) {
      if (media.current === recording) setMicError(error.message)
      finish()
    }
  }

  const hasMessages = chat.messages.length > 0
  const recording = mic === 'recording'
  const status = recording ? 'Recording…' : mic === 'transcribing' ? 'Transcribing…' : mic === 'requesting' ? 'Waiting for microphone…'
    : busy || chat.sending ? 'Overseer is working…' : ''
  return <section className="overseer-chat" aria-label="Overseer chat" hidden={hidden}>
    {hasMessages && expanded && <div id="overseer-messages" className="overseer-messages" ref={list} role="log" aria-label="Conversation">
      {chat.messages.filter(({ text }) => text).map(({ role, text }, index) => {
        const provider = role.toLowerCase()
        return <p key={index}><strong>{providers[provider] ? <ProviderIcon agent={provider} labeled /> : role}</strong> {text}</p>
      })}
    </div>}
    {(chat.error || micError) && <p role="alert" className="overseer-error">{chat.error || micError}</p>}
    {status && <p role="status" className="overseer-chat-status">{status}</p>}
    <form onSubmit={send} className="overseer-composer">
      <div className="overseer-agent-picker" role="group" aria-label="Overseer agent">
        {['claude', 'codex'].map((provider) => <Button key={provider} type="button"
          className={agent === provider ? 'is-selected' : ''} aria-label={providers[provider].label}
          aria-pressed={agent === provider} title={providers[provider].label}
          disabled={chat.sending} onClick={() => setAgent(provider)}>
          <ProviderIcon agent={provider} />
        </Button>)}
      </div>
      {hasMessages && <Button aria-label={expanded ? 'Hide conversation' : 'Show conversation'}
        aria-controls="overseer-messages" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
        {expanded ? <ChevronDown size={17} /> : <ChevronUp size={17} />}
      </Button>}
      <Input aria-label="Message Overseer" placeholder="Message Overseer" value={input}
        onChange={(event) => setInput(event.target.value)} />
      <Button aria-label={recording ? 'Stop recording' : 'Record audio'} aria-pressed={recording}
        disabled={!!mic && !recording} onClick={record}>
        {recording ? <Square size={17} /> : <Mic size={17} />}
      </Button>
      <Button type="submit" variant="primary" aria-label="Send message"
        disabled={!input.trim() || busy || chat.sending || !!mic}><Send size={16} /></Button>
    </form>
  </section>
}
