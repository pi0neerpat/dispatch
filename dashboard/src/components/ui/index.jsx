import * as Dialog from '@radix-ui/react-dialog'
import { X } from 'lucide-react'

export function Button({ className = '', variant = 'outline', type = 'button', ...props }) {
  return <button type={type} className={`button button--${variant} ${className}`} {...props} />
}

export function Input(props) { return <input className="control" {...props} /> }
export function Textarea(props) { return <textarea className="control" {...props} /> }
export function Badge({ children }) { return <span className="badge">{children}</span> }

export function Modal({ open, onOpenChange, title, description, drawer = false, children }) {
  return <Dialog.Root open={open} onOpenChange={onOpenChange}>
    <Dialog.Portal>
      <Dialog.Overlay className="overlay" />
      <Dialog.Content className={drawer ? 'dialog drawer' : 'dialog'}>
        <div className="dialog-heading">
          <Dialog.Title>{title}</Dialog.Title>
          <Dialog.Close asChild><Button aria-label="Close"><X size={16} /></Button></Dialog.Close>
        </div>
        <Dialog.Description className="muted">{description}</Dialog.Description>
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>
}
