import { useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { Plus, ChevronDown, ChevronRight, ArrowLeft, Archive, RotateCcw, Pencil, Play } from 'lucide-react'
import type { Player } from '@subs/shared'
import { createPlayer, errorMessage, updatePlayer } from '../api/client'
import { findTeam, playersForTeam, useBootstrap, useInvalidateBootstrap } from '../api/hooks'
import Button from '../components/ui/button'
import Card from '../components/ui/card'
import Dialog from '../components/ui/dialog'
import Input from '../components/ui/input'

export default function RosterList() {
  const { teamId } = useParams()
  const navigate = useNavigate()
  const { data, isLoading, error: loadError } = useBootstrap()
  const invalidate = useInvalidateBootstrap()

  const team = findTeam(data, teamId)
  const allPlayers = playersForTeam(data, teamId)

  const [showAdd, setShowAdd] = useState(false)
  const [editTarget, setEditTarget] = useState<{ id: string; name: string; number?: number } | null>(null)
  const [formName, setFormName] = useState('')
  const [formNumber, setFormNumber] = useState('')
  const [error, setError] = useState('')
  const [showArchived, setShowArchived] = useState(false)

  const sorted = [...allPlayers].sort((a, b) => a.name.localeCompare(b.name))
  const activePlayers = sorted.filter(p => !p.isArchived)
  const archivedPlayers = sorted.filter(p => p.isArchived)

  function resetForm() {
    setFormName('')
    setFormNumber('')
    setError('')
  }

  function openAdd() {
    resetForm()
    setShowAdd(true)
  }

  function openEdit(player: { id: string; name: string; number?: number }) {
    setFormName(player.name)
    setFormNumber(player.number?.toString() ?? '')
    setError('')
    setEditTarget(player)
  }

  async function handleSave() {
    const name = formName.trim()
    if (!name) {
      setError('Name is required')
      return
    }
    if (!teamId) return

    const number = formNumber.trim() ? parseInt(formNumber, 10) : undefined
    if (number !== undefined && (isNaN(number) || number < 0 || number > 99)) {
      setError('Number must be between 0 and 99')
      return
    }

    try {
      if (editTarget) {
        await updatePlayer(editTarget.id, { name, number: number ?? null })
        setEditTarget(null)
      } else {
        await createPlayer(teamId, { name, number })
        setShowAdd(false)
      }
      await invalidate()
      resetForm()
    } catch (caught) {
      setError(errorMessage(caught))
    }
  }

  async function setArchived(player: Player, isArchived: boolean) {
    try {
      await updatePlayer(player.id, { isArchived })
      await invalidate()
    } catch (caught) {
      setError(errorMessage(caught))
    }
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

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <header className="mb-8">
        <Button variant="ghost" size="sm" onClick={() => navigate('/')} className="mb-2 -ml-2">
          <ArrowLeft className="mr-1 h-4 w-4" />
          Teams
        </Button>
        <div className="flex items-center justify-between">
          <h1 className="text-2xl font-bold text-slate-900">{team.name}</h1>
          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => navigate(`/teams/${teamId}/game-setup`)}>
              <Play className="mr-1.5 h-4 w-4" />
              New Game
            </Button>
            <Button onClick={openAdd}>
              <Plus className="mr-1.5 h-4 w-4" />
              Add Player
            </Button>
          </div>
        </div>
      </header>

      {error && !showAdd && editTarget === null && (
        <p className="mb-4 text-sm text-red-500">{error}</p>
      )}

      {activePlayers.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 py-16">
          <p className="mb-2 text-sm font-medium text-slate-700">No players yet</p>
          <p className="mb-6 text-sm text-slate-500">Add players to create your roster</p>
          <Button onClick={openAdd}>
            <Plus className="mr-1.5 h-4 w-4" />
            Add your first player
          </Button>
        </div>
      ) : (
        <div className="space-y-2">
          {activePlayers.map(player => (
            <Card key={player.id} className="flex items-center justify-between py-3">
              <div className="flex items-center gap-3">
                {player.number !== undefined && (
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-orange-100 text-sm font-bold text-orange-700">
                    {player.number}
                  </span>
                )}
                <span className="text-sm font-medium text-slate-900">{player.name}</span>
              </div>
              <div className="flex items-center gap-1">
                <button
                  onClick={() => openEdit(player)}
                  className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                  title="Edit"
                >
                  <Pencil className="h-4 w-4" />
                </button>
                <button
                  onClick={() => setArchived(player, true)}
                  className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                  title="Archive"
                >
                  <Archive className="h-4 w-4" />
                </button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {archivedPlayers.length > 0 && (
        <section className="mt-8">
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
                  </div>
                  <button
                    onClick={() => setArchived(player, false)}
                    className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                    title="Restore"
                  >
                    <RotateCcw className="h-4 w-4" />
                  </button>
                </Card>
              ))}
            </div>
          )}
        </section>
      )}

      <Dialog
        open={showAdd || editTarget !== null}
        onClose={() => { setShowAdd(false); setEditTarget(null); resetForm() }}
        title={editTarget ? 'Edit Player' : 'Add Player'}
        actions={
          <>
            <Button variant="secondary" onClick={() => { setShowAdd(false); setEditTarget(null); resetForm() }}>Cancel</Button>
            <Button onClick={handleSave}>{editTarget ? 'Save' : 'Add'}</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input
            label="Player Name"
            id="player-name"
            placeholder="e.g., Alex Johnson"
            value={formName}
            onChange={e => { setFormName(e.target.value); setError('') }}
            onKeyDown={e => { if (e.key === 'Enter') handleSave() }}
            autoFocus
          />
          <Input
            label="Jersey Number (optional)"
            id="player-number"
            type="number"
            min={0}
            max={99}
            placeholder="0–99"
            value={formNumber}
            onChange={e => { setFormNumber(e.target.value); setError('') }}
            onKeyDown={e => { if (e.key === 'Enter') handleSave() }}
          />
          {error && <p className="text-sm text-red-500">{error}</p>}
        </div>
      </Dialog>
    </div>
  )
}
