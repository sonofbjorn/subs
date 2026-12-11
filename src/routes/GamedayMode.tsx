import { useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { ArrowLeft, CheckCircle, RotateCcw, Users, Activity, ChevronRight, Cross, Ambulance, AlertTriangle } from 'lucide-react'
import type { Position, Shift } from '@subs/shared'
import { gamePlaytime, resolveToTemplate, slotMismatches } from '@subs/shared'
import { advanceGame, errorMessage, injurySubstitution, uncompleteGame } from '../api/client'
import {
  findGame,
  findTeam,
  playersForTeam,
  segmentsForGame,
  shiftsForGame,
  splitsForGame,
  useBootstrap,
  useInvalidateBootstrap,
} from '../api/hooks'
import Button from '../components/ui/button'
import Card from '../components/ui/card'
import Dialog from '../components/ui/dialog'
import { PositionChip } from '../components/positions'

export default function GamedayMode() {
  const { teamId, gameId } = useParams()
  const navigate = useNavigate()
  const { data, isLoading, error: loadError } = useBootstrap()
  const invalidate = useInvalidateBootstrap()

  const game = findGame(data, gameId)
  const team = findTeam(data, teamId)
  const segments = segmentsForGame(data, gameId)
  const shifts = shiftsForGame(data, gameId)
  const allPlayers = playersForTeam(data, teamId)
  const shiftSplits = splitsForGame(data, gameId)

  const [showSubModal, setShowSubModal] = useState(false)
  const [subTarget, setSubTarget] = useState<string | null>(null)
  const [selectedReplacement, setSelectedReplacement] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [shiftTransition, setShiftTransition] = useState<{
    leaving: string[]
    entering: string[]
  } | null>(null)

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
  const playerNumberMap = new Map(allPlayers.map(p => [p.id, p.number]))

  const currentSegment = segments.find(s => s.status === 'IN_PROGRESS')
  const allDone = segments.length > 0 && segments.every(s => s.status === 'COMPLETED')

  const currentShift = shifts.find(s => s.status === 'CURRENT')
  const segmentShifts = currentSegment
    ? shifts
        .filter(s => s.segmentId === currentSegment.id)
        .sort((a, b) => a.startMinute - b.startMinute)
    : []
  const completedShiftCount = segmentShifts.filter(s => s.status === 'COMPLETED').length
  const hasCompletedShifts = shifts.some(s => s.status === 'COMPLETED')

  const currentShiftSplits = currentShift
    ? shiftSplits.filter(sp => sp.shiftId === currentShift.id)
    : []
  const subInIds = new Set(currentShiftSplits.map(sp => sp.playerInId))

  const byName = (a: string, b: string) => (playerMap.get(a) ?? '').localeCompare(playerMap.get(b) ?? '')

  const template = game.lineupTemplate
  const positions = new Map(allPlayers.map(p => [p.id, p.position as Position | undefined]))
  const rawLineup: string[] = currentShift
    ? (JSON.parse(currentShift.lineupJson) as string[])
    : []

  // Resolved to the template when there is one. Every `indexOf` in this file then answers
  // "which slot is this player in" the same way the display lists them, which is what
  // keeps the mismatch flags, the on-court order, and `suggestReplacement` agreeing. The
  // stored order alone is not that: a greedy-fallback shift is in fairness order.
  const slotOrder = template
    ? resolveToTemplate(rawLineup, template, positions)
    : rawLineup

  // Per-shift mismatch flags for the whole segment, so an injury sub that breaks the
  // template stays visible after it happens. Keyed by shift id because the flag is a
  // property of that shift's lineup, not of which shift happens to be current.
  const shiftMismatches = new Set<string>()
  if (template) {
    for (const s of segmentShifts) {
      const resolved = resolveToTemplate(JSON.parse(s.lineupJson), template, positions)
      if (slotMismatches(resolved, template, positions).length > 0) {
        shiftMismatches.add(s.id)
      }
    }
  }

  // With a template the five on-court players list in slot order, because that is the
  // order the coach reads them in. Without one the display stays alphabetical.
  const onCourt: string[] = currentShift
    ? template ? slotOrder : [...rawLineup].sort(byName)
    : []
  const onCourtSet = new Set(onCourt)
  const injuredSet = new Set(game.injuredPlayerIds ?? [])
  const bench = currentShift
    ? game.activePlayerIds.filter(pid => !onCourtSet.has(pid)).sort(byName)
    : []
  const injuredPlayers = [...injuredSet].filter(id => !onCourtSet.has(id)).sort(byName)

  // A mid-shift sub splits the shift's *duration* in half for each player — not the
  // shift's position within the period, which is what this used to show.
  const splitMinutes = currentShift
    ? (currentShift.endMinute - currentShift.startMinute) / 2
    : 0

  const subCandidates = currentShift
    ? game.activePlayerIds.filter(pid => !onCourtSet.has(pid) && !injuredSet.has(pid)).sort(byName)
    : []

  /**
   * Fairness totals for the sub suggestion, over **completed** shifts only.
   *
   * The current shift is excluded on purpose: its time is not yet earned, and the coach
   * is choosing a sub for it right now. Split-aware via the same helper as the summary,
   * so a player who went off injured mid-shift is not read as never having played.
   */
  function getPlaytimeTotals(): Map<string, number> {
    const completed = shifts.filter(s => s.status === 'COMPLETED')
    const shiftIds = new Set(completed.map(s => s.id))
    return gamePlaytime(
      completed,
      shiftSplits.filter(s => shiftIds.has(s.shiftId)),
      game!.activePlayerIds,
    ).playtime
  }

  /**
   * Best replacement for the player currently being subbed out.
   *
   * With a template active, filling the vacated slot beats fairness: an exact position
   * match first, then a flex player (no position — can play anything), then anything,
   * with playing time breaking ties within each tier. A mid-game sub is a coach-owned
   * break, so this only *suggests*; overriding it is always allowed and marks the
   * shift.
   */
  function suggestReplacement(): string {
    if (subCandidates.length === 0) return ''
    const playtime = getPlaytimeTotals()
    const slot = subTarget ? slotOrder.indexOf(subTarget) : -1
    const wanted = template && slot >= 0 ? template[slot] : undefined

    const rank = (pid: string): number => {
      if (!wanted) return 0
      const pos = positions.get(pid)
      if (pos === wanted) return 0
      if (pos === undefined) return 1
      return 2
    }

    let best = subCandidates[0]
    let bestKey: [number, number] = [rank(best), playtime.get(best) ?? 0]
    for (const pid of subCandidates) {
      const key: [number, number] = [rank(pid), playtime.get(pid) ?? 0]
      if (key[0] < bestKey[0] || (key[0] === bestKey[0] && key[1] < bestKey[1])) {
        best = pid
        bestKey = key
      }
    }
    return best
  }

  // True when the coach's chosen replacement cannot fill the slot being vacated.
  // Computed rather than assumed, so it also covers the flex case (a player with no
  // position always fits, so it never warns).
  const subSlot = subTarget ? slotOrder.indexOf(subTarget) : -1
  const wantedPosition = template && subSlot >= 0 ? template[subSlot] : undefined
  const replacementPosition = selectedReplacement ? positions.get(selectedReplacement) : undefined
  const overrideBreaksTemplate =
    wantedPosition !== undefined && replacementPosition !== undefined && replacementPosition !== wantedPosition
  const wantedSlotLabel = wantedPosition === 'G' ? 'guard' : wantedPosition === 'F' ? 'forward' : 'center'

  function openSubModal() {
    setSubTarget(null)
    setSelectedReplacement(suggestReplacement())
    setShowSubModal(true)
  }

  async function handleSubConfirm() {
    if (!subTarget || !selectedReplacement || !currentShift || !gameId) return
    setBusy(true)
    setError('')
    try {
      await injurySubstitution(gameId, currentShift.id, subTarget, selectedReplacement)
      await invalidate()
      setShowSubModal(false)
      setSubTarget(null)
      setSelectedReplacement(null)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  async function handleCompleteShift() {
    if (!gameId || !currentShift) return

    // Find the next shift before advancing, so the transition popup can show who
    // leaves and who enters the court.
    const currentSegShifts = shifts
      .filter(s => s.segmentId === currentShift.segmentId)
      .sort((a, b) => a.startMinute - b.startMinute)
    const currentIdx = currentSegShifts.findIndex(s => s.id === currentShift.id)

    let nextShift: Shift | undefined
    if (currentIdx < currentSegShifts.length - 1) {
      // Next shift in the same segment.
      nextShift = currentSegShifts[currentIdx + 1]
    } else {
      // First shift of the next segment.
      const currentSegNumber = currentSegment?.number ?? 0
      const nextSeg = segments.find(s => s.number === currentSegNumber + 1)
      if (nextSeg) {
        nextShift = shifts
          .filter(s => s.segmentId === nextSeg.id)
          .sort((a, b) => a.startMinute - b.startMinute)[0]
      }
    }

    if (nextShift) {
      const currentLineup: string[] = JSON.parse(currentShift.lineupJson)
      const nextLineup: string[] = JSON.parse(nextShift.lineupJson)
      const nextSet = new Set(nextLineup)
      const currentSet = new Set(currentLineup)

      const leaving = currentLineup.filter(pid => !nextSet.has(pid))
      const entering = nextLineup.filter(pid => !currentSet.has(pid))

      if (leaving.length > 0 || entering.length > 0) {
        setShiftTransition({ leaving, entering })
      }
    }

    setBusy(true)
    setError('')
    try {
      await advanceGame(gameId)
      await invalidate()
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(false)
    }
  }

  async function handleUncomplete() {
    if (!gameId) return
    setBusy(true)
    setError('')
    try {
      await uncompleteGame(gameId)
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
        <Button variant="ghost" size="sm" onClick={() => navigate(`/teams/${teamId}/lineup/${gameId}`)} className="mb-2 -ml-2">
          <ArrowLeft className="mr-1 h-4 w-4" />
          Gameplan
        </Button>
        <h1 className="text-2xl font-bold text-slate-900">{game.name}</h1>
        <p className="mt-1 text-sm text-slate-500">{team.name} · Gameday Mode</p>
      </header>

      {error && <p className="mb-4 text-sm text-red-500">{error}</p>}

      {allDone ? (
        <Card className="py-12 text-center">
          <CheckCircle className="mx-auto mb-3 h-12 w-12 text-green-500" />
          <h2 className="text-lg font-semibold text-slate-900">Game Complete!</h2>
          <p className="mt-1 text-sm text-slate-500">All shifts across all segments have been completed.</p>
          <div className="mt-6 flex justify-center gap-3">
            {hasCompletedShifts && (
              <Button onClick={handleUncomplete} disabled={busy}>
                <RotateCcw className="mr-1.5 h-4 w-4" />
                Undo Last Shift
              </Button>
            )}
            <Button variant="secondary" onClick={() => navigate(`/teams/${teamId}/lineup/${gameId}`)}>
              View Summary
            </Button>
          </div>
        </Card>
      ) : currentSegment && currentShift ? (
        <>
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-lg font-semibold text-slate-900">
                {currentSegment.label}
                <span className="ml-2 text-sm font-normal text-slate-500">
                  Shift {completedShiftCount + 1} of {segmentShifts.length}
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                {currentShift.startMinute}–{currentShift.endMinute} min
                {currentShiftSplits.length > 0 && <span className="ml-2 text-orange-500">(substitution occurred)</span>}
              </p>
            </div>
            <span className="inline-flex items-center rounded-full bg-green-100 px-3 py-1 text-xs font-medium text-green-700">
              Active
            </span>
          </div>

          <div className="mb-4 space-y-1.5">
            {segmentShifts.map((shift, i) => {
              const lineup: string[] = JSON.parse(shift.lineupJson)
              const isCurrent = shift.id === currentShift.id
              const isCompleted = shift.status === 'COMPLETED'
              const shiftHasSub = shiftSplits.some(sp => sp.shiftId === shift.id)
              return (
                <div
                  key={shift.id}
                  className={`rounded-lg border px-4 py-3 transition-colors ${
                    isCurrent
                      ? 'border-green-300 bg-green-50'
                      : isCompleted
                        ? 'border-slate-200 bg-slate-50'
                        : 'border-slate-200'
                  }`}
                >
                  <div className="mb-1.5 flex items-center justify-between">
                    <p className={`text-xs font-medium ${
                      isCurrent ? 'text-green-700' : isCompleted ? 'text-slate-400' : 'text-slate-500'
                    }`}>
                      Shift {i + 1} · {shift.startMinute}–{shift.endMinute} min
                      {shiftHasSub && !isCompleted && <span className="ml-1.5 text-blue-500">(sub)</span>}
                    </p>
                    {isCompleted && <CheckCircle className="h-3.5 w-3.5 text-slate-400" />}
                    {isCurrent && <ChevronRight className="h-3.5 w-3.5 text-green-600" />}
                    {template && shiftMismatches.has(shift.id) && (
                      <span
                        className="inline-flex items-center gap-1 text-xs font-medium text-amber-600"
                        title="This shift could not match the lineup template"
                      >
                        <AlertTriangle className="h-3.5 w-3.5" />
                        template
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(template
                      ? resolveToTemplate(lineup, template, positions)
                      : [...lineup].sort(byName)
                    ).map((pid, slot) => {
                      const isSub = shiftHasSub && shiftSplits
                        .filter(sp => sp.shiftId === shift.id)
                        .some(sp => sp.playerInId === pid)
                      return (
                        <span
                          key={pid}
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium shadow-sm ${
                            isCurrent
                              ? 'bg-white text-green-800'
                              : isCompleted
                                ? 'bg-white text-slate-400'
                                : 'bg-white text-slate-600'
                          }`}
                        >
                          {playerMap.get(pid) ?? 'Unknown'}
                          {template && (
                            <span className="font-normal opacity-60">
                              {positions.get(pid) ?? template[slot]}
                            </span>
                          )}
                          {isSub && <span className="text-blue-500">(sub)</span>}
                        </span>
                      )
                    })}
                  </div>
                </div>
              )
            })}
          </div>

          <div className="mb-4 flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={openSubModal} disabled={busy}>
              <Ambulance className="mr-1.5 h-4 w-4" />
              Emergency Sub
            </Button>
            <Button variant="secondary" className="flex-1" onClick={() => {
              if (!gameId) return
              navigate(`/teams/${teamId}/game-setup/select`, {
                state: { editGameId: gameId },
              })
            }}>
              <Activity className="mr-1.5 h-4 w-4" />
              Edit Roster
            </Button>
          </div>

          <Card className="mb-4">
            <h3 className="mb-3 text-sm font-semibold text-slate-700">Bench</h3>
            {bench.length === 0 ? (
              <p className="text-sm text-slate-400">No players on bench</p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {bench.map(pid => (
                  <span
                    key={pid}
                    className="inline-flex items-center rounded-full bg-slate-100 px-3 py-1.5 text-sm text-slate-600"
                  >
                    {playerMap.get(pid) ?? 'Unknown'}
                  </span>
                ))}
              </div>
            )}
          </Card>

          {injuredPlayers.length > 0 && (
            <Card className="mb-4 border-red-200 bg-red-50">
              <h3 className="mb-3 text-sm font-semibold text-red-700">Injured</h3>
              <div className="flex flex-wrap gap-2">
                {injuredPlayers.map(pid => (
                  <span
                    key={pid}
                    className="inline-flex items-center gap-1.5 rounded-full bg-red-100 px-3 py-1.5 text-sm text-red-700"
                  >
                    <Cross className="h-3.5 w-3.5" />
                    {playerMap.get(pid) ?? 'Unknown'}
                  </span>
                ))}
              </div>
            </Card>
          )}

          <div className="mt-2 flex flex-col gap-3">
            <Button onClick={handleCompleteShift} size="lg" className="w-full" disabled={busy}>
              <CheckCircle className="mr-1.5 h-5 w-5" />
              Complete Shift {completedShiftCount + 1}
            </Button>
            {hasCompletedShifts && (
              <Button variant="secondary" onClick={handleUncomplete} className="w-full" disabled={busy}>
                <RotateCcw className="mr-1.5 h-4 w-4" />
                Un-complete Last Shift
              </Button>
            )}
          </div>
        </>
      ) : currentSegment && !currentShift ? (
        <Card className="py-12 text-center">
          <p className="text-sm text-slate-500">{currentSegment.label} has no shifts.</p>
          <Button variant="ghost" onClick={() => navigate(`/teams/${teamId}/lineup/${gameId}`)} className="mt-3">
            Go to Lineup
          </Button>
        </Card>
      ) : (
        <Card className="py-12 text-center">
          <Users className="mx-auto mb-3 h-12 w-12 text-slate-300" />
          <p className="text-sm text-slate-500">No active segment. Start the game from the Lineup screen.</p>
          <Button variant="ghost" onClick={() => navigate(`/teams/${teamId}/lineup/${gameId}`)} className="mt-3">
            Go to Lineup
          </Button>
        </Card>
      )}

      <Dialog
        open={showSubModal}
        onClose={() => { setShowSubModal(false); setSubTarget(null); setSelectedReplacement(null); setError('') }}
        title="Emergency Substitution"
        actions={
          <>
            <Button variant="secondary" onClick={() => { setShowSubModal(false); setSubTarget(null); setSelectedReplacement(null); setError('') }}>Cancel</Button>
            <Button onClick={handleSubConfirm} disabled={!subTarget || !selectedReplacement || busy}>Confirm Sub</Button>
          </>
        }
      >
        <div className="space-y-5">
          <div>
            <h4 className="mb-2 text-sm font-medium text-slate-700">Sub Out</h4>
            <div className="space-y-1.5">
              {onCourt.map(pid => (
                <button
                  key={pid}
                  onClick={() => setSubTarget(pid)}
                  className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                    subTarget === pid
                      ? 'border-red-400 bg-red-50'
                      : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex h-7 w-7 items-center justify-center rounded-full bg-orange-500 text-xs font-bold text-white">
                    {playerNumberMap.get(pid)?.toString() ?? '?'}
                  </div>
                  <span className="text-sm font-medium text-slate-900">{playerMap.get(pid) ?? 'Unknown'}</span>
                  {template && (() => {
                    const slot = slotOrder.indexOf(pid)
                    return slot >= 0 ? (
                      <span className="text-xs text-slate-400">
                        {template[slot]} slot · {positions.get(pid) ?? 'flex'}
                      </span>
                    ) : null
                  })()}
                  {subInIds.has(pid) && (
                    <span className="ml-auto inline-flex items-center rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-700">
                      Sub
                    </span>
                  )}
                </button>
              ))}
            </div>
          </div>

          <div>
            <h4 className="mb-2 text-sm font-medium text-slate-700">Replacement</h4>
            {subCandidates.length === 0 ? (
              <p className="text-sm text-slate-400">No available replacements.</p>
            ) : (
              <div className="space-y-1.5">
                {subCandidates.map(pid => (
                  <button
                    key={pid}
                    onClick={() => setSelectedReplacement(pid)}
                    className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                      selectedReplacement === pid
                        ? 'border-orange-400 bg-orange-50'
                        : 'border-slate-200 hover:bg-slate-50'
                    } ${pid === suggestReplacement() && selectedReplacement !== pid ? 'ring-1 ring-orange-200' : ''}`}
                  >
                    <div className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-200 text-xs font-bold text-slate-600">
                      {playerNumberMap.get(pid)?.toString() ?? '?'}
                    </div>
                    <span className="text-sm text-slate-900">{playerMap.get(pid) ?? 'Unknown'}</span>
                    <PositionChip position={positions.get(pid)} />
                    {pid === suggestReplacement() && (
                      <span className="ml-auto text-xs text-orange-500">Suggested</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {subTarget && selectedReplacement && (
            <p className="text-sm text-slate-500">
              Shift time will be split 50/50 ({splitMinutes} min each).
            </p>
          )}

          {overrideBreaksTemplate && (
            <p className="flex items-start gap-1.5 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-800">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {playerMap.get(selectedReplacement ?? '') ?? 'This player'} isn&apos;t a{' '}
                {wantedSlotLabel}, so this shift will be marked as a template mismatch.
                That&apos;s a deliberate break, not a problem — the coach on the sideline
                outranks the plan.
              </span>
            </p>
          )}
        </div>
      </Dialog>

      {/* Shift Transition Popup */}
      <Dialog
        open={shiftTransition !== null}
        onClose={() => setShiftTransition(null)}
        title="Shift Complete"
        actions={
          <Button onClick={() => setShiftTransition(null)}>Got it</Button>
        }
      >
        <div className="space-y-4">
          {shiftTransition && shiftTransition.leaving.length > 0 && (
            <div>
              <h4 className="mb-2 text-sm font-medium text-slate-700">
                Leaving the court
              </h4>
              <div className="space-y-1.5">
                {shiftTransition.leaving.map(pid => (
                  <div
                    key={pid}
                    className="flex items-center gap-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5"
                  >
                    <div className="flex h-7 w-7 items-center justify-center rounded-full bg-red-500 text-xs font-bold text-white">
                      {playerNumberMap.get(pid)?.toString() ?? '?'}
                    </div>
                    <span className="text-sm font-medium text-slate-900">
                      {playerMap.get(pid) ?? 'Unknown'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {shiftTransition && shiftTransition.entering.length > 0 && (
            <div>
              <h4 className="mb-2 text-sm font-medium text-slate-700">
                Entering the court
              </h4>
              <div className="space-y-1.5">
                {shiftTransition.entering.map(pid => (
                  <div
                    key={pid}
                    className="flex items-center gap-3 rounded-lg border border-green-200 bg-green-50 px-3 py-2.5"
                  >
                    <div className="flex h-7 w-7 items-center justify-center rounded-full bg-green-500 text-xs font-bold text-white">
                      {playerNumberMap.get(pid)?.toString() ?? '?'}
                    </div>
                    <span className="text-sm font-medium text-slate-900">
                      {playerMap.get(pid) ?? 'Unknown'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </Dialog>
    </div>
  )
}
