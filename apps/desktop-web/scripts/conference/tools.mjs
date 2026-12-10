import { defineTool } from '@deepseek-ai/dsh-tools'

const decisions = ['inProgress', 'returned', 'approved', 'rejected', 'feedbacked']
const text = (description, required = false) => ({ type: 'string', description, ...(required && { required: true }) })
const id = text('从指令列表或详情取得的指令 ID。', true)
const expectedVersion = { type: 'integer', required: true, description: '刚读取的 version，发生冲突时重新读取详情。' }
const draft = {
  title: text('指令标题。', true),
  content: text('完整正文。', true),
  type: text('指令类型。'),
}
const definitions = {
  list_instruction: {
    description: '在当前会议中按权限检索指令摘要。只问数量时用 count。默认按最近提交排序，返回 10 条。',
    parameters: {
      query: text('匹配标题或当前正文的关键词。'),
      statuses: { type: 'array', items: { type: 'string', enum: ['submitted', ...decisions] },
        description: '待批用 submitted；尚未处理完可同时选 submitted 和 inProgress。' },
      round: text('current 表示当前会期，none 表示全会级，也可填会期 ID。省略表示所有会期。'),
      submitterId: text('可选的提交席位用户 ID。'),
      mode: { type: 'string', enum: ['list', 'count'] },
      limit: { type: 'integer', description: '每页 1–30 条，默认 10 条。' },
      cursor: text('沿用相同筛选条件，传入上一页的 nextCursor。'),
    },
  },
  get_instruction: {
    description: '读取指定指令的当前正文、版本和可见批改意见。需要比较历史正文时开启 includeHistory。',
    parameters: { id, includeHistory: { type: 'boolean' } },
  },
  submit_instruction: {
    description: '正式提交新指令。仅起草或讨论时在对话中给出草稿。',
    parameters: { ...draft, roundId: text('关联的会期 ID。省略即归整场会议。') },
  },
  resubmit_instruction: {
    description: '原提交人把已退回的指令修改后正式重提。沿用原指令编号和会期。',
    parameters: { id, expectedVersion, ...draft },
  },
  review_instruction: {
    description: '正式批改指定版本。代表能看到 feedback；internalNote 仅有批改权限的成员可见。仅征求建议时在对话中拟稿。',
    parameters: { id, expectedVersion, decision: { type: 'string', enum: decisions },
      feedback: text('正式发给代表的反馈。退回、驳回或标为已反馈时必填。'),
      internalNote: text('主席团内部备注。可单独提交，保持原状态。') },
  },
}

export function conferenceTools(context, call) {
  const result = new Map()
  for (const [name, definition] of Object.entries(definitions)) {
    if (name === 'review_instruction' && !context.canReview) continue
    const tool = defineTool({
      ...definition, name,
      description: definition.description + ' 当前会议与席位：' + context.label,
      output: { schema: { type: 'object', properties: {}, additionalProperties: true },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }] },
      execute: (args, exec) => call(name, args, exec),
    })
    result.set(name, tool)
  }
  return result
}
