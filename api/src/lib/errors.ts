import { ZodError } from 'zod'

export interface ErrorBody {
  error: {
    code: string
    message: string
    fields?: Record<string, string>
  }
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message)
    this.name = 'ApiError'
  }

  toBody(): ErrorBody {
    return {
      error: {
        code: this.code,
        message: this.message,
        ...(this.fields ? { fields: this.fields } : {}),
      },
    }
  }

  static notFound(entity: string): ApiError {
    return new ApiError(404, 'not_found', `${entity} not found`)
  }

  static conflict(message: string): ApiError {
    return new ApiError(409, 'conflict', message)
  }

  static validation(message: string, fields?: Record<string, string>): ApiError {
    return new ApiError(400, 'validation_failed', message, fields)
  }

  static fromZod(error: ZodError): ApiError {
    const fields: Record<string, string> = {}
    for (const issue of error.issues) {
      const key = issue.path.join('.') || '_'
      if (!fields[key]) fields[key] = issue.message
    }
    return new ApiError(400, 'validation_failed', 'Request validation failed', fields)
  }
}
