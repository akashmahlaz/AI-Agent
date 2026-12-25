// Every email the product sends, each a component written with email-safe
// markup (tables, inline styles) plus its plain-text part. Render one with
// react-dom/server's renderToStaticMarkup to get the HTML part.
export * from './parts'
export { InviteEmail, inviteMeta, inviteText } from './invite'
export { VerifyEmail, verifyMeta, verifyText, type VerifyProps } from './verify'
export { ReviewEmail, reviewMeta, reviewText } from './review'
export { AskEmail, askMeta, askText, ASK_ANSWERS, type AskProps } from './ask'
export { WeeklyEmail, weeklyMeta, weeklyText } from './weekly'
export { BudgetEmail, budgetMeta, budgetText, type BudgetProps } from './budget'
export { ReceiptEmail, receiptMeta, receiptText } from './receipt'
export { DeviceEmail, deviceMeta, deviceText, type DeviceProps } from './device'
export { DeletedEmail, deletedMeta, deletedText, type DeletedProps } from './deleted'
