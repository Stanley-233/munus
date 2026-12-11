import type { Round } from './conference.ts'

export interface RoundStep {
  key: string
  name: string
  task: string
  durationSeconds: number | null
  intake: 'all' | 'closed' | 'templates'
  templateIds: string[]
}
export interface RoundLoop { firstKey: string; lastKey: string; cycles: number | null }
export interface RoundPlan { version: number; steps: RoundStep[]; lockedCount: number; loop: RoundLoop | null }
export interface RoundState {
  version: number
  status: 'manual' | 'ready' | 'running' | 'paused' | 'completed'
  current: Round | null
  step: RoundStep | null
  deadlineMs: number | null
  remainingMs: number | null
  serverNowMs: number
}
export type RoundAction = 'start' | 'advance' | 'pause' | 'resume' | 'extend' | 'exitLoop' | 'finish'
