export interface CommandPaletteItem {
  readonly id: string
  readonly label: string
  readonly description?: string
  readonly keywords?: readonly string[]
  readonly href?: string
  readonly onSelect?: () => void
}

export function filterCommands(
  commands: readonly CommandPaletteItem[],
  query: string,
): CommandPaletteItem[] {
  const terms = query
    .trim()
    .toLocaleLowerCase('en')
    .split(/\s+/u)
    .filter(Boolean)
  if (terms.length === 0) return [...commands]
  return commands.filter((command) => {
    const haystack = [
      command.label,
      command.description ?? '',
      ...(command.keywords ?? []),
    ]
      .join(' ')
      .toLocaleLowerCase('en')
    return terms.every((term) => haystack.includes(term))
  })
}
