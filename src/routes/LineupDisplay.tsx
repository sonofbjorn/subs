import { useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { ArrowLeft, Shuffle, Play, Pencil } from 'lucide-react'
import { errorMessage, reshuffleGame, startGame } from '../api/client'
import {
  findGame,
  findTeam,
  playersForTeam,
  segmentsForGame,
  shiftsForGame,
  useBootstrap,
  useInvalidateBootstrap,
} from '../api/hooks'
import PlaytimeSummary from '../components/PlaytimeSummary'
import Button from '../components/ui/button'
import Card from '../components/ui/card'

export default function LineupDisplay() {
  const { teamId, gameId } = useParams()
  const navigate = useNavigate()
  const { data, isLoading, error: loadError } = useBootstrap()
  const invalidate = useInvalidateBootstrap()

  const game = findGame(data, gameId)
  const team = findTeam(data, teamId)
  const segments = segmentsForGame(data, gameId)
  const shifts = shiftsForGame(data, gameId)
  const allPlayers = playersForTeam(data, teamId)

  const [selectedSegment, setSelectedSegment] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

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

  if (!game || !team) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-8">
        <p className="text-slate-500">Game not found.</p>
        <Button variant="ghost" onClick={() => navigate('/')} className="mt-2">Back to Teams</Button>
      </div>
    )
  }

  const playerMap = new Map(allPlayers.map(p => [p.id, p.name]))
  const byName = (a: string, b: string) => (playerMap.get(a) ?? '').localeCompare(playerMap.get(b) ?? '')
  const activePlayerNames = game.activePlayerIds.map(id => playerMap.get(id) ?? 'Unknown').sort()

  const currentSegment = segments[selectedSegment]
  const segmentShifts = currentSegment
    ? shifts.filter(s => s.segmentId === currentSegment.id).sort((a, b) => a.startMinute - b.startMinute)
    : []

  const playtime = new Map<string, number>()
  const shiftsPerPlayer = new Map<string, number>()
  for (const shift of shifts) {
    const lineup: string[] = JSON.parse(shift.lineupJson)
    const duration = shift.endMinute - shift.startMinute
    for (const pid of lineup) {
      playtime.set(pid, (playtime.get(pid) ?? 0) + duration)
      shiftsPerPlayer.set(pid, (shiftsPerPlayer.get(pid) ?? 0) + 1)
    }
  }

  const shiftsPerPlayerByName = new Map<string, number>()
  for (const pid of game.activePlayerIds) {
    const name = playerMap.get(pid) ?? 'Unknown'
    shiftsPerPlayerByName.set(name, shiftsPerPlayer.get(pid) ?? 0)
  }

  const playtimeByName = new Map<string, number>()
  for (const [pid, minutes] of playtime) {
    const name = playerMap.get(pid) ?? 'Unknown'
    playtimeByName.set(name, minutes)
  }

  const totalMinutes = segments.length * game.durationMinutes

  async function handleStartGame() {
    if (!gameId || !teamId) return
    setBusy(true)
    setError('')
    try {
      await startGame(gameId)
      await invalidate()
      navigate(`/teams/${teamId}/gameday/${gameId}`)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  async function handleReshuffle() {
    if (!gameId) return
    setBusy(true)
    setError('')
    try {
      await reshuffleGame(gameId)
      await invalidate()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <header className="mb-6">
        <Button variant="ghost" size="sm" onClick={() => navigate(`/teams/${teamId}`)} className="mb-2 -ml-2">
          <ArrowLeft className="mr-1 h-4 w-4" />
          {team.name}
        </Button>
        <h1 className="text-2xl font-bold text-slate-900">{game.name}</h1>
        <p className="mt-1 text-sm text-slate-500">
          {game.structure === 'HALVES' ? '2 Halves' : '4 Quarters'} · {totalMinutes} min total ·
          {game.activePlayerIds.length} players
          <span className={`ml-2 inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
            game.status === 'DRAFT' ? 'bg-amber-100 text-amber-700' :
            game.status === 'ACTIVE' ? 'bg-green-100 text-green-700' :
            'bg-slate-100 text-slate-700'
          }`}>
            {game.status}
          </span>
        </p>
      </header>

      <div className="mb-6 flex gap-2 overflow-x-auto">
        {segments.map((seg, i) => (
          <button
            key={seg.id}
            onClick={() => setSelectedSegment(i)}
            className={`rounded-md px-4 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
              selectedSegment === i
                ? 'bg-orange-500 text-white'
                : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
            } ${seg.status === 'COMPLETED' ? 'opacity-60' : seg.status === 'IN_PROGRESS' ? 'ring-2 ring-orange-300' : ''}`}
          >
            {seg.label}
            {seg.status === 'IN_PROGRESS' && <span className="ml-1.5">●</span>}
          </button>
        ))}
      </div>

      {segmentShifts.length === 0 ? (
        <Card className="py-12 text-center">
          <p className="text-sm text-slate-500">No shifts generated for this segment.</p>
        </Card>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50">
                <th className="px-4 py-2 text-left font-medium text-slate-600">Shift</th>
                <th className="px-4 py-2 text-left font-medium text-slate-600">Time</th>
                <th className="px-4 py-2 text-left font-medium text-slate-600">Players on Court</th>
              </tr>
            </thead>
            <tbody>
              {segmentShifts.map((shift, i) => {
                const lineup: string[] = JSON.parse(shift.lineupJson)
                return (
                  <tr key={shift.id} className="border-b border-slate-100 last:border-0">
                    <td className="px-4 py-3 font-medium text-slate-700">{i + 1}</td>
                    <td className="px-4 py-3 text-slate-500">
                      {shift.startMinute}–{shift.endMinute} min
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1.5">
                        {[...lineup].sort(byName).map(pid => (
                          <span
                            key={pid}
                            className="inline-flex items-center rounded-full bg-orange-100 px-2.5 py-0.5 text-xs font-medium text-orange-700"
                          >
                            {playerMap.get(pid) ?? 'Unknown'}
                          </span>
                        ))}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      {game.status === 'COMPLETED' ? (
        <div className="mt-6">
          <PlaytimeSummary
            playerNames={activePlayerNames}
            playtime={playtimeByName}
            totalMinutes={totalMinutes}
            shiftsPerPlayer={shiftsPerPlayerByName}
          />
        </div>
      ) : (
        <Card className="mt-6">
          <h3 className="mb-3 text-sm font-semibold text-slate-700">Playing Time</h3>
          <div className="space-y-2">
            {activePlayerNames.map(name => {
              const minutes = playtimeByName.get(name) ?? 0
              const pct = totalMinutes > 0 ? Math.round((minutes / totalMinutes) * 100) : 0
              return (
                <div key={name} className="flex items-center gap-3">
                  <span className="w-32 text-sm text-slate-700 truncate">{name}</span>
                  <div className="flex-1">
                    <div className="h-2 rounded-full bg-slate-100">
                      <div
                        className="h-2 rounded-full bg-orange-500 transition-all"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                  <span className="w-16 text-right text-xs text-slate-500">{minutes} min</span>
                </div>
              )
            })}
          </div>
        </Card>
      )}

      {error && <p className="mt-4 text-sm text-red-500">{error}</p>}

      <div className="mt-8 flex flex-col gap-3">
        {game.status === 'DRAFT' && (
          <>
            <Button variant="secondary" onClick={handleReshuffle} className="w-full" disabled={busy}>
              <Shuffle className="mr-1.5 h-4 w-4" />
              Re-shuffle
            </Button>
            <Button variant="secondary" onClick={() => navigate(`/teams/${teamId}/game-setup/select`, {
              state: { editGameId: game.id },
            })} className="w-full">
              <Pencil className="mr-1.5 h-4 w-4" />
              Edit Gameday Roster
            </Button>
            <Button onClick={handleStartGame} size="lg" className="w-full" disabled={busy}>
              <Play className="mr-1.5 h-4 w-4" />
              Start Game
            </Button>
          </>
        )}
        {game.status === 'ACTIVE' && (
          <Button onClick={() => navigate(`/teams/${teamId}/gameday/${gameId}`)} size="lg" className="w-full">
            <Play className="mr-1.5 h-4 w-4" />
            Resume Game
          </Button>
        )}
      </div>
    </div>
  )
}
