import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register, Timer } from 'claude-code'

import type { PlayerStats, Question, QuestionKind, Screen } from '../types'
import { algorithmQuestions } from './algorithm-questions'

const PANE = 'code-arcade'
const STATS_STORE_KEY = 'player-stats'

const screen = atom({ plugin: 'code-arcade', key: 'screen' } as const, null, { shape: 'screen-1' })
const emptyStats: PlayerStats = { xp: 0, answered: 0, correct: 0, streak: 0, bestStreak: 0 }
const stats = atom({ plugin: 'code-arcade', key: 'stats' } as const, emptyStats, { shape: 'stats-1' })
const isTurnFinished = atom({ plugin: 'code-arcade', key: 'isTurnFinished' } as const, false)

const ranks: readonly { minimumXp: number; title: string }[] = [
  { minimumXp: 0, title: 'SCRIPT KIDDIE' },
  { minimumXp: 50, title: 'BIT FLIPPER' },
  { minimumXp: 150, title: 'LOOP WRANGLER' },
  { minimumXp: 300, title: 'STACK SMASHER' },
  { minimumXp: 600, title: 'HEAP HACKER' },
  { minimumXp: 1000, title: 'GRAPH GURU' },
  { minimumXp: 2000, title: 'KERNEL WIZARD' },
]

const sourceFileExtensions = /\.(py|ts|tsx|js|jsx|go|rs|java|kt|cs|rb|rq|sql)$/
const excerptLineCount = 120
const choiceLetters = ['A', 'B', 'C', 'D']

const green = '#39ff14'
const amber = '#ffb000'
const magenta = '#ff4fd8'
const red = '#ff3b3b'
const screenBackground = '#0a0f0a'

function rankForXp(xp: number): { title: string; nextAt: number | undefined } {
  const reached = ranks.filter(rank => xp >= rank.minimumXp)
  const next = ranks.find(rank => rank.minimumXp > xp)
  return { title: reached[reached.length - 1]?.title ?? 'SCRIPT KIDDIE', nextAt: next?.minimumXp }
}

function pickRandom<T>(items: readonly T[]): T {
  const item = items[Math.floor(Math.random() * items.length)]
  if (item === undefined) {
    throw new Error('Nothing to pick from.')
  }
  return item
}

function withChoicesShuffled(question: Question): Question {
  const order = question.choices.map((_, index) => index).sort(() => Math.random() - 0.5)
  return {
    ...question,
    choices: order.map(index => question.choices[index] ?? ''),
    answerIndex: order.indexOf(question.answerIndex),
  }
}

const codebaseQuestionSchema = {
  type: 'object',
  properties: {
    question: { type: 'string' },
    choices: { type: 'array', items: { type: 'string' } },
    answerIndex: { type: 'integer' },
    explanation: { type: 'string' },
    evidence: { type: 'string' },
  },
  required: ['question', 'choices', 'answerIndex', 'explanation', 'evidence'],
  additionalProperties: false,
}

function promptForCodebaseQuestion(path: string, startLine: number, excerpt: string): string {
  return [
    `You write one multiple-choice quiz question that checks a developer still understands their own codebase.`,
    `Below is an excerpt of ${path}, from line ${startLine}.`,
    `Ask about what the code does or why: its purpose, behaviour, an invariant, what a function returns, or what would break if a line changed.`,
    `Never ask about trivia such as line numbers, variable spelling or formatting. The question must be answerable by someone who knows this code, without seeing it.`,
    `Give exactly four choices, one correct, the wrong ones plausible. Mention the file or function by name in the question.`,
    `explanation: one or two sentences on why the answer is right. evidence: at most 8 lines quoted verbatim from the excerpt that show it.`,
    `Reply with JSON only, matching the schema.`,
    '',
    excerpt,
  ].join('\n')
}

