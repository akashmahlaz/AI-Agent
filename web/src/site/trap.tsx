/** A field people never see or reach; only bots fill it in, and the server then keeps nothing. */
export function Trap() {
  return (
    <input
      name="website"
      type="text"
      tabIndex={-1}
      autoComplete="off"
      aria-hidden="true"
      defaultValue=""
      style={{ position: 'absolute', left: -9999, width: 1, height: 1, opacity: 0 }}
    />
  )
}

/** What the hidden field holds when the form is sent. */
export const trapValue = (form: HTMLFormElement) => String(new FormData(form).get('website') ?? '')
