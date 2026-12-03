// Adapted from the shadcn/ui Radix registry with Dispatch's theme classes.
import { forwardRef } from 'react'
import * as CheckboxPrimitive from '@radix-ui/react-checkbox'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { Slot } from '@radix-ui/react-slot'
import { cva } from 'class-variance-authority'
import { Check, ChevronDown, X } from 'lucide-react'
import { cn } from '../../lib/utils.js'

const buttonVariants = cva('button', {
  variants: { variant: { outline: '', primary: 'button--primary' } },
})

export const Button = forwardRef(function Button({ className, variant = 'outline', type, asChild, ...props }, ref) {
  const Component = asChild ? Slot : 'button'
  return <Component ref={ref} type={asChild ? type : type ?? 'button'} data-slot="button"
    data-variant={variant} className={cn(buttonVariants({ variant }), className)} {...props} />
})

export function Input({ className, type, ...props }) {
  return <input type={type} data-slot="input" className={cn('control', className)} {...props} />
}

export function Textarea({ className, ...props }) {
  return <textarea data-slot="textarea" className={cn('control', className)} {...props} />
}

export function Badge({ className, ...props }) {
  return <span data-slot="badge" className={cn('badge', className)} {...props} />
}

export function NativeSelect({ className, ...props }) {
  return <span data-slot="native-select-wrapper" className={cn('native-select', className)}>
    <select data-slot="native-select" className="control" {...props} />
    <ChevronDown data-slot="native-select-icon" aria-hidden="true" />
  </span>
}

export function Checkbox({ className, ...props }) {
  return <CheckboxPrimitive.Root data-slot="checkbox" className={cn('checkbox', className)} {...props}>
    <CheckboxPrimitive.Indicator data-slot="checkbox-indicator"><Check aria-hidden="true" /></CheckboxPrimitive.Indicator>
  </CheckboxPrimitive.Root>
}

export function Modal({ open, onOpenChange, title, description, drawer = false, children }) {
  return <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay data-slot="dialog-overlay" className="overlay" />
      <DialogPrimitive.Content data-slot="dialog-content" className={cn('dialog', drawer && 'drawer')}>
        <div data-slot="dialog-header" className="dialog-heading">
          <DialogPrimitive.Title data-slot="dialog-title">{title}</DialogPrimitive.Title>
          <DialogPrimitive.Close asChild><Button aria-label="Close"><X size={16} /></Button></DialogPrimitive.Close>
        </div>
        <DialogPrimitive.Description data-slot="dialog-description" className="muted">{description}</DialogPrimitive.Description>
        {children}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>
}
