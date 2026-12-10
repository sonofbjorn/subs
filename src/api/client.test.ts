import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, createTeam, errorMessage, getBootstrap } from './client'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

beforeEach(() => {
  vi.stubGlobal('navigator', { onLine: true })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('API client', () => {
  it('parses a successful bootstrap response', async () => {
    const payload = {
      teams: [{ id: 'team-1', name: 'Wildcats', createdAt: '2026-01-01T00:00:00.000Z' }],
      players: [],
      games: [],
      segments: [],
      shifts: [],
      shiftSplits: [],
    }
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(payload))
    vi.stubGlobal('fetch', fetchMock)

    const data = await getBootstrap()

    expect(data.teams).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/bootstrap'),
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
  })

  it('serialises command bodies and parses the created entity', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ id: 'team-2', name: 'Falcons', createdAt: '2026-01-01T00:00:00.000Z' }, 201),
    )
    vi.stubGlobal('fetch', fetchMock)

    const team = await createTeam({ name: 'Falcons' })

    expect(team.name).toBe('Falcons')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toContain('/api/teams')
    expect(init.method).toBe('POST')
    expect(init.body).toBe(JSON.stringify({ name: 'Falcons' }))
    expect(init.headers).toMatchObject({ 'content-type': 'application/json' })
  })

  it('surfaces 4xx field errors as ApiError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          {
            error: {
              code: 'validation_error',
              message: 'Some fields are invalid',
              fields: { name: 'Team name is required' },
            },
          },
          400,
        ),
      ),
    )

    await expect(createTeam({ name: '' })).rejects.toMatchObject({
      status: 400,
      code: 'validation_error',
      fields: { name: 'Team name is required' },
    })
  })

  it('maps a network failure to a network_error ApiError', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('failed to fetch')))

    const error = await getBootstrap().catch(caught => caught)

    expect(error).toBeInstanceOf(ApiError)
    expect(error.status).toBe(0)
    expect(error.code).toBe('network_error')
    expect(errorMessage(error)).toContain('Could not reach')
  })
})
