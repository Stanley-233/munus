import type { TemplateField } from './conference.ts'
import type { MunusClient } from './munusClient.ts'

export type RegistrationField = Omit<TemplateField, 'kind'> & { kind: TemplateField['kind'] | 'file' }
export interface FormDefinition { title: string; description?: string; fields: RegistrationField[] }
export interface RegistrationState {
  enabled: boolean
  published: boolean
  expired: boolean
  version: number
  definition?: FormDefinition
  publicId: string
  closesAt?: number
  template?: string
}
export type Decision = 'pending' | 'accepted' | 'rejected'
export type Answer = { label: string; value: string; fileId?: string }
export interface Application {
  id: string
  version: number
  submittedAt: number
  answers: Answer[]
  decision: Decision
  username?: string
  invitationId?: string
  expired: boolean
}
export type RegistrationApi = ReturnType<MunusClient['registration']>

export async function publicLink(id: string) {
  let origin = import.meta.env.VITE_MUNUS_DEV_ORIGIN ?? 'http://127.0.0.1:5073'
  if (import.meta.env.PROD) {
    const response = await fetch('/_munus/server')
    if (!response.ok) throw new Error('无法获取当前服务器地址。')
    origin = (await response.json()).active
  }
  return new URL('/apply/' + id, origin).href
}
