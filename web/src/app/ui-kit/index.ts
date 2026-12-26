// The shared ui-kit for the team and admin pages. Import what you need:
//   import { Dialog, Tag, useToast, usePreview, PreviewBar } from '@/app/ui-kit'
// Importing anything from here also loads kit.css. See README.md.
import './kit.css'

export { cx, reducedMotion } from './cx'
export { KitLayer } from './layer'
export { DESIGN_TOOLS, usePreview, PreviewBar, type PreviewStates } from './preview'
export { useToast } from './toast'
export { Dialog } from './dialog'
export { Drawer } from './drawer'
export { Avatar, AvatarStack, avatarTone, initials } from './avatar'
export { AgentMark, AgentTeam, TEAM, AGENT, type AgentState, type Role } from './agents'
export { Tag, FilterChip, SealedValue } from './chips'
export { Seg, Switch } from './controls'
