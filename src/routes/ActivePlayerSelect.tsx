import { useState } from 'react'
import { useParams, useNavigate, useLocation } from 'react-router-dom'
import { ArrowLeft, ChevronDown, ChevronRight } from 'lucide-react'
import type {
  LineupPriority,
  LineupTemplate,
  GameStructure,
  Position,
} from '@subs/shared'
import { createGame, errorMessage, updateActiveRoster } from '../api/client'
import { findGame, findTeam, playersForTeam, useBootstrap, useInvalidateBootstrap } from '../api/hooks'
import Button from '../components/ui/button'
import Card from '../components/ui/card'
import { PositionChip } from '../components/positions'
import TemplateDiagnosticsPanel from '../components/TemplateDiagnostics'

interface SetupLocationState {
  gameName: string
  structure: GameStructure
  duration: number
  interval: number
  maxConsecutive: number
  template?: LineupTemplate
  priority?: LineupPriority
}

interface EditLocationState {
  editGameId: string
}

type PageState = SetupLocationState | EditLocationState

export default function ActivePlayerSelect() {
  const { teamId } = useParams()
  const navigate = useNavigate()
  const location = useLocation()
  const state = location.state as PageState | null
  const { data, isLoading, error: loadError } = useBootstrap()
  const invalidate = useInvalidateBootstrap()

  const team = findTeam(data, teamId)
  const allPlayers = playersForTeam(data, teamId)

  const isEdit = state !== null && 'editGameId' in state
  const gameId = isEdit ? (state as EditLocationState).editGameId : null
  const existingGame = findGame(data, gameId ?? undefined)

  const selectionKey = isEdit ? `edit:${gameId}` : `new:${teamId}`
  const [selection, setSelection] = useState<{ key: string; ids: Set<string> } | null>(null)
  const [showArchived, setShowArchived] = useState(false)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  // The remedy buttons in the diagnostics panel write back into the create-time
  // config, so the one-tap fix actually changes what gets generated rather than
  // silently editing a local field nothing reads.
  const [priorityOverride, setPriorityOverride] = useState<LineupPriority | null>(null)

  const isDraftEdit = isEdit && existingGame?.status === 'DRAFT'
  const defaultIds = isEdit && existingGame ? new Set(existingGame.activePlayerIds) : new Set<string>()
  const ids = selection?.key === selectionKey ? selection.ids : defaultIds
  const sorted = [...allPlayers].sort((a, b) => a.name.localeCompare(b.name))
  const activePlayers = sorted.filter(p => !p.isArchived)
  const archivedPlayers = sorted.filter(p => p.isArchived)

  const selectedPlayers = allPlayers.filter(p => ids.has(p.id))
  const positionMap = new Map(selectedPlayers.map(p => [p.id, p.position as Position | undefined]))

  if (!state) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-8">
        <p className="text-slate-500">No configuration found.</p>
        <Button variant="ghost" onClick={() => navigate(`/teams/${teamId}/game-setup`)} className="mt-2">Back to Setup</Button>
      </div>
    )
  }

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <p className="text-slate-500">Loading...</p>
      </div>
    )
  }

  if (loadError && !data) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-8">
        <p className="text-slate-500">{errorMessage(loadError)}</p>
        <Button variant="ghost" onClick={() => window.location.reload()} className="mt-2">Retry</Button>
      </div>
    )
  }

  if (!team) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-8">
        <p className="text-slate-500">Team not found.</p>
        <Button variant="ghost" onClick={() => navigate('/')} className="mt-2">Back to Teams</Button>
      </div>
    )
  }

  if (isEdit && !existingGame) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-8">
        <p className="text-slate-500">Game not found.</p>
        <Button variant="ghost" onClick={() => navigate(`/teams/${teamId}`)} className="mt-2">Back to Roster</Button>
      </div>
    )
  }

  function togglePlayer(id: string) {
    setSelection(prev => {
      const next = new Set(prev?.key === selectionKey ? prev.ids : ids)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return { key: selectionKey, ids: next }
    })
  }

  function selectAll() {
    setSelection({ key: selectionKey, ids: new Set(activePlayers.map(p => p.id)) })
  }

  function deselectAll() {
    setSelection({ key: selectionKey, ids: new Set() })
  }

  async function handleCreate() {
    if (!teamId || ids.size < 5) return
    const config = state as SetupLocationState
    setSaving(true)
    setError('')
    try {
      const result = await createGame(teamId, {
        name: config.gameName,
        activePlayerIds: Array.from(ids),
        structure: config.structure,
        durationMinutes: config.duration,
        substitutionIntervalMinutes: config.interval,
        maxConsecutiveShifts: config.maxConsecutive,
        lineupTemplate: config.template,
        lineupPriority: priorityOverride ?? config.priority,
      })
      await invalidate()
      navigate(`/teams/${teamId}/lineup/${result.game.id}`)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setSaving(false)
    }
  }

  // Editing a draft returns to the lineup (the game has not started); editing a
  // live game returns to gameday mode, where the recalculated shifts take effect.
  const editReturnPath = existingGame?.status === 'DRAFT'
    ? `/teams/${teamId}/lineup/${gameId}`
    : `/teams/${teamId}/gameday/${gameId}`

  async function handleSaveEdit() {
    if (!gameId || ids.size < 5) return
    setSaving(true)
    setError('')
    try {
      await updateActiveRoster(gameId, { activePlayerIds: Array.from(ids) })
      await invalidate()
      navigate(editReturnPath)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setSaving(false)
    }
  }

  function handleBack() {
    if (isEdit) {
      navigate(editReturnPath)
    } else {
      navigate(`/teams/${teamId}/game-setup`)
    }
  }

  const config = state as SetupLocationState
  const title = isDraftEdit ? 'Edit Draft Roster' : isEdit ? 'Edit Gameday Roster' : 'Active Players'
  const subtitle = isEdit ? `${team.name}` : `${team.name} · ${config.gameName ?? ''}`

  // In edit mode the template is already snapshotted on the game and read-only here:
  // mid-game, rule (c) is deliberately not in force, so a selection change that makes
  // the template unsatisfiable is a coach-owned break to be flagged, not silently
  // discarded. Only the create screen offers remedies.
  const template = isEdit ? existingGame?.lineupTemplate : config.template
  const priority = isEdit
    ? (existingGame?.lineupPriority ?? 'BALANCED')
    : (priorityOverride ?? config.priority ?? 'BALANCED')

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <header className="mb-8">
        <Button variant="ghost" size="sm" onClick={handleBack} className="mb-2 -ml-2">
          <ArrowLeft className="mr-1 h-4 w-4" />
          {isDraftEdit ? 'Gameplan' : isEdit ? 'Gameday' : 'Game Setup'}
        </Button>
        <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
        <p className="mt-1 text-sm text-slate-500">{subtitle}</p>
      </header>

      {template && (
        <Card className="mb-6">
          <TemplateDiagnosticsPanel
            activePlayerIds={Array.from(ids)}
            positions={positionMap}
            template={template}
            priority={priority}
            onPriorityChange={isEdit ? undefined : setPriorityOverride}
          />
        </Card>
      )}

      <div className="mb-4 flex items-center justify-between">
        <p className="text-sm text-slate-600">
          <span className="font-semibold">{ids.size}</span> of {activePlayers.length} selected
          {ids.size < 5 && <span className="ml-1 text-amber-600">(minimum 5)</span>}
        </p>
        <div className="flex gap-2">
          <Button variant="ghost" size="sm" onClick={selectAll}>Select All</Button>
          <Button variant="ghost" size="sm" onClick={deselectAll}>Deselect All</Button>
        </div>
      </div>

      {activePlayers.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 py-16">
          <p className="text-sm text-slate-500">No players on the roster.</p>
          <Button variant="ghost" onClick={() => navigate(`/teams/${teamId}`)} className="mt-2">Add players</Button>
        </div>
      ) : (
        <div className="space-y-2">
          {activePlayers.map(player => (
            <Card
              key={player.id}
              className={`flex cursor-pointer items-center justify-between py-3 transition-colors ${
                ids.has(player.id) ? 'border-orange-300 bg-orange-50' : ''
              }`}
              onClick={() => togglePlayer(player.id)}
            >
              <div className="flex items-center gap-3">
                {player.number !== undefined && (
                  <span className={`flex h-8 w-8 items-center justify-center rounded-full text-sm font-bold ${
                    ids.has(player.id) ? 'bg-orange-500 text-white' : 'bg-slate-100 text-slate-600'
                  }`}>
                    {player.number}
                  </span>
                )}
                <span className={`text-sm font-medium ${
                  ids.has(player.id) ? 'text-slate-900' : 'text-slate-600'
                }`}>
                  {player.name}
                </span>
                <PositionChip position={player.position} />
              </div>
              <div className={`h-5 w-5 rounded border-2 ${
                ids.has(player.id)
                  ? 'flex items-center justify-center border-orange-500 bg-orange-500'
                  : 'border-slate-300'
              }`}>
                {ids.has(player.id) && (
                  <svg className="h-3.5 w-3.5 text-white" fill="none" viewBox="0 0 24 24" strokeWidth={3} stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                  </svg>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {archivedPlayers.length > 0 && (
        <section className="mt-6">
          <button
            onClick={() => setShowArchived(!showArchived)}
            className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-slate-500 hover:bg-slate-50"
          >
            {showArchived ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
            Archived ({archivedPlayers.length})
          </button>
          {showArchived && (
            <div className="mt-2 space-y-2">
              {archivedPlayers.map(player => (
                <Card key={player.id} className="flex items-center justify-between py-3 opacity-60">
                  <div className="flex items-center gap-3">
                    {player.number !== undefined && (
                      <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-sm font-bold text-slate-400">
                        {player.number}
                      </span>
                    )}
                    <span className="text-sm text-slate-500 line-through">{player.name}</span>
                    <PositionChip position={player.position} className="opacity-70" />
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => togglePlayer(player.id)}
                  >
                    Activate
                  </Button>
                </Card>
              ))}
            </div>
          )}
        </section>
      )}

      {error && <p className="mt-4 text-sm text-red-500">{error}</p>}

      <div className="mt-8">
        <Button
          size="lg"
          className="w-full"
          disabled={ids.size < 5 || saving}
          onClick={isEdit ? handleSaveEdit : handleCreate}
        >
          {ids.size < 5
            ? `Select ${5 - ids.size} more player${5 - ids.size !== 1 ? 's' : ''}`
            : isEdit
              ? `Save Roster (${ids.size} players) — Recalculate Lineups`
              : `Create Game & Generate Plan (${ids.size} players)`}
        </Button>
      </div>
    </div>
  )
}
