import type { RoundStep } from './rounds.ts'

export interface Round { id: string; number: number; name: string; startedAt: number; cycleNumber?: number | null; step?: RoundStep | null }
export const instructionStatus = {
  submitted: '待批改', inProgress: '批改中', approved: '已批准', returned: '已退回', rejected: '已驳回', feedbacked: '已反馈',
}
export type InstructionStatus = keyof typeof instructionStatus
export interface InstructionRow {
  id: string; title: string; status: InstructionStatus; roundName: string | null
  submitter: string; submittedAt: number; simulationAtMs: number | null; revisionNumber: number
}
export interface InstructionPage { total: number; items: InstructionRow[]; nextCursor: string | null }
export type FieldKind = 'text' | 'textarea' | 'select' | 'multiselect'
export interface TemplateField { key: string; label: string; description?: string | null; kind: FieldKind; required: boolean; options?: string[] | null }
export interface TemplateDefinition { name: string; titleMode: 'manual' | 'suggested' | 'fixed'; titlePattern?: string | null; fields: TemplateField[]; allowAttachments?: boolean }
export interface TemplateSummary { id: string; version: number; name: string; isDefault: boolean }
export interface PublishedTemplate { id: string; version: number; isDefault: boolean; archived: boolean; definition: TemplateDefinition }
export type FieldValues = Record<string, string | string[]>
export interface InstructionInput { title?: string; content?: string; type?: string | null; templateId?: string; templateVersion?: number; fieldValues?: FieldValues }
export interface MessageTag { id: string; name: string; archived: boolean }
export interface MessageText { title: string; content: string }
export interface MessageTemplateInput extends MessageText { name: string }
export interface MessageTemplate extends MessageTemplateInput { id: string; version: number }
export type MessageInput = (MessageText | { templateId: string; templateVersion?: number; fieldValues: Record<string, string> }) & {
  roundId?: string | null; audience: string; tagIds?: string[]; recipients?: { userId: string; readableAt?: number }[]
}
export interface Revision { templateId: string | null; templateVersion: number | null; fieldValues: FieldValues | null; number: number; title: string; content: string; type: string | null; submittedAt: number; simulationAtMs: number | null }
export interface InstructionDetail {
  id: string; roundName: string | null; roundId: string | null; version: number; status: InstructionStatus; submitterId: string; revisionNumber: number
  revisions: Revision[]
  reviews: { id: string; revisionNumber: number; toStatus: InstructionStatus; feedback: string | null; internalNote?: string; createdAt: number; simulationAtMs: number | null }[]
}
export interface MessageRow { tags: MessageTag[]; id: string; title: string; roundId: string | null; senderId: string; senderName: string; createdAt: number; simulationAtMs: number | null; isBroadcast: boolean; unread: boolean }
export interface MessageDetail extends MessageRow { content: string; recipients: { userId: string; readableAt: number }[] | null }
export interface ConferenceUserOption { userId: string; name: string }
export interface AuditRow { id: number; action: string; source: string; actorId: string | null; actorName?: string | null; occurredAt: number }
export interface AuditFilters { actors: { actorId: string; actorName: string | null }[]; actions: string[] }
export interface ConferenceAttachment {
  id: string
  name: string
  size: number
  revisionNumber: number | null
}
