import { useSyncExternalStore } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { BootstrapData, Game, Player, Segment, Shift, ShiftSplit, Team } from '@subs/shared'
import { getBootstrap, getConnectivity, subscribeConnectivity, type Connectivity } from './client'

export const BOOTSTRAP_KEY = ['bootstrap'] as const

export function useBootstrap() {
  return useQuery({
    queryKey: BOOTSTRAP_KEY,
    queryFn: getBootstrap,
    staleTime: 5_000,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    retry: 1,
  })
}

export function useConnectivity(): Connectivity {
  return useSyncExternalStore(subscribeConnectivity, getConnectivity, () => 'online')
}

export function useInvalidateBootstrap() {
  const queryClient = useQueryClient()
  return () => queryClient.invalidateQueries({ queryKey: BOOTSTRAP_KEY })
}

export function findTeam(data: BootstrapData | undefined, teamId: string | undefined): Team | undefined {
  if (!data || !teamId) return undefined
  return data.teams.find(team => team.id === teamId)
}

export function playersForTeam(data: BootstrapData | undefined, teamId: string | undefined): Player[] {
  if (!data || !teamId) return []
  return data.players.filter(player => player.teamId === teamId)
}

export function findGame(data: BootstrapData | undefined, gameId: string | undefined): Game | undefined {
  if (!data || !gameId) return undefined
  return data.games.find(game => game.id === gameId)
}

export function segmentsForGame(data: BootstrapData | undefined, gameId: string | undefined): Segment[] {
  if (!data || !gameId) return []
  return data.segments
    .filter(segment => segment.gameId === gameId)
    .sort((a, b) => a.number - b.number)
}

export function shiftsForGame(data: BootstrapData | undefined, gameId: string | undefined): Shift[] {
  if (!data || !gameId) return []
  const segments = segmentsForGame(data, gameId)
  const order = new Map(segments.map((segment, index) => [segment.id, index]))
  return data.shifts
    .filter(shift => shift.gameId === gameId)
    .sort((a, b) => {
      const segmentDiff = (order.get(a.segmentId) ?? 0) - (order.get(b.segmentId) ?? 0)
      return segmentDiff !== 0 ? segmentDiff : a.startMinute - b.startMinute
    })
}

export function splitsForGame(data: BootstrapData | undefined, gameId: string | undefined): ShiftSplit[] {
  if (!data || !gameId) return []
  const shiftIds = new Set(
    data.shifts.filter(shift => shift.gameId === gameId).map(shift => shift.id),
  )
  return data.shiftSplits.filter(split => shiftIds.has(split.shiftId))
}