async function codebaseQuestion($: Engine, model: string): Promise<Question> {
  const listed = await $.process.run(['git', 'ls-files'])
  if (listed.exitCode !== 0) {
    throw new Error('This folder is not a git repository, so there is no codebase to ask about.')
  }
  const sourceFiles = listed.stdout.split('\n').filter(path => sourceFileExtensions.test(path))
  if (sourceFiles.length === 0) {
    throw new Error('No source files found in this repository.')
  }

  const path = pickRandom(sourceFiles)
  const lines = (await $.fs.read(path, { length: 512 * 1024 })).split('\n')
  const startIndex = Math.floor(Math.random() * Math.max(1, lines.length - excerptLineCount))
  const excerpt = lines.slice(startIndex, startIndex + excerptLineCount).join('\n')

  const request = {
    model,
    prompt: promptForCodebaseQuestion(path, startIndex + 1, excerpt),
    maxTokens: 1200,
    timeoutMs: 60_000,
  }
  let reply = await $.model.complete({ ...request, schema: codebaseQuestionSchema })
  // A model or account without structured outputs answers 400; the prompt alone still asks for JSON.
  if (!reply.isAnswered && reply.reason === 'api-error' && reply.status === 400) {
    reply = await $.model.complete(request)
  }
  if (!reply.isAnswered) {
    const detail = reply.reason === 'api-error' ? ` ${reply.status ?? 'no status'}: ${String(reply.error)}` : ''
    throw new Error(`The question writer (${model}) gave no answer: ${reply.reason}${detail}. Press NEXT for a puzzle.`)
  }

  const parsed = JSON.parse(reply.text.replace(/^```(json)?\s*|\s*```$/g, '')) as {
    question: string
    choices: string[]
    answerIndex: number
    explanation: string
    evidence: string
  }
  const hasFourChoices = Array.isArray(parsed.choices) && parsed.choices.length === 4
  if (!hasFourChoices || parsed.answerIndex < 0 || parsed.answerIndex > 3) {
    throw new Error('The question writer sent a malformed question. Press NEXT for a puzzle.')
  }
  return withChoicesShuffled({
    kind: 'codebase',
    question: parsed.question,
    choices: parsed.choices,
    answerIndex: parsed.answerIndex,
    explanation: parsed.explanation,
    code: parsed.evidence,
    path,
  })
}

function algorithmQuestion(): Question {
  return withChoicesShuffled({ kind: 'algorithm', ...pickRandom(algorithmQuestions) })
}

const arcadeSettings = { delaySeconds: 45, isOnlyInAutoMode: true, questionModel: 'haiku' }
let popUpTimer: Timer | undefined
let nextKind: QuestionKind = 'codebase'
let isLoadingQuestion = false

async function showNextQuestion($: Engine): Promise<void> {
  if (isLoadingQuestion) return
  isLoadingQuestion = true
  const kind = nextKind
  nextKind = kind === 'codebase' ? 'algorithm' : 'codebase'
  await update($, screen, (): Screen => ({ name: 'loading', kind }))
  try {
    const question = kind === 'codebase' ? await codebaseQuestion($, arcadeSettings.questionModel) : algorithmQuestion()
    await update($, screen, (): Screen => ({ name: 'asking', question }))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    await update($, screen, (): Screen => ({ name: 'error', message }))
  } finally {
    isLoadingQuestion = false
  }
}

async function openArcade($: Engine): Promise<void> {
  await $.ui.open({ id: PANE, title: 'Code Arcade', closeOnEscape: true })
  const current = await read($, screen)
  if (current === null || current.name === 'answered' || current.name === 'error') {
    await showNextQuestion($)
  }
}

async function answer($: Engine, question: Question, chosenIndex: number): Promise<void> {
  const isCorrect = chosenIndex === question.answerIndex
  const before = await read($, stats)
  const streak = isCorrect ? before.streak + 1 : 0
  const xpGained = isCorrect ? 10 + (question.kind === 'codebase' ? 5 : 0) + Math.min(streak - 1, 5) * 2 : 0
  const after: PlayerStats = {
    xp: before.xp + xpGained,
    answered: before.answered + 1,
    correct: before.correct + (isCorrect ? 1 : 0),
    streak,
    bestStreak: Math.max(before.bestStreak, streak),
  }
  await update($, stats, () => after)
  await $.store.set(STATS_STORE_KEY, after)
  await update($, screen, (): Screen => ({ name: 'answered', question, answered: { chosenIndex, isCorrect, xpGained } }))
  if (rankForXp(after.xp).title !== rankForXp(before.xp).title) {
    $.ui.toast(`RANK UP! You are now ${rankForXp(after.xp).title}`)
  }
}

