import { useState, type Ref } from 'react'

interface Props {
  id: string
  value: string
  onChange: (value: string) => void
  onBlur?: () => void
  autoComplete: string
  placeholder?: string
  describedBy?: string
  invalid?: boolean
  inputRef?: Ref<HTMLInputElement>
  className?: string
  spellCheck?: boolean
}

/** A password box with the designs' Show / Hide button inside it. */
export function PasswordField({ id, value, onChange, onBlur, autoComplete, placeholder, describedBy, invalid, inputRef, className, spellCheck }: Props) {
  const [shown, setShown] = useState(false)
  return (
    <div className="pw">
      <input
        ref={inputRef}
        className={className ? `input ${className}` : 'input'}
        id={id}
        type={shown ? 'text' : 'password'}
        autoComplete={autoComplete}
        spellCheck={spellCheck}
        placeholder={placeholder}
        aria-describedby={describedBy}
        aria-invalid={invalid ? true : undefined}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onBlur}
      />
      <button className="eye" type="button" aria-pressed={shown} onClick={() => setShown((s) => !s)}>
        {shown ? 'Hide' : 'Show'}
      </button>
    </div>
  )
}
