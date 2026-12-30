import { useLayoutEffect } from 'react'

// What stands on the page until it is ready: its rough shape, in light bars.
// The very first HTML is the same file for every address, so a line of script
// in <head> says which shape fits (AT, before the first paint), and the CSS in
// styles.css shows only that one.

const TOKEN = 'lovecode_access_token'
/** The signed-in app's first path segments, and the site's. Any other page (signing in, invites) waits blank. */
const APP = /^\/(activity|admin|agents|analytics|automations|board|chat|console|emails|environments|inbox|integrations|mobile|projects|repos|review|secrets|settings|states|support)(\/|$)/
const SITE = /^\/($|about|acceptable-use|blog|careers|changelog|contact|cookies|customers|docs|download|dpa|enterprise|pricing|privacy|product|security|status|terms)/

const SET = `function(){var d=document.documentElement,p=location.pathname,s=localStorage;d.dataset.at=${APP}.test(p)?s.getItem('${TOKEN}')?s.getItem('lc-side-collapsed')==='1'?'page':'app':'':${SITE}.test(p)?'site':''}`
export const AT = `try{(${SET})()}catch(e){}`

function mark() {
  try {
    const d = document.documentElement
    const p = location.pathname
    d.dataset.at = APP.test(p) ? (localStorage.getItem('lc-side-collapsed') === '1' ? 'page' : 'app') : SITE.test(p) ? 'site' : ''
  } catch {
    // No storage: it waits blank.
  }
}

/** Light bars where lines of text will be. */
export function Bones({ rows = 3, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div className="bones" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <i key={i} className="bone" style={{ width: `${88 - ((i * 23) % 47)}%` }} />
      ))}
    </div>
  )
}

export function Boot() {
  useLayoutEffect(mark, [])
  return (
    <div className="boot" role="status" aria-label="Loading">
      <div className="boot-side">
        <i className="bone" />
        <i className="bone box" />
        <Bones rows={7} />
      </div>
      <div className="boot-page">
        <div className="boot-top">
          <i className="bone" />
          <i className="bone" />
        </div>
        <div className="boot-body">
          <i className="bone big" />
          <Bones rows={4} />
          <i className="bone box" />
        </div>
      </div>
    </div>
  )
}