export const register: Register = (on, options) => {
  arcadeSettings.delaySeconds = Number(options.delaySeconds ?? 45)
  arcadeSettings.isOnlyInAutoMode = options.onlyInAutoMode !== false
  arcadeSettings.questionModel = String(options.questionModel ?? 'haiku')

  on('session.start', async ($, e, next) => {
    const stored = (await $.store.get(STATS_STORE_KEY)) as PlayerStats | undefined
    if (stored !== undefined) {
      await update($, stats, () => ({ ...emptyStats, ...stored }))
    }
    await $.command.register({ name: 'arcade', description: 'Open the Code Arcade quiz pane now' })
    return next(e)
  })

  on('command.run', { command: 'arcade' }, async $ => {
    await openArcade($)
    return { text: 'Code Arcade opened. INSERT COIN.' }
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) {
      popUpTimer?.cancel()
      await update($, isTurnFinished, () => false)
      const { value: mode } = await $.state.get({ plugin: 'engine', key: 'mode' })
      if (!arcadeSettings.isOnlyInAutoMode || mode === 'auto') {
        popUpTimer = $.clock.after(arcadeSettings.delaySeconds * 1000, () => void openArcade($))
      }
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      popUpTimer?.cancel()
      popUpTimer = undefined
      await update($, isTurnFinished, () => true)
      const panes = await $.ui.panes()
      if (panes.some(pane => pane.id === PANE)) {
        $.ui.toast('Claude has finished. GAME PAUSED.')
      }
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Code } = $.ui.resolve(e)
    const current = await read($, screen)
    const player = await read($, stats)
    const turnFinished = await read($, isTurnFinished)
    const rank = rankForXp(player.xp)
    const accuracy = player.answered === 0 ? 0 : Math.round((player.correct / player.answered) * 100)

    const header = (
      <Box flexDirection="column" marginBottom={1}>
        <Text mono bold color={magenta}>
          ░▒▓ C O D E · A R C A D E ▓▒░
        </Text>
        <Text mono color={amber}>
          1UP {String(player.xp).padStart(5, '0')} XP  RANK {rank.title}
          {rank.nextAt !== undefined ? `  NEXT @${rank.nextAt}` : '  MAX'}
        </Text>
        <Text mono color={green}>
          STREAK x{player.streak}  BEST x{player.bestStreak}  HIT {accuracy}% ({player.correct}/{player.answered})
        </Text>
        {turnFinished && (
          <Text mono bold color={red}>
            ** CLAUDE HAS FINISHED: CONTINUE? **
          </Text>
        )}
      </Box>
    )

    const questionTag = (question: Question) => (
      <Text mono dimColor color={green}>
        {question.kind === 'codebase' ? `STAGE: YOUR CODEBASE  ${question.path ?? ''}` : 'STAGE: ALGORITHM DUNGEON'}
      </Text>
    )

    const controls = (
      <Box flexDirection="row" gap={1} marginTop={1}>
        <Button key="next" label="NEXT ▶" hotkey="n" variant="primary" onPress={() => showNextQuestion($)} />
        <Button key="quit" label="QUIT" hotkey="q" role="dismiss" onPress={() => $.ui.close({ id: PANE })} />
      </Box>
    )

    let body
    if (current === null || current.name === 'loading') {
      body = (
        <Text mono color={green}>
          {current?.kind === 'algorithm' ? 'LOADING ALGORITHM DUNGEON...' : 'SCANNING YOUR CODEBASE... PLEASE WAIT'}
        </Text>
      )
    } else if (current.name === 'error') {
      body = (
        <Box flexDirection="column">
          <Text mono color={red}>
            GLITCH: {current.message}
          </Text>
          {controls}
        </Box>
      )
    } else {
      const { question } = current
      const answered = current.name === 'answered' ? current.answered : undefined
      body = (
        <Box flexDirection="column" gap={1}>
          {questionTag(question)}
          <Text mono bold color={green}>
            {question.question}
          </Text>
          {question.kind === 'algorithm' && question.code !== undefined && (
            <Code source={question.code} language={question.language} />
          )}
          <Box flexDirection="column" gap={1}>
            {question.choices.map((choice, index) => {
              const letter = choiceLetters[index] ?? '?'
              if (answered === undefined) {
                return (
                  <Button
                    key={`choice-${index}`}
                    label={`${letter}) ${choice}`}
                    hotkey={letter.toLowerCase()}
                    variant="secondary"
                    onPress={() => answer($, question, index)}
                  />
                )
              }
              const isAnswer = index === question.answerIndex
              const isChosen = index === answered.chosenIndex
              return (
                <Text mono color={isAnswer ? green : isChosen ? red : undefined} dimColor={!isAnswer && !isChosen}>
                  {isAnswer ? '►' : isChosen ? '✗' : ' '} {letter}) {choice}
                </Text>
              )
            })}
          </Box>
          {answered !== undefined && (
            <Box flexDirection="column" gap={1}>
              <Text mono bold color={answered.isCorrect ? green : red}>
                {answered.isCorrect ? `CORRECT! +${answered.xpGained} XP` : 'WRONG! STREAK LOST'}
              </Text>
              <Text color={amber}>{question.explanation}</Text>
              {question.kind === 'codebase' && question.code !== undefined && question.code !== '' && (
                <Code source={question.code} path={question.path} />
              )}
              {controls}
            </Box>
          )}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" padding={1} borderStyle="double" borderColor={magenta} backgroundColor={screenBackground}>
        {header}
        {body}
      </Box>
    )
  })
}
