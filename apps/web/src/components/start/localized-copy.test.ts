import { describe, expect, it } from 'vitest'

import { simpleComposerCopy } from '../composer/simple-composer-copy'
import { quickTaskDefinitions } from './quick-start-model'
import {
  localizedTask,
  matchesLocalizedTask,
  quickStartCopy,
} from './quick-start-copy'

describe('critical simple-flow translations', () => {
  it('keeps Dutch and English dictionaries complete and aligned', () => {
    expect(Object.keys(quickStartCopy.nl).sort()).toEqual(
      Object.keys(quickStartCopy.en).sort(),
    )
    expect(Object.keys(simpleComposerCopy.nl).sort()).toEqual(
      Object.keys(simpleComposerCopy.en).sort(),
    )
  })

  it('provides Dutch copy for every primary task', () => {
    for (const task of quickTaskDefinitions) {
      const translated = localizedTask('nl', task)
      expect(translated.title).not.toBe(task.title)
      expect(translated.description).not.toBe(task.description)
    }
  })

  it('matches translated task titles and descriptions', () => {
    const task = quickTaskDefinitions[0]!
    expect(matchesLocalizedTask('nl', task, 'fout')).toBe(true)
    expect(matchesLocalizedTask('nl', task, 'beveiliging')).toBe(false)
    expect(matchesLocalizedTask('en', task, 'bug')).toBe(true)
  })
})
