import Mark from './provider-icon'

export interface Tile {
  id: string
  name: string
  /** A few words under the name, like "Connected". */
  note?: string
}

/** Providers to choose one of, each with its mark. */
export function ProviderTiles({ items, value, onPick }: { items: Tile[]; value?: string; onPick: (id: string) => void }) {
  return (
    <div className="ptiles" role="radiogroup" aria-label="Provider">
      {items.map((t) => (
        <button key={t.id} type="button" role="radio" aria-checked={value === t.id} onClick={() => onPick(t.id)}>
          <Mark name={t.name} size={20} />
          <span>
            {t.name}
            {t.note && <small>{t.note}</small>}
          </span>
        </button>
      ))}
    </div>
  )
}
