import { useConferenceQuery, type ConferenceApi } from './data.ts'
import { useInbox } from './inboxState.ts'

export function useRoundState(api: ConferenceApi) {
  const { roundChange, connected } = useInbox()
  return useConferenceQuery('round-state', async signal => ({
    ...await api.roundState(signal), receivedAt: performance.now(),
  }), connected ? 60000 : 5000, roundChange)
}
export type RoundSample = NonNullable<ReturnType<typeof useRoundState>['data']>
export const roundStatus = { manual: '自由推进', ready: '等待开始', running: '进行中', paused: '倒计时已暂停', completed: '计划已结束' }
export const intakeLabels = { all: '开放全部指令', closed: '关闭指令提交', templates: '仅开放选定模板' }
