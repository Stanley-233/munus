export interface Round { id: string; number: number; name: string; startedAt: number }
export const instructionStatus = {
  submitted: '待批改', inProgress: '批改中', approved: '已批准', returned: '已退回', rejected: '已驳回', feedbacked: '已反馈',
}
export type InstructionStatus = keyof typeof instructionStatus
export interface InstructionRow {
  id: string; title: string; status: InstructionStatus; roundName: string | null
  submitter: string; submittedAt: number; revisionNumber: number
}
export interface InstructionPage { total: number; items: InstructionRow[]; nextCursor: string | null }
export interface Revision { number: number; title: string; content: string; type: string | null; submittedAt: number }
export interface InstructionDetail {
  id: string; version: number; status: InstructionStatus; submitterId: string; revisionNumber: number
  revisions: Revision[]
  reviews: { id: string; revisionNumber: number; toStatus: InstructionStatus; feedback: string | null; internalNote?: string; createdAt: number }[]
}
export interface MessageRow { id: string; title: string; roundId: string | null; senderId: string; senderName: string; createdAt: number; isBroadcast: boolean }
export interface MessageDetail extends MessageRow { content: string; recipients: { userId: string; readableAt: number }[] | null }
export interface MessageUser { userId: string; name: string }
export interface AuditRow { id: number; action: string; source: string; actorId: string; actorName?: string | null; occurredAt: number }
export interface AuditFilters { actors: { actorId: string; actorName: string | null }[]; actions: string[] }
