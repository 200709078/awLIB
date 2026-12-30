/** A problem the user can act on; its message is shown as it is. */
export class UserError extends Error {
  readonly code: string
  readonly data: unknown
  constructor(message: string, code = 'user', data: unknown = null) {
    super(message)
    this.code = code
    this.data = data
  }
}
