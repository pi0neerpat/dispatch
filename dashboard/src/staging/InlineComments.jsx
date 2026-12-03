import { useState } from 'react'
import { Button, Textarea } from '../components/ui/index.jsx'

export default function InlineComments({ selection, comments, add, remove }) {
  const [text, setText] = useState('')
  return <div className="stack tight">
    <h3>Inline comments</h3>
    <p className="muted">Select text in the latest spec to comment.</p>
    {comments.map(({ quote, text }, index) => <div className="stack tight" key={index}>
      <blockquote>{quote}</blockquote>
      <p>{text}</p>
      <div><Button onClick={() => remove(index)} aria-label={`Remove comment ${index + 1}`}>Remove</Button></div>
    </div>)}
    {selection && <div className="stack tight">
      <blockquote>{selection}</blockquote>
      <Textarea aria-label="Comment" value={text} maxLength={4000} onChange={(event) => setText(event.target.value)} />
      <Button disabled={!text.trim() || comments.length >= 50} onClick={() => {
        add({ quote: selection, text: text.trim() })
        setText('')
      }}>Add comment</Button>
    </div>}
  </div>
}
