import type { HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions'
import type { ZodType, ZodTypeDef } from 'zod'
import { ApiError } from './errors'

export function json(status: number, body: unknown): HttpResponseInit {
  return {
    status,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }
}

export function ok(body: unknown): HttpResponseInit {
  return json(200, body)
}

export function created(body: unknown): HttpResponseInit {
  return json(201, body)
}

export function noContent(): HttpResponseInit {
  return { status: 204 }
}

export async function readJson<T>(
  request: HttpRequest,
  schema: ZodType<T, ZodTypeDef, unknown>,
): Promise<T> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    throw new ApiError(400, 'invalid_json', 'Request body must be valid JSON')
  }

  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    throw ApiError.fromZod(parsed.error)
  }

  return parsed.data
}

export function routeParam(request: HttpRequest, name = 'id'): string {
  const value = request.params[name]
  if (!value) {
    throw new ApiError(400, 'invalid_parameter', `Missing route parameter: ${name}`)
  }
  return value
}

type Handler = (request: HttpRequest, context: InvocationContext) => Promise<HttpResponseInit>

export function withErrors(handler: Handler): Handler {
  return async (request, context) => {
    try {
      return await handler(request, context)
    } catch (error) {
      if (error instanceof ApiError) {
        return json(error.status, error.toBody())
      }

      context.error('Unhandled API error', error)
      return json(500, {
        error: {
          code: 'internal_error',
          message: 'Unexpected server error',
        },
      })
    }
  }
}
