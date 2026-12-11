import { expect, test } from 'claude-code/testing'

const PANE = {
  plugin: 'code-arcade',
  component: 'Pane',
  requestId: 'code-arcade',
  props: {
    title: 'Code Arcade',
    isFocused: true,
    bodyColumns: 80,
    placement: 'dock',
    scroll: { offset: 0, bodyRows: 40 },
    view: {},
  },
} as const

const generatedQuestion = {
  question: 'What does parse_config in src/config.py return when the file is missing?',
  choices: ['The defaults', 'None', 'It raises', 'An empty dict'],
  answerIndex: 0,
  explanation: 'It falls back to DEFAULTS.',
  evidence: 'return DEFAULTS',
}

for (const surface of ['terminal', 'desktop'] as const) {
  test(`a right answer to a codebase question scores XP, on ${surface}`, async ($, on) => {
    on('command.register', () => ({ value: { command: 'arcade' } }))
    on('ui.open', () => ({ value: { isPlaced: true } }))
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('store.get', () => ({ value: undefined }))
    on('store.set', () => ({ value: undefined }))
    on('process.run', () => ({ value: { exitCode: 0, stdout: 'src/config.py\nREADME.md\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
    on('fs.read', () => ({ value: 'def parse_config(path):\n    return DEFAULTS\n' }))
    on('model.complete', () => ({
      value: { isAnswered: true, text: JSON.stringify(generatedQuestion), usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, model: 'haiku' },
    }))

    await $.session.start({ cwd: '/', surface, isInteractive: true })
    await $.command.run({ command: 'arcade', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 80 } })

    const ui = await $.ui.mount({ ...PANE, surface })
    expect((await ui.find({ type: 'Text', text: /parse_config/ }))?.text).toContain('missing')

    const right = await ui.find({ type: 'Button', text: /The defaults/ })
    expect(right).toBeDefined()
    await ui.press({ key: right?.key ?? '' })

    expect((await ui.find({ type: 'Text', text: /CORRECT/ }))?.text).toBe('CORRECT! +15 XP')
    expect((await ui.find({ type: 'Text', text: /1UP/ }))?.text).toContain('00015 XP')
    await ui.unmount()
  })
}

test('a model that refuses the schema is asked again without it', async ($, on) => {
  const schemasSent: boolean[] = []
  on('command.register', () => ({ value: { command: 'arcade' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('store.get', () => ({ value: undefined }))
  on('process.run', () => ({
    value: { exitCode: 0, stdout: 'src/config.py\n', stderr: '', isStdoutTruncated: false, isStderrTruncated: false },
  }))
  on('fs.read', () => ({ value: 'def parse_config(path):\n    return DEFAULTS\n' }))
  on('model.complete', (_, e) => {
    const hasSchema = e.schema !== undefined
    schemasSent.push(hasSchema)
    const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }
    return hasSchema
      ? { value: { isAnswered: false, reason: 'api-error', status: 400, error: 'invalid_request', usage } }
      : { value: { isAnswered: true, text: JSON.stringify(generatedQuestion), usage, model: 'haiku' } }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({
    command: 'arcade',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 80 },
  })

  const ui = await $.ui.mount({ ...PANE, surface: 'desktop' })
  expect(schemasSent).toEqual([true, false])
  expect((await ui.find({ type: 'Text', text: /parse_config/ }))?.text).toContain('missing')
  await ui.unmount()
})
