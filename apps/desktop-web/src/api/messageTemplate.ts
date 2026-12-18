import type { MessageText } from './conference.ts'

// Match the server's single-pass substitution, including escaped braces.
const token = /\{\{|\}\}|\{([A-Za-z0-9_\u4e00-\u9fff.-]{1,64})\}/g

export function previewMessage(template: MessageText, values: Record<string, string> = {}) {
  const fields = new Set<string>()
  let complete = true
  function render(pattern: string, limit: number) {
    let length = 0
    const result = pattern.replace(token, (match, key?: string) => {
      if (!key) return match[0]
      const value = Object.hasOwn(values, key) ? values[key] : ''
      if (!fields.has(key) && !value.trim()) complete = false
      fields.add(key)
      // Bound repeated substitutions even when a plugin provides a very long field.
      length += value.length
      return length > limit ? '' : value || match
    })
    return length > limit || result.length > limit ? null : result
  }
  const title = render(template.title, 250)
  const content = render(template.content, 100000)
  return { fields: [...fields], complete, title, content }
}
