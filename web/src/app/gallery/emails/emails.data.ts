// The gallery's mailbox: which emails are in the list, in which group, and
// the sample "to" and "when" lines. The emails themselves (markup, subject,
// preview text and plain-text part) live in web/src/emails.
import type { ComponentType } from 'react'
import {
  AskEmail, askMeta, askText, BudgetEmail, budgetMeta, budgetText, DeletedEmail, deletedMeta, deletedText, DeviceEmail, deviceMeta, deviceText,
  InviteEmail, inviteMeta, inviteText, ReceiptEmail, receiptMeta, receiptText, ReviewEmail, reviewMeta, reviewText, VerifyEmail, verifyMeta,
  verifyText, WeeklyEmail, weeklyMeta, weeklyText,
} from '@/emails'
import type { IconName } from './icons'

export type Group = 'Tasks' | 'Team' | 'Billing' | 'Account'
export type EmailId = 'invite' | 'verify' | 'review' | 'ask' | 'weekly' | 'budget' | 'receipt' | 'device' | 'deleted'

export interface MailItem {
  id: EmailId
  group: Group
  icon: IconName
  unread?: boolean
  subject: string
  preview: string
  to: string
  when: string
  rel: string
  text: () => string
  // Each email's own props differ (the gallery passes the extras it knows).
  Email: ComponentType<never>
}

export const GROUPS: Group[] = ['Tasks', 'Team', 'Billing', 'Account']
export const FIRST: EmailId = 'review'

const ME = 'Akashdeep <akashdeep@kirana.example>'

export const MAILS: MailItem[] = [
  { id: 'invite', group: 'Team', icon: 'invite', unread: true, ...inviteMeta, to: 'Rohan Mehta <rohan@kirana.example>', when: 'Today, 09:12', rel: '2 hours ago', text: inviteText, Email: InviteEmail },
  { id: 'verify', group: 'Account', icon: 'verify', unread: true, ...verifyMeta, to: ME, when: 'Today, 10:48', rel: '12 minutes ago', text: verifyText, Email: VerifyEmail },
  { id: 'review', group: 'Tasks', icon: 'review', unread: true, ...reviewMeta, to: ME, when: 'Today, 10:31', rel: '29 minutes ago', text: reviewText, Email: ReviewEmail },
  { id: 'ask', group: 'Tasks', icon: 'ask', unread: true, ...askMeta, to: ME, when: 'Today, 10:05', rel: '55 minutes ago', text: askText, Email: AskEmail },
  { id: 'weekly', group: 'Team', icon: 'week', ...weeklyMeta, to: ME, when: 'Mon, 08:00', rel: 'Monday', text: weeklyText, Email: WeeklyEmail },
  { id: 'budget', group: 'Billing', icon: 'budget', ...budgetMeta, to: ME, when: '22 Dec, 16:40', rel: '3 days ago', text: budgetText, Email: BudgetEmail },
  { id: 'receipt', group: 'Billing', icon: 'receipt', ...receiptMeta, to: ME, when: '1 Dec, 06:02', rel: '24 days ago', text: receiptText, Email: ReceiptEmail },
  { id: 'device', group: 'Account', icon: 'device', ...deviceMeta, to: ME, when: 'Today, 07:58', rel: '3 hours ago', text: deviceText, Email: DeviceEmail },
  { id: 'deleted', group: 'Account', icon: 'bye', ...deletedMeta, to: 'Jonas Weber <jonas@weber.example>', when: '24 Dec, 18:20', rel: 'Yesterday', text: deletedText, Email: DeletedEmail },
]

// The deleted account's restore deadline, and the gallery's "now".
export const RESTORE_END = new Date('2027-01-24T18:20:00')
export const GALLERY_NOW = new Date('2026-12-25T11:00:00')
