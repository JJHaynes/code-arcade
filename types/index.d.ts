export type QuestionKind = 'codebase' | 'algorithm'

export type Question = {
  kind: QuestionKind
  question: string
  choices: string[]
  answerIndex: number
  explanation: string
  code?: string
  language?: string
  path?: string
}

export type Answered = { chosenIndex: number; isCorrect: boolean; xpGained: number }

export type Screen =
  | { name: 'loading'; kind: QuestionKind }
  | { name: 'asking'; question: Question }
  | { name: 'answered'; question: Question; answered: Answered }
  | { name: 'error'; message: string }

export type PlayerStats = {
  xp: number
  answered: number
  correct: number
  streak: number
  bestStreak: number
}

declare module 'claude-code' {
  interface PluginState {
    'code-arcade': {
      screen: Shaped<Screen | null>
      stats: Shaped<PlayerStats>
      isTurnFinished: boolean
    }
  }
}
