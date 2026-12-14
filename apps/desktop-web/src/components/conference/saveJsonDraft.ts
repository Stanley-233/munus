export async function saveJsonDraft(filename: string, definition: unknown) {
  const blob = new Blob([JSON.stringify(definition, null, 2)], { type: 'application/json' })
  return saveBlob(filename, blob)
}

export async function saveBlob(filename: string, blob: Blob) {
  const picker = (window as Window & { showSaveFilePicker?: (options: { suggestedName: string }) => Promise<FileSystemFileHandle> }).showSaveFilePicker
  if (picker) {
    try {
      const handle = await picker.call(window, { suggestedName: filename })
      const stream = await handle.createWritable()
      await stream.write(blob)
      await stream.close()
      return
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return
      if (!(error instanceof DOMException && error.name === 'SecurityError')) throw error
    }
  }
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
