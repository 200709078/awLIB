import type { Answer, Api } from '../electron/api'

type Remote<T> = { [Group in keyof T]: { [Name in keyof T[Group]]: T[Group][Name] extends (...values: infer Values) => infer Result ? (...values: Values) => Promise<Awaited<Result>> : never } }

export class ApiError extends Error {
  readonly code: string
  readonly data: unknown
  constructor(message: string, code: string, data: unknown) {
    super(message)
    this.code = code
    this.data = data
  }
}

/** Called when the session ended or was locked meanwhile; main.ts shows the right screen. */
export const sessionLost: { handler: () => void } = { handler: () => {} }

/** `api.books.list({})` runs `books.list` in the main process. */
export const api = new Proxy({}, {
  get: (_target, group: string) => new Proxy({}, {
    get: (_inner, name: string) => async (...values: unknown[]) => {
      const answer = await window.awLIB.call(`${group}.${name}`, values) as Answer
      if (answer.ok) return answer.value
      if (answer.code === 'session') sessionLost.handler()
      throw new ApiError(answer.message, answer.code, answer.data)
    },
  }),
}) as Remote<Api>

export type SessionState = Awaited<ReturnType<typeof api.session.state>>
export type Copy = Awaited<ReturnType<typeof api.desk.copy>>
export type Member = Awaited<ReturnType<typeof api.members.list>>[number]
export type Standing = Awaited<ReturnType<typeof api.desk.standing>>
export type BookDetail = Awaited<ReturnType<typeof api.books.get>>
export type IntakeRow = Awaited<ReturnType<typeof api.intake.list>>[number]
export type Shelf = Awaited<ReturnType<typeof api.books.shelves>>[number]
export type Settings = NonNullable<SessionState['settings']>
