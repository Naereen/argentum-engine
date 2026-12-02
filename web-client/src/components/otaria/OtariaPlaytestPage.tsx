import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart,
  ResponsiveContainer, Scatter, ScatterChart, Tooltip, XAxis, YAxis,
} from 'recharts'
import { DevPage } from '@/components/admin/DevPage'
import { pageStyles } from '@/components/ui/PageShell'
import type { ScenarioCreateResponse } from '@/components/scenario/types'
import { Color, ColorSymbols } from '@/types'
import styles from './OtariaPlaytestPage.module.css'
import { useTranslation } from 'react-i18next'

type StartingColor = Color | 'OTHER'
type CampaignProfile = 'AGGRESSIVE' | 'DEFENSIVE' | 'EXPLORATORY' | 'MIRARI_RUNNER'

interface StartingDeck {
  id: string
  setCode: string
  theme: string
  color: StartingColor
  cards: Record<string, number>
  startingLands: string[]
  startingLandSource: 'DECK' | 'SEPARATE_STOCK'
}

interface OtariaLobbyPlayer {
  seatIndex: number
  name: string
  host: boolean
  ready: boolean
  you: boolean
}

interface OtariaLobby {
  lobbyId: string
  tableSize: number
  players: OtariaLobbyPlayer[]
  openSeats: number[]
  aiSeatsOnStart: number
  aiCampaignProfiles?: Record<number, CampaignProfile>
  started: boolean
  memberToken?: string | null
  gameSessionId?: string | null
  gameToken?: string | null
}

export interface OtariaPlaytestOptions {
  aiEnabled: boolean
  decks: StartingDeck[]
  limitations: string[]
  missingCards: string[]
}

interface OtariaSimulationMatchSummary {
  matchId: string
  timestamp: string
  seed: number
  playerCount: number
  status: 'COMPLETED' | 'FAILED' | 'TRUNCATED'
  winnerId: string | null
  totalTurns: number
  totalActions: number
  reason: string
  failureType: string | null
  totalResourceChanges: number
  seats?: Array<{
    playerId: string
    campaignProfile: CampaignProfile
    startingLocation: string
    boosterId: string | null
  }>
  campaignActionsByProfile?: Record<string, Record<string, number>>
}

interface OtariaSimulationBatch {
  batchId: string
  jsonlFile: string
  startedAt: string | null
  finishedAt: string | null
  durationSeconds: number | null
  summary: {
    matches: number
    playerCount: number | null
    completedMatches: number
    botVictories: number
    draws: number
    failedMatches: number
    truncatedMatches: number
    botVictoryRate: number
    outcomesByReason: Record<string, number>
    decisionsByType: Record<string, number>
    deathsByCategory: Record<string, number>
    actionsByType: Record<string, number>
    resourceChangesByField: Record<string, number>
    winsByProfile: Record<string, number>
    appearancesByProfile: Record<string, number>
    matchCountsByProfileComposition: Record<string, number>
    winsByProfileComposition: Record<string, Record<string, number>>
    campaignActionsByProfile: Record<string, Record<string, number>>
    winsByStartingLocation: Record<string, number>
    appearancesByStartingLocation: Record<string, number>
    winsByBooster: Record<string, number>
    appearancesByBooster: Record<string, number>
    victoriesByReason: Record<string, number>
    allMatches: {
      turnsPerMatch: { median: number | null }
      actionsPerMatch: { median: number | null }
    }
    victoriousMatches: {
      turnsPerMatch: { median: number | null }
      actionsPerMatch: { median: number | null }
    }
    deckOutStatistics: {
      count: number
      averageReserveCount: number | null
      minReserveCount: number | null
      maxReserveCount: number | null
      zeroReserveCount: number
      nonZeroReserveCount: number
      lossesByProfile: Record<string, number>
      lossesByController: Record<string, number>
    }
    deckOutLosses: Array<{
      matchId: string
      playerId: string
      seatIndex: number
      controllerType: 'AI' | 'HUMAN'
      campaignProfile: CampaignProfile | null
      turnNumber: number
      reserveCount: number
    }>
  } | null
}

interface OtariaSimulationMatch {
  metadata: {
    matchId: string
    timestamp: string
    seed: number
    playerCount: number
    seats: Array<{
      playerId: string
      resolvedProfileId: string
      campaignProfile?: 'AGGRESSIVE' | 'DEFENSIVE' | 'EXPLORATORY' | 'MIRARI_RUNNER'
      startingLocation: string
    }>
  }
  turns: Array<{
    turnNumber: number
    activePlayerId: string
    campaignProfiles?: Record<string, CampaignProfile>
    chosenActions: Array<{ playerId: string; action: unknown }>
    steps: Array<{
      sequence: number
      actorId: string
      action: unknown
      nextTurnNumber: number
      changes: Array<{
        playerId: string
        before: Record<string, unknown>
        after: Record<string, unknown>
      }>
      decisions: Array<{ type: string; playerId: string; detail: string | null }>
    }>
  }>
  outcome: {
    status: string
    winnerId: string | null
    totalTurns: number
    totalActions: number
    reason: string
  }
  failure: { type: string; message: string; turnNumber: number | null } | null
  deckOutLosses?: Array<{
    matchId: string
    playerId: string
    seatIndex: number
    controllerType: 'AI' | 'HUMAN'
    campaignProfile: CampaignProfile | null
    turnNumber: number
    reserveCount: number
  }>
}

const COLOR_NAMES: Record<StartingColor, string> = {
  [Color.WHITE]: 'white',
  [Color.BLUE]: 'blue',
  [Color.BLACK]: 'black',
  [Color.RED]: 'red',
  [Color.GREEN]: 'green',
  OTHER: 'otherColor',
}

const API = '/api/otaria'
const SIMULATION_API = '/api/dev/otaria'
const DEFAULT_AI_ACTION_DELAY_MS = 100

const limitationKeyByText: Record<string, string> = {
  'Experimental playtest, not a complete campaign. Movement, preparation, player combat and creature/boss encounters can be tested.': 'experimental-playtest',
  'Encounters use initiative, individual mana, direct creature combat, captures and retreat; their left-hand manager can be human or AI.': 'encounter-rules',
  'Some exploration events and supply cards are not implemented. An unsupported exploration reports an error and may leave the turn waiting; start a new playtest to continue testing.': 'unsupported-exploration',
}

export async function readOtariaResponse(response: Response): Promise<unknown> {
  if (!response.ok && response.status === 404) {
    throw new Error('Otaria playtesting is unavailable on this server.')
  }
  const text = await response.text()
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch (cause) {
    if (!(cause instanceof SyntaxError)) throw cause
    if (!response.ok) {
      throw new Error(`The server could not process Otaria (HTTP ${response.status}). Check the server log and try again.`)
    }
    throw new Error(`The server returned an empty or invalid JSON response for Otaria (HTTP ${response.status}). Check the server log and try again.`)
  }
  if (!response.ok) {
    const detail = body && typeof body === 'object' && 'errors' in body && Array.isArray(body.errors)
      ? body.errors.filter((value): value is string => typeof value === 'string').join(' ')
      : null
    throw new Error(detail || `The server could not process Otaria (HTTP ${response.status}). Check the server log and try again.`)
  }
  return body
}

function actionName(action: unknown): string {
  if (action && typeof action === 'object' && 'type' in action && typeof action.type === 'string') {
    return action.type.replace(/([A-Z])/g, ' $1').replace(/^./, (letter) => letter.toUpperCase())
  }
  return 'Action'
}

function actionDetails(action: unknown): string[] {
  if (!action || typeof action !== 'object') return []
  return Object.entries(action as Record<string, unknown>)
    .filter(([key]) => key !== 'type')
    .slice(0, 6)
    .map(([key, value]) => {
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        return `${key}: ${String(value)}`
      }
      if (value && typeof value === 'object') return `${key}: ${JSON.stringify(value)}`
      return `${key}: —`
    })
}

function resourceDelta(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  const fields = ['librarySize', 'handSize', 'reserveCount', 'life', 'active']
  return fields.flatMap((field) => {
    if (before[field] === after[field]) return []
    const label = field.replace(/([A-Z])/g, ' $1').replace(/^./, (letter) => letter.toUpperCase())
    return [`${label}: ${String(before[field] ?? '—')} → ${String(after[field] ?? '—')}`]
  })
}

function formatSimulationTime(value: string | null): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

function formatSimulationDuration(seconds: number | null): string {
  if (seconds === null || seconds < 0) return '—'
  const hours = Math.floor(seconds / 3600)
  const minutes = Math.floor((seconds % 3600) / 60)
  const remainingSeconds = seconds % 60
  if (hours > 0) return `${hours}h ${minutes}m ${remainingSeconds}s`
  if (minutes > 0) return `${minutes}m ${remainingSeconds}s`
  return `${remainingSeconds}s`
}

function formatBatchOption(candidate: OtariaSimulationBatch, translator: unknown): string {
  const t = translator as (key: string, options?: Record<string, unknown>) => string
  const date = formatSimulationTime(candidate.startedAt)
  const duration = formatSimulationDuration(candidate.durationSeconds)
  const matches = candidate.summary?.matches
  const playerCount = candidate.summary?.playerCount
  const hash = candidate.batchId.slice(0, 8)
  const parts = [date]
  if (duration !== '—') parts.push(duration)
  if (matches !== undefined) parts.push(t('otaria.batchGames', { count: matches }))
  if (playerCount !== null && playerCount !== undefined) parts.push(t('otaria.batchPlayers', { count: playerCount }))
  parts.push(hash)
  return parts.join(' · ')
}

export function simulationPerformanceData(
  wins: Record<string, number>,
  appearances: Record<string, number>,
  limit = Number.POSITIVE_INFINITY,
) {
  return Object.entries(appearances)
    .map(([name, sample]) => ({
      name,
      wins: wins[name] ?? 0,
      appearances: sample,
      winRate: sample === 0 ? 0 : (wins[name] ?? 0) / sample * 100,
    }))
    .sort((left, right) =>
      right.appearances - left.appearances || right.winRate - left.winRate || left.name.localeCompare(right.name),
    )
    .slice(0, limit)
}

export function formatSimulationNumber(value: unknown): string {
  const candidate = Array.isArray(value) ? value[0] : value
  const numeric = typeof candidate === 'number' || typeof candidate === 'string'
    ? Number(candidate)
    : Number.NaN
  if (!Number.isFinite(numeric)) return '—'
  const nearestInteger = Math.round(numeric)
  const normalized = Math.abs(numeric - nearestInteger) < 1e-9
    ? nearestInteger
    : Math.trunc(numeric * 100) / 100
  return normalized.toLocaleString(undefined, { maximumFractionDigits: 2 })
}

export function formatSimulationPercent(value: unknown): string {
  return `${formatSimulationNumber(value)}%`
}

export function simulationLegacyAnalytics(matches: OtariaSimulationMatchSummary[]) {
  const winsByProfile: Record<string, number> = {}
  const appearancesByProfile: Record<string, number> = {}
  const winsByStartingLocation: Record<string, number> = {}
  const appearancesByStartingLocation: Record<string, number> = {}
  const winsByBooster: Record<string, number> = {}
  const appearancesByBooster: Record<string, number> = {}
  const campaignActionsByProfile: Record<string, Record<string, number>> = {}
  const matchCountsByProfileComposition: Record<string, number> = {}
  const winsByProfileComposition: Record<string, Record<string, number>> = {}
  matches.forEach((match) => {
    const composition = (match.seats ?? [])
      .map((seat) => seat.campaignProfile)
      .sort()
      .join('+')
    if (composition) {
      matchCountsByProfileComposition[composition] =
        (matchCountsByProfileComposition[composition] ?? 0) + 1
    }
    match.seats?.forEach((seat) => {
      const booster = seat.boosterId ?? 'CUSTOM'
      appearancesByProfile[seat.campaignProfile] = (appearancesByProfile[seat.campaignProfile] ?? 0) + 1
      appearancesByStartingLocation[seat.startingLocation] =
        (appearancesByStartingLocation[seat.startingLocation] ?? 0) + 1
      appearancesByBooster[booster] = (appearancesByBooster[booster] ?? 0) + 1
      if (match.status === 'COMPLETED' && match.winnerId === seat.playerId) {
        winsByProfile[seat.campaignProfile] = (winsByProfile[seat.campaignProfile] ?? 0) + 1
        winsByStartingLocation[seat.startingLocation] = (winsByStartingLocation[seat.startingLocation] ?? 0) + 1
        winsByBooster[booster] = (winsByBooster[booster] ?? 0) + 1
        if (composition) {
          const winners = winsByProfileComposition[composition] ??= {}
          winners[seat.campaignProfile] = (winners[seat.campaignProfile] ?? 0) + 1
        }
      }
    })
    Object.entries(match.campaignActionsByProfile ?? {}).forEach(([profile, actions]) => {
      const target = campaignActionsByProfile[profile] ??= {}
      Object.entries(actions).forEach(([action, count]) => {
        target[action] = (target[action] ?? 0) + count
      })
    })
  })
  return {
    winsByProfile,
    appearancesByProfile,
    matchCountsByProfileComposition,
    winsByProfileComposition,
    campaignActionsByProfile,
    winsByStartingLocation,
    appearancesByStartingLocation,
    winsByBooster,
    appearancesByBooster,
  }
}

function seatCampaignProfile(
  match: OtariaSimulationMatch,
  seat: OtariaSimulationMatch['metadata']['seats'][number],
): CampaignProfile | null {
  if (seat.campaignProfile) return seat.campaignProfile
  for (const turn of match.turns) {
    const profile = turn.campaignProfiles?.[seat.playerId]
    if (profile) return profile
  }
  return null
}

const EXPORT_COLORS = ['#e3bd78', '#3987e5', '#199e70', '#e66767', '#9b79d0', '#d8a657']

function exportChart(
  container: HTMLDivElement | null,
  filename: string,
  title: string,
  contextLine: string,
  options?: {
    kind: 'pie' | 'bar' | 'line' | 'scatter'
    data: Array<{ name: string, value: number, secondary?: number, label?: string }>
  },
) {
  const rect = container?.getBoundingClientRect()
  const chartWidth = Math.max(640, Math.ceil(rect?.width || 800))
  const chartHeight = Math.max(320, Math.ceil(rect?.height || 220))
  const headerHeight = 64
  const canvas = document.createElement('canvas')
  const scale = 2
  canvas.width = chartWidth * scale
  canvas.height = (headerHeight + chartHeight) * scale
  const context = canvas.getContext('2d')
  if (!context) return
  context.scale(scale, scale)
  context.fillStyle = '#111620'
  context.fillRect(0, 0, chartWidth, headerHeight + chartHeight)
  context.fillStyle = '#f0d7a8'
  context.font = '700 18px system-ui, sans-serif'
  context.fillText(title, 18, 25)
  context.fillStyle = '#bbc3d2'
  context.font = '12px system-ui, sans-serif'
  context.fillText(contextLine, 18, 47)

  if (options) {
    const data = options.data.filter((item) => item.value !== 0)
    if (options.kind === 'pie') {
      const total = data.reduce((sum, item) => sum + item.value, 0)
      if (total > 0) {
        const pieX = chartWidth / 2
        const pieY = headerHeight + chartHeight * 0.42
        const radius = Math.min(chartWidth * 0.22, chartHeight * 0.34)
        let angle = -Math.PI / 2
        data.forEach((item, index) => {
          const slice = item.value / total * Math.PI * 2
          context.beginPath()
          context.moveTo(pieX, pieY)
          context.arc(pieX, pieY, radius, angle, angle + slice)
          context.closePath()
          context.fillStyle = EXPORT_COLORS[index % EXPORT_COLORS.length] ?? '#e3bd78'
          context.fill()
          context.strokeStyle = '#ffffff'
          context.lineWidth = 1
          context.stroke()
          angle += slice
        })
        const legendY = headerHeight + chartHeight - 36
        data.forEach((item, index) => {
          const column = index % 2
          const row = Math.floor(index / 2)
          const x = 28 + column * (chartWidth / 2)
          const y = legendY - Math.max(0, row * 18)
          context.fillStyle = EXPORT_COLORS[index % EXPORT_COLORS.length] ?? '#e3bd78'
          context.fillRect(x, y - 10, 12, 12)
          context.fillStyle = '#bbc3d2'
          context.font = '13px system-ui, sans-serif'
          context.fillText(item.label ?? `${item.name}: ${item.value}`, x + 18, y)
        })
      }
    } else if (options.kind === 'bar') {
      const left = 190
      const right = 28
      const top = headerHeight + 24
      const bottom = headerHeight + chartHeight - 42
      const plotWidth = chartWidth - left - right
      const plotHeight = bottom - top
      const max = Math.max(...data.map((item) => item.value), 1)
      const rowHeight = plotHeight / Math.max(data.length, 1)
      data.forEach((item, index) => {
        const y = top + index * rowHeight + rowHeight * 0.25
        context.fillStyle = '#bbc3d2'
        context.font = '13px system-ui, sans-serif'
        context.textAlign = 'right'
        context.fillText(item.name, left - 12, y + rowHeight * 0.35)
        context.textAlign = 'left'
        context.fillStyle = '#199e70'
        context.fillRect(left, y, plotWidth * item.value / max, rowHeight * 0.5)
        context.fillStyle = '#bbc3d2'
        context.fillText(formatSimulationNumber(item.value), left + plotWidth * item.value / max + 6, y + rowHeight * 0.38)
      })
      context.fillStyle = '#303646'
      context.fillRect(left, bottom, plotWidth, 1)
    } else if (options.kind === 'scatter') {
      const left = 48
      const right = 28
      const top = headerHeight + 24
      const bottom = headerHeight + chartHeight - 42
      const plotWidth = chartWidth - left - right
      const plotHeight = bottom - top
      const maxX = Math.max(...data.map((item) => item.secondary ?? 0), 1)
      const maxY = Math.max(...data.map((item) => item.value), 1)
      context.fillStyle = '#bbc3d2'
      context.font = '11px system-ui, sans-serif'
      context.fillText(`0 ${'turns'}`, left, bottom + 18)
      context.fillText(`${maxX} ${'turns'}`, left + plotWidth - 42, bottom + 18)
      context.fillText(`0`, 8, bottom)
      context.fillText(`${maxY} actions`, 8, top + 4)
      data.forEach((item, index) => {
        const x = left + (item.secondary ?? 0) / maxX * plotWidth
        const y = bottom - item.value / maxY * plotHeight
        context.fillStyle = EXPORT_COLORS[index % EXPORT_COLORS.length] ?? '#3987e5'
        context.beginPath()
        context.arc(x, y, 3, 0, Math.PI * 2)
        context.fill()
      })
    } else {
      const left = 48
      const right = 28
      const top = headerHeight + 24
      const bottom = headerHeight + chartHeight - 42
      const plotWidth = chartWidth - left - right
      const plotHeight = bottom - top
      const max = Math.max(...data.map((item) => item.value), 1)
      context.strokeStyle = '#3987e5'
      context.lineWidth = 2
      context.beginPath()
      data.forEach((item, index) => {
        const x = data.length === 1 ? left : left + index * plotWidth / (data.length - 1)
        const y = bottom - item.value / max * plotHeight
        if (index === 0) context.moveTo(x, y)
        else context.lineTo(x, y)
      })
      context.stroke()
      data.forEach((item, index) => {
        const x = data.length === 1 ? left : left + index * plotWidth / (data.length - 1)
        const y = bottom - item.value / max * plotHeight
        context.fillStyle = '#3987e5'
        context.beginPath()
        context.arc(x, y, 3, 0, Math.PI * 2)
        context.fill()
      })
    }
  }

  canvas.toBlob((png) => {
    if (!png) return
    const downloadUrl = URL.createObjectURL(png)
    const anchor = document.createElement('a')
    anchor.href = downloadUrl
    anchor.download = filename
    anchor.click()
    URL.revokeObjectURL(downloadUrl)
  }, 'image/png')
}

export function OtariaSimulationResults() {
  const { t } = useTranslation()
  const [available, setAvailable] = useState<boolean | null>(null)
  const [batches, setBatches] = useState<OtariaSimulationBatch[]>([])
  const [selectedBatch, setSelectedBatch] = useState<string | null>(null)
  const [matches, setMatches] = useState<OtariaSimulationMatchSummary[]>([])
  const [selectedMatch, setSelectedMatch] = useState<OtariaSimulationMatch | null>(null)
  const [completedMatchesOnly, setCompletedMatchesOnly] = useState(true)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    void (async () => {
      try {
        const response = await fetch(`${SIMULATION_API}/simulations`, { signal: controller.signal })
        if (response.status === 404) {
          if (!controller.signal.aborted) setAvailable(false)
          if (!controller.signal.aborted) setLoading(false)
          return
        }
        const data = await readOtariaResponse(response) as OtariaSimulationBatch[]
        if (!controller.signal.aborted) {
          setAvailable(true)
          setBatches(data)
          setSelectedBatch(data[0]?.batchId ?? null)
        }
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : t('otaria.simulationsCouldNotLoad'))
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    })()
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (!available || !selectedBatch) {
      setMatches([])
      setSelectedMatch(null)
      return
    }
    const controller = new AbortController()
    setMatches([])
    setSelectedMatch(null)
    void (async () => {
      try {
        const response = await fetch(`${SIMULATION_API}/simulations/${encodeURIComponent(selectedBatch)}/matches`, { signal: controller.signal })
        const data = await readOtariaResponse(response) as OtariaSimulationMatchSummary[]
        if (!controller.signal.aborted) setMatches(data)
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : t('otaria.simulationsCouldNotLoad'))
      }
    })()
    return () => controller.abort()
  }, [available, selectedBatch])

  const openMatch = async (matchId: string) => {
    if (!selectedBatch) return
    setSelectedMatch(null)
    setError(null)
    try {
      const response = await fetch(
        `${SIMULATION_API}/simulations/${encodeURIComponent(selectedBatch)}/matches/${encodeURIComponent(matchId)}`,
      )
      setSelectedMatch(await readOtariaResponse(response) as OtariaSimulationMatch)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('otaria.simulationsCouldNotLoad'))
    }
  }

  const batch = batches.find((candidate) => candidate.batchId === selectedBatch)
  const legacyAnalytics = useMemo(() => simulationLegacyAnalytics(matches), [matches])
  const exportContext = batch
    ? t('otaria.exportContext', { batchId: batch.batchId, matches: matches.length })
    : t('otaria.exportContextUnknown')
  const turnsChartRef = useRef<HTMLDivElement>(null)
  const deathsChartRef = useRef<HTMLDivElement>(null)
  const resourcesChartRef = useRef<HTMLDivElement>(null)
  const actionsChartRef = useRef<HTMLDivElement>(null)
  const profilesChartRef = useRef<HTMLDivElement>(null)
  const victoriesChartRef = useRef<HTMLDivElement>(null)
  const statusChartRef = useRef<HTMLDivElement>(null)
  const efficiencyChartRef = useRef<HTMLDivElement>(null)
  const resourceFieldsChartRef = useRef<HTMLDivElement>(null)
  const campaignActionsChartRef = useRef<HTMLDivElement>(null)
  const locationsChartRef = useRef<HTMLDivElement>(null)
  const boostersChartRef = useRef<HTMLDivElement>(null)
  const decisionsChartRef = useRef<HTMLDivElement>(null)
  const compositionsChartRef = useRef<HTMLDivElement>(null)
  const turnHistogram = useMemo(() => {
    if (matches.length === 0) return []
    const size = 10
    const buckets = new Map<string, number>()
    matches.forEach((match) => {
      const start = Math.floor(match.totalTurns / size) * size
      const label = `${start}-${start + size - 1}`
      buckets.set(label, (buckets.get(label) ?? 0) + 1)
    })
    return [...buckets.entries()]
      .map(([range, count]) => ({ range, count }))
      .sort((left, right) => Number.parseInt(left.range, 10) - Number.parseInt(right.range, 10))
  }, [matches])
  const deathData = useMemo(() => Object.entries(batch?.summary?.deathsByCategory ?? {})
    .map(([name, count]) => ({ name: name.replaceAll('_', ' ').toLowerCase(), count }))
    .sort((left, right) => right.count - left.count), [batch])
  const profileData = useMemo(() => {
    const summaryAppearances = batch?.summary?.appearancesByProfile
    const wins = summaryAppearances && Object.keys(summaryAppearances).length > 0
      ? batch?.summary?.winsByProfile ?? {}
      : legacyAnalytics.winsByProfile
    const appearances = summaryAppearances && Object.keys(summaryAppearances).length > 0
      ? summaryAppearances
      : legacyAnalytics.appearancesByProfile
    return ['AGGRESSIVE', 'DEFENSIVE', 'EXPLORATORY', 'MIRARI_RUNNER'].map((name) => {
      const count = appearances[name] ?? 0
      const winCount = wins[name] ?? 0
      return {
        name,
        wins: winCount,
        appearances: count,
        winRate: count === 0 ? 0 : winCount / count * 100,
      }
    })
  }, [batch, legacyAnalytics])
  const campaignActionData = useMemo(() => ['AGGRESSIVE', 'DEFENSIVE', 'EXPLORATORY', 'MIRARI_RUNNER'].map((profile) => {
    const summaryCounts = batch?.summary?.campaignActionsByProfile
    const counts = summaryCounts && Object.keys(summaryCounts).length > 0
      ? summaryCounts[profile] ?? {}
      : legacyAnalytics.campaignActionsByProfile[profile] ?? {}
    return {
      name: profile,
      MOVE: counts.MOVE ?? 0,
      EXPLORE: counts.EXPLORE ?? 0,
      PREPARE: counts.PREPARE ?? 0,
      COMBAT: counts.COMBAT ?? 0,
    }
  }), [batch, legacyAnalytics])
  const locationData = useMemo(() => simulationPerformanceData(
    Object.keys(batch?.summary?.appearancesByStartingLocation ?? {}).length > 0
      ? batch?.summary?.winsByStartingLocation ?? {}
      : legacyAnalytics.winsByStartingLocation,
    Object.keys(batch?.summary?.appearancesByStartingLocation ?? {}).length > 0
      ? batch?.summary?.appearancesByStartingLocation ?? {}
      : legacyAnalytics.appearancesByStartingLocation,
  ), [batch, legacyAnalytics])
  const boosterData = useMemo(() => simulationPerformanceData(
    Object.keys(batch?.summary?.appearancesByBooster ?? {}).length > 0
      ? batch?.summary?.winsByBooster ?? {}
      : legacyAnalytics.winsByBooster,
    Object.keys(batch?.summary?.appearancesByBooster ?? {}).length > 0
      ? batch?.summary?.appearancesByBooster ?? {}
      : legacyAnalytics.appearancesByBooster,
    12,
  ), [batch, legacyAnalytics])
  const victoryReasonData = useMemo(() => Object.entries(batch?.summary?.victoriesByReason ?? {})
    .map(([name, count]) => ({
      name: name.replaceAll('_', ' ').toLowerCase(),
      count,
    }))
    .sort((left, right) => right.count - left.count), [batch])
  const actionData = useMemo(() => Object.entries(batch?.summary?.actionsByType ?? {})
    .map(([name, count]) => ({ name: name.replace(/([A-Z])/g, ' $1').replace(/^./, (letter) => letter.toUpperCase()), count }))
    .sort((left, right) => right.count - left.count)
    .slice(0, 12), [batch])
  const actionChartHeight = Math.max(220, actionData.length * 42)
  const resourceChanges = useMemo(() => matches.map((match, index) => ({
    match: index + 1,
    changes: match.totalResourceChanges ?? 0,
  })), [matches])
  const statusData = useMemo(() => {
    const completed = matches.filter((match) => match.status === 'COMPLETED').length
    const failed = matches.filter((match) => match.status === 'FAILED').length
    const truncated = matches.filter((match) => match.status === 'TRUNCATED').length
    return [
      { name: t('otaria.completedMatches'), count: completed },
      { name: t('otaria.failedMatches'), count: failed },
      { name: t('otaria.truncatedMatches'), count: truncated },
    ].filter((item) => item.count > 0)
  }, [matches, t])
  const efficiencyData = useMemo(() => matches.map((match) => ({
    turns: match.totalTurns,
    actions: match.totalActions,
    status: match.status,
    matchId: match.matchId,
  })), [matches])
  const visibleEfficiencyData = useMemo(
    () => completedMatchesOnly ? efficiencyData.filter((item) => item.status === 'COMPLETED') : efficiencyData,
    [completedMatchesOnly, efficiencyData],
  )
  const resourceFieldData = useMemo(() => Object.entries(batch?.summary?.resourceChangesByField ?? {})
    .map(([name, count]) => ({ name, count }))
    .sort((left, right) => right.count - left.count), [batch])
  const decisionData = useMemo(() => Object.entries(batch?.summary?.decisionsByType ?? {})
    .map(([name, count]) => ({ name: name.replaceAll('_', ' ').toLowerCase(), count }))
    .sort((left, right) => right.count - left.count)
    .slice(0, 12), [batch])
  const compositionData = useMemo(() => {
    const summaryCounts = batch?.summary?.matchCountsByProfileComposition
    const matchCounts = summaryCounts && Object.keys(summaryCounts).length > 0
      ? summaryCounts
      : legacyAnalytics.matchCountsByProfileComposition
    const summaryWins = batch?.summary?.winsByProfileComposition
    const winsByComposition = summaryWins && Object.keys(summaryWins).length > 0
      ? summaryWins
      : legacyAnalytics.winsByProfileComposition
    return Object.entries(matchCounts)
      .sort((left, right) => right[1] - left[1])
      .slice(0, 8)
      .map(([name, matches]) => {
        const wins = winsByComposition[name] ?? {}
        const resolvedWins = Object.values(wins).reduce((sum, value) => sum + value, 0)
        return {
          name,
          matches,
          AGGRESSIVE: (wins.AGGRESSIVE ?? 0) / matches * 100,
          DEFENSIVE: (wins.DEFENSIVE ?? 0) / matches * 100,
          EXPLORATORY: (wins.EXPLORATORY ?? 0) / matches * 100,
          MIRARI_RUNNER: (wins.MIRARI_RUNNER ?? 0) / matches * 100,
          NO_WIN: (matches - resolvedWins) / matches * 100,
        }
      })
  }, [batch, legacyAnalytics])
  const chartColors = ['#e3bd78', '#3987e5', '#199e70', '#e66767', '#9b79d0', '#d8a657']
  return (
    <section className={`${pageStyles.panel} ${styles.simulations}`} aria-labelledby="otaria-simulations">
      <div className={styles.simulationHeading}>
        <div>
          <p className={styles.eyebrow}>{t('otaria.simulationLab')}</p>
          <h2 id="otaria-simulations">{t('otaria.simulationResults')}</h2>
        </div>
        {batches.length > 0 && <label className={styles.batchSelect}>
          {t('otaria.simulationBatch')}
          <select className={pageStyles.input} value={selectedBatch ?? ''} onChange={(event) => setSelectedBatch(event.target.value)}>
            {batches.map((candidate) => <option key={candidate.batchId} value={candidate.batchId}>
              {formatBatchOption(candidate, t)}
            </option>)}
          </select>
        </label>}
      </div>
      {loading && <p className={pageStyles.muted} role="status">{t('otaria.loadingSimulationResults')}</p>}
      {!loading && available === false && <p role="alert" className={styles.error}>{t('otaria.simulationLabUnavailable')}</p>}
      {!loading && error && <p role="alert" className={styles.error}>{error}</p>}
      {!loading && !error && batches.length === 0 && <p className={pageStyles.muted}>{t('otaria.noSimulationResults')}</p>}
      {batch?.summary && <div className={styles.simulationStats}>
        <div><strong>{batch.summary.completedMatches}</strong><span>{t('otaria.completedMatches')}</span></div>
        <div><strong>{batch.summary.botVictories}</strong><span>{t('otaria.botVictories')}</span></div>
        <div><strong>{batch.summary.draws}</strong><span>{t('otaria.draws')}</span></div>
        <div><strong>{batch.summary.failedMatches}</strong><span>{t('otaria.failedMatches')}</span></div>
        <div><strong>{Math.round(batch.summary.botVictoryRate * 100)}%</strong><span>{t('otaria.victoryRate')}</span></div>
      </div>}
      {batch?.summary?.deckOutStatistics && <div className={styles.simulationStats}>
        <div><strong>{batch.summary.deckOutStatistics.count}</strong><span>{t('otaria.deckOutLosses')}</span></div>
        <div><strong>{batch.summary.deckOutStatistics.averageReserveCount?.toFixed(1) ?? 'N/A'}</strong><span>{t('otaria.averageReserveAtDeckOut')}</span></div>
        <div><strong>{batch.summary.deckOutStatistics.zeroReserveCount}</strong><span>{t('otaria.zeroReserveDeckOuts')}</span></div>
        <div><strong>{batch.summary.deckOutStatistics.nonZeroReserveCount}</strong><span>{t('otaria.reserveAvailableDeckOuts')}</span></div>
        <div><strong>{batch.summary.deckOutStatistics.minReserveCount ?? 'N/A'}–{batch.summary.deckOutStatistics.maxReserveCount ?? 'N/A'}</strong><span>{t('otaria.reserveDeckOutRange')}</span></div>
      </div>}
      {batch?.summary && <div className={styles.simulationStats}>
        <div>
          <strong>{batch.summary.matches === 0
            ? 'N/A'
            : `${Math.round(batch.summary.completedMatches / batch.summary.matches * 100)}%`}</strong>
          <span>{t('otaria.completionRate')}</span>
        </div>
        <div>
          <strong>{batch.durationSeconds && batch.durationSeconds > 0
            ? (batch.summary.matches * 3600 / batch.durationSeconds).toFixed(1)
            : 'N/A'}</strong>
          <span>{t('otaria.matchesPerHour')}</span>
        </div>
        <div>
          <strong>{batch.summary.victoriousMatches.turnsPerMatch.median?.toFixed(0) ?? 'N/A'}</strong>
          <span>{t('otaria.medianWinningTurns')}</span>
        </div>
        <div>
          <strong>{batch.summary.victoriousMatches.actionsPerMatch.median?.toFixed(0) ?? 'N/A'}</strong>
          <span>{t('otaria.medianWinningActions')}</span>
        </div>
        <div>
          <strong>{batch.summary.allMatches.actionsPerMatch.median?.toFixed(0) ?? 'N/A'}</strong>
          <span>{t('otaria.medianActionsAllMatches')}</span>
        </div>
      </div>}
      {batch && <div className={styles.batchTiming}>
        <span><strong>{t('otaria.startedAt')}</strong> {formatSimulationTime(batch.startedAt)}</span>
        <span><strong>{t('otaria.finishedAt')}</strong> {formatSimulationTime(batch.finishedAt)}</span>
        <span><strong>{t('otaria.duration')}</strong> {formatSimulationDuration(batch.durationSeconds)}</span>
      </div>}
      {batch && matches.length > 0 && <div className={styles.visualizations}>
        <article className={styles.chartCard}>
          <div className={styles.chartHeading}>
            <h3>{t('otaria.batchCompletionQuality')}</h3>
            <button type="button" onClick={() => exportChart(
              statusChartRef.current, 'otaria-batch-completion.png',
              t('otaria.batchCompletionQuality'), exportContext,
              { kind: 'pie', data: statusData.map((item) => ({ name: item.name, value: item.count })) },
            )}>
              {t('otaria.exportPng')}
            </button>
          </div>
          <div className={styles.chart} ref={statusChartRef}>
            <ResponsiveContainer width="100%" height={220}>
              <PieChart>
                <Pie data={statusData} dataKey="count" nameKey="name" cx="50%" cy="48%" outerRadius={74} label>
                  {statusData.map((entry, index) =>
                    <Cell key={entry.name} fill={chartColors[index % chartColors.length] ?? '#e3bd78'} />,
                  )}
                </Pie>
                <Tooltip />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </article>
        <article className={styles.chartCard}>
          <div className={styles.chartHeading}>
            <h3>{t('otaria.turnsVsActions')}</h3>
            <button type="button" onClick={() => exportChart(
              efficiencyChartRef.current, 'otaria-turns-vs-actions.png',
              t('otaria.turnsVsActions'), exportContext,
              {
                kind: 'scatter',
                data: visibleEfficiencyData.map((item) => ({
                  name: item.matchId,
                  value: item.actions,
                  secondary: item.turns,
                  label: item.status,
                })),
              },
            )}>
              {t('otaria.exportPng')}
            </button>
          </div>
          <label className={styles.chartToggle}>
            <input
              type="checkbox"
              checked={completedMatchesOnly}
              onChange={(event) => setCompletedMatchesOnly(event.target.checked)}
            />
            {t('otaria.completedMatchesOnly')}
          </label>
          <div className={styles.chart} ref={efficiencyChartRef}>
            <ResponsiveContainer width="100%" height={220}>
              <ScatterChart margin={{ top: 8, right: 18, bottom: 8, left: 8 }}>
                <CartesianGrid stroke="#303646" strokeDasharray="3 3" />
                <XAxis type="number" dataKey="turns" name={t('otaria.turns')} stroke="#bbc3d2" />
                <YAxis type="number" dataKey="actions" name={t('otaria.actions')} stroke="#bbc3d2" />
                <Tooltip cursor={{ strokeDasharray: '3 3' }} />
                <Legend />
                {[
                  { status: 'COMPLETED', color: '#199e70' },
                  { status: 'FAILED', color: '#e66767' },
                  { status: 'TRUNCATED', color: '#e3bd78' },
                ].map(({ status, color }) =>
                  <Scatter
                    key={status}
                    name={status}
                    data={visibleEfficiencyData.filter((item) => item.status === status)}
                    fill={color}
                  />,
                )}
              </ScatterChart>
            </ResponsiveContainer>
          </div>
        </article>
        <article className={styles.chartCard}>
          <div className={styles.chartHeading}>
            <h3>{t('otaria.turnHistogram')}</h3>
            <button type="button" onClick={() => exportChart(
              turnsChartRef.current, 'otaria-turns.png', t('otaria.turnHistogram'), exportContext,
              { kind: 'bar', data: turnHistogram.map((item) => ({ name: item.range, value: item.count })) },
            )}>
              {t('otaria.exportPng')}
            </button>
          </div>
          <div className={styles.chart} ref={turnsChartRef}>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={turnHistogram} margin={{ top: 8, right: 12, bottom: 8, left: 0 }}>
                <CartesianGrid stroke="#303646" strokeDasharray="3 3" />
                <XAxis dataKey="range" stroke="#bbc3d2" />
                <YAxis allowDecimals={false} stroke="#bbc3d2" />
                <Tooltip />
                <Bar dataKey="count" name={t('otaria.matchesLegend')} fill="#e3bd78" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </article>
        <article className={styles.chartCard}>
          <div className={styles.chartHeading}>
            <h3>{t('otaria.resourceChangesByMatch')}</h3>
            <button type="button" onClick={() => exportChart(
              resourcesChartRef.current, 'otaria-resource-changes.png',
              t('otaria.resourceChangesByMatch'), exportContext,
              { kind: 'line', data: resourceChanges.map((item) => ({ name: String(item.match), value: item.changes })) },
            )}>
              {t('otaria.exportPng')}
            </button>
          </div>
          <div className={styles.chart} ref={resourcesChartRef}>
            <ResponsiveContainer width="100%" height={220}>
              <LineChart data={resourceChanges} margin={{ top: 8, right: 12, bottom: 8, left: 0 }}>
                <CartesianGrid stroke="#303646" strokeDasharray="3 3" />
                <XAxis dataKey="match" stroke="#bbc3d2" />
                <YAxis allowDecimals={false} stroke="#bbc3d2" />
                <Tooltip />
                <Line type="monotone" dataKey="changes" name={t('otaria.resourceChanges')} stroke="#3987e5" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </article>
        <article className={styles.chartCard}>
          <div className={styles.chartHeading}>
            <h3>{t('otaria.victoryReasons')}</h3>
            <button type="button" onClick={() => exportChart(
              victoriesChartRef.current, 'otaria-victory-reasons.png',
              t('otaria.victoryReasons'), exportContext,
              { kind: 'pie', data: victoryReasonData.map((item) => ({ name: item.name, value: item.count, label: `${item.name}: ${item.count}` })) },
            )}>
              {t('otaria.exportPng')}
            </button>
          </div>
          <div className={styles.chart} ref={victoriesChartRef}>
            {victoryReasonData.length > 0 ? <ResponsiveContainer width="100%" height={220}>
              <PieChart>
                <Pie data={victoryReasonData} dataKey="count" nameKey="name" cx="50%" cy="50%" outerRadius={78} label>
                  {victoryReasonData.map((entry, index) =>
                    <Cell key={entry.name} fill={chartColors[index % chartColors.length] ?? '#e3bd78'} />,
                  )}
                </Pie>
                <Tooltip />
                <Legend verticalAlign="bottom" height={36} />
              </PieChart>
            </ResponsiveContainer> : <p className={styles.chartEmpty}>{t('otaria.noVictoryReasons')}</p>}
          </div>
        </article>
        <article className={styles.chartCard}>
          <div className={styles.chartHeading}>
            <h3>{t('otaria.resourceFieldChanges')}</h3>
            <button type="button" onClick={() => exportChart(
              resourceFieldsChartRef.current, 'otaria-resource-fields.png',
              t('otaria.resourceFieldChanges'), exportContext,
              { kind: 'bar', data: resourceFieldData.map((item) => ({ name: item.name, value: item.count })) },
            )}>
              {t('otaria.exportPng')}
            </button>
          </div>
          <div className={styles.chart} ref={resourceFieldsChartRef}>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={resourceFieldData} layout="vertical" margin={{ top: 8, right: 18, bottom: 8, left: 8 }}>
                <CartesianGrid stroke="#303646" strokeDasharray="3 3" />
                <XAxis type="number" allowDecimals={false} stroke="#bbc3d2" />
                <YAxis type="category" dataKey="name" width={92} tick={{ fill: '#bbc3d2' }} stroke="#303646" />
                <Tooltip />
                <Bar dataKey="count" name={t('otaria.changes')} fill="#3987e5" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </article>
        <article className={styles.chartCard}>
          <div className={styles.chartHeading}>
            <h3>{t('otaria.observedCampaignDecisions')}</h3>
            <button type="button" onClick={() => exportChart(
              decisionsChartRef.current, 'otaria-campaign-decisions.png',
              t('otaria.observedCampaignDecisions'), exportContext,
              { kind: 'bar', data: decisionData.map((item) => ({ name: item.name, value: item.count })) },
            )}>
              {t('otaria.exportPng')}
            </button>
          </div>
          <div
            className={styles.chart}
            ref={decisionsChartRef}
            style={{ height: Math.max(220, decisionData.length * 38) }}
          >
            {decisionData.length > 0 ? <ResponsiveContainer width="100%" height="100%">
              <BarChart data={decisionData} layout="vertical" margin={{ top: 8, right: 18, bottom: 8, left: 10 }}>
                <CartesianGrid stroke="#303646" strokeDasharray="3 3" />
                <XAxis type="number" allowDecimals={false} stroke="#bbc3d2" />
                <YAxis type="category" dataKey="name" width={170} tick={{ fill: '#bbc3d2', fontSize: 11 }} stroke="#303646" />
                <Tooltip />
                <Bar dataKey="count" name={t('otaria.observations')} fill="#9b79d0" />
              </BarChart>
            </ResponsiveContainer> : <p className={styles.chartEmpty}>{t('otaria.noDecisionData')}</p>}
          </div>
        </article>
        <article className={styles.chartCard}>
          <div className={styles.chartHeading}>
            <h3>{t('otaria.deathReasons')}</h3>
            <button type="button" onClick={() => exportChart(
              deathsChartRef.current, 'otaria-deaths.png', t('otaria.deathReasons'), exportContext,
              { kind: 'pie', data: deathData.map((item) => ({ name: item.name, value: item.count, label: `${item.name}: ${item.count}` })) },
            )}>
              {t('otaria.exportPng')}
            </button>
          </div>
          <div className={styles.chart} ref={deathsChartRef}>
            {deathData.length > 0 ? <ResponsiveContainer width="100%" height={220}>
              <PieChart>
                <Pie data={deathData} dataKey="count" nameKey="name" cx="50%" cy="50%" outerRadius={78} label>
                  {deathData.map((entry, index) =>
                    <Cell key={entry.name} fill={chartColors[index % chartColors.length] ?? '#e3bd78'} />,
                  )}
                </Pie>
                <Tooltip />
                <Legend verticalAlign="bottom" height={36} />
              </PieChart>
            </ResponsiveContainer> : <p className={styles.chartEmpty}>{t('otaria.noDeathReasons')}</p>}
          </div>
        </article>
        <article className={styles.chartCard}>
          <div className={styles.chartHeading}>
            <h3>{t('otaria.actionDistribution')}</h3>
            <button type="button" onClick={() => exportChart(
              actionsChartRef.current, 'otaria-actions.png', t('otaria.actionDistribution'), exportContext,
              { kind: 'bar', data: actionData.map((item) => ({ name: item.name, value: item.count })) },
            )}>
              {t('otaria.exportPng')}
            </button>
          </div>
          <div className={styles.chart} ref={actionsChartRef} style={{ height: actionChartHeight }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={actionData} layout="vertical" margin={{ top: 8, right: 18, bottom: 8, left: 10 }}>
                <CartesianGrid stroke="#303646" strokeDasharray="3 3" />
                <XAxis type="number" allowDecimals={false} stroke="#bbc3d2" />
                <YAxis type="category" dataKey="name" width={180} tick={{ fill: '#bbc3d2', fontSize: 13 }} stroke="#303646" />
                <Tooltip />
                <Bar dataKey="count" name={t('otaria.actions')} fill="#199e70" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </article>
        <article className={styles.chartCard}>
          <div className={styles.chartHeading}>
            <h3>{t('otaria.campaignActionMix')}</h3>
            <button type="button" onClick={() => exportChart(
              campaignActionsChartRef.current, 'otaria-campaign-actions.png',
              t('otaria.campaignActionMix'), exportContext,
              {
                kind: 'bar',
                data: campaignActionData.flatMap((profile) =>
                  ['MOVE', 'EXPLORE', 'PREPARE', 'COMBAT'].map((action) => ({
                    name: `${profile.name} · ${action}`,
                    value: Number(profile[action as keyof typeof profile]),
                  })),
                ),
              },
            )}>
              {t('otaria.exportPng')}
            </button>
          </div>
          <div className={styles.chart} ref={campaignActionsChartRef}>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={campaignActionData} margin={{ top: 8, right: 18, bottom: 8, left: 0 }}>
                <CartesianGrid stroke="#303646" strokeDasharray="3 3" />
                <XAxis dataKey="name" interval={0} tick={{ fill: '#bbc3d2', fontSize: 10 }} stroke="#303646" />
                <YAxis allowDecimals={false} stroke="#bbc3d2" />
                <Tooltip />
                <Legend />
                <Bar dataKey="MOVE" stackId="actions" fill="#3987e5" />
                <Bar dataKey="EXPLORE" stackId="actions" fill="#199e70" />
                <Bar dataKey="PREPARE" stackId="actions" fill="#e3bd78" />
                <Bar dataKey="COMBAT" stackId="actions" fill="#e66767" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </article>
        <article className={styles.chartCard}>
          <div className={styles.chartHeading}>
            <h3>{t('otaria.profileWinRates')}</h3>
            <button type="button" onClick={() => exportChart(
              profilesChartRef.current, 'otaria-profile-win-rates.png',
              t('otaria.profileWinRates'), exportContext,
              {
                kind: 'bar',
                data: profileData
                  .filter((item) => item.appearances > 0)
                  .map((item) => ({
                    name: item.name,
                    value: item.winRate,
                    label: `${item.name}: ${formatSimulationPercent(item.winRate)} (${item.wins}/${item.appearances})`,
                  })),
              },
            )}>
              {t('otaria.exportPng')}
            </button>
          </div>
          <div className={styles.chart} ref={profilesChartRef}>
            {profileData.some((profile) => profile.appearances > 0) ? <ResponsiveContainer width="100%" height={220}>
              <BarChart
                data={profileData.filter((profile) => profile.appearances > 0)}
                layout="vertical"
                margin={{ top: 8, right: 24, bottom: 8, left: 10 }}
              >
                <CartesianGrid stroke="#303646" strokeDasharray="3 3" />
                <XAxis type="number" domain={[0, 100]} tickFormatter={formatSimulationPercent} stroke="#bbc3d2" />
                <YAxis type="category" dataKey="name" width={118} tick={{ fill: '#bbc3d2', fontSize: 12 }} stroke="#303646" />
                <Tooltip formatter={(value, _name, item) => [
                  `${formatSimulationPercent(value)} (${item.payload.wins}/${item.payload.appearances})`,
                  t('otaria.winRate'),
                ]} />
                <Bar dataKey="winRate" fill="#e3bd78" />
              </BarChart>
            </ResponsiveContainer> : <p className={styles.chartEmpty}>{t('otaria.noProfileData')}</p>}
          </div>
        </article>
        <article className={styles.chartCard}>
          <div className={styles.chartHeading}>
            <h3>{t('otaria.winnersByProfileComposition')}</h3>
            <button type="button" onClick={() => exportChart(
              compositionsChartRef.current, 'otaria-profile-compositions.png',
              t('otaria.winnersByProfileComposition'), exportContext,
              {
                kind: 'bar',
                data: compositionData.flatMap((composition) =>
                  ['AGGRESSIVE', 'DEFENSIVE', 'EXPLORATORY', 'MIRARI_RUNNER', 'NO_WIN'].map((profile) => ({
                    name: `${composition.name} · ${profile}`,
                    value: Number(composition[profile as keyof typeof composition]),
                  })),
                ),
              },
            )}>
              {t('otaria.exportPng')}
            </button>
          </div>
          <p className={styles.chartNote}>{t('otaria.profileCompositionExplanation')}</p>
          <div
            className={styles.chart}
            ref={compositionsChartRef}
            style={{ height: Math.max(240, compositionData.length * 46) }}
          >
            {compositionData.length > 0 ? <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={compositionData}
                layout="vertical"
                margin={{ top: 8, right: 24, bottom: 8, left: 10 }}
              >
                <CartesianGrid stroke="#303646" strokeDasharray="3 3" />
                <XAxis type="number" domain={[0, 100]} tickFormatter={formatSimulationPercent} stroke="#bbc3d2" />
                <YAxis type="category" dataKey="name" width={220} tick={{ fill: '#bbc3d2', fontSize: 10 }} stroke="#303646" />
                <Tooltip formatter={(value) => formatSimulationPercent(value)} />
                <Legend />
                <Bar dataKey="AGGRESSIVE" stackId="winners" fill="#e66767" />
                <Bar dataKey="DEFENSIVE" stackId="winners" fill="#3987e5" />
                <Bar dataKey="EXPLORATORY" stackId="winners" fill="#199e70" />
                <Bar dataKey="MIRARI_RUNNER" stackId="winners" fill="#e3bd78" />
                <Bar dataKey="NO_WIN" stackId="winners" fill="#697386" />
              </BarChart>
            </ResponsiveContainer> : <p className={styles.chartEmpty}>{t('otaria.noProfileCompositionData')}</p>}
          </div>
        </article>
        <article className={`${styles.chartCard} ${styles.fillChartCard}`}>
          <div className={styles.chartHeading}>
            <h3>{t('otaria.startingLocationWinRates')}</h3>
            <button type="button" onClick={() => exportChart(
              locationsChartRef.current, 'otaria-starting-locations.png',
              t('otaria.startingLocationWinRates'), exportContext,
              { kind: 'bar', data: locationData.map((item) => ({
                name: item.name,
                value: item.winRate,
                label: `${item.name}: ${formatSimulationPercent(item.winRate)} (${item.wins}/${item.appearances})`,
              })) },
            )}>
              {t('otaria.exportPng')}
            </button>
          </div>
          <div className={styles.fillChart} ref={locationsChartRef}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={locationData} layout="vertical" margin={{ top: 8, right: 24, bottom: 8, left: 8 }}>
                <CartesianGrid stroke="#303646" strokeDasharray="3 3" />
                <XAxis type="number" domain={[0, 100]} tickFormatter={formatSimulationPercent} stroke="#bbc3d2" />
                <YAxis type="category" dataKey="name" width={130} tick={{ fill: '#bbc3d2', fontSize: 11 }} stroke="#303646" />
                <Tooltip formatter={(value, _name, item) => [
                  `${formatSimulationPercent(value)} (${item.payload.wins}/${item.payload.appearances})`,
                  t('otaria.winRate'),
                ]} />
                <Bar dataKey="winRate" fill="#199e70" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </article>
        <article className={styles.chartCard}>
          <div className={styles.chartHeading}>
            <h3>{t('otaria.startingBoosterWinRates')}</h3>
            <button type="button" onClick={() => exportChart(
              boostersChartRef.current, 'otaria-starting-boosters.png',
              t('otaria.startingBoosterWinRates'), exportContext,
              { kind: 'bar', data: boosterData.map((item) => ({
                name: item.name,
                value: item.winRate,
                label: `${item.name}: ${formatSimulationPercent(item.winRate)} (${item.wins}/${item.appearances})`,
              })) },
            )}>
              {t('otaria.exportPng')}
            </button>
          </div>
          <p className={styles.chartNote}>{t('otaria.topSampledBoosters')}</p>
          <div className={styles.chart} ref={boostersChartRef} style={{ height: Math.max(220, boosterData.length * 38) }}>
            {boosterData.length > 0 ? <ResponsiveContainer width="100%" height="100%">
              <BarChart data={boosterData} layout="vertical" margin={{ top: 8, right: 24, bottom: 8, left: 10 }}>
                <CartesianGrid stroke="#303646" strokeDasharray="3 3" />
                <XAxis type="number" domain={[0, 100]} tickFormatter={formatSimulationPercent} stroke="#bbc3d2" />
                <YAxis type="category" dataKey="name" width={150} tick={{ fill: '#bbc3d2', fontSize: 11 }} stroke="#303646" />
                <Tooltip formatter={(value, _name, item) => [
                  `${formatSimulationPercent(value)} (${item.payload.wins}/${item.payload.appearances})`,
                  t('otaria.winRate'),
                ]} />
                <Bar dataKey="winRate" fill="#3987e5" />
              </BarChart>
            </ResponsiveContainer> : <p className={styles.chartEmpty}>{t('otaria.noStartingBoosterData')}</p>}
          </div>
        </article>
      </div>}
      {matches.length > 0 && <div className={styles.matchBrowser}>
        <div className={styles.matchList}>
          <h3>{t('otaria.matches', { count: matches.length })}</h3>
          <div className={styles.matchRows}>
            {matches.map((match) => <button
              type="button"
              key={match.matchId}
              className={styles.matchRow}
              aria-pressed={selectedMatch?.metadata.matchId === match.matchId}
              onClick={() => void openMatch(match.matchId)}
            >
              <span className={`${styles.statusDot} ${styles[match.status.toLowerCase()]}`} aria-hidden />
              <span>
                <strong>{match.matchId.split('-').slice(-1)[0]}</strong>
                <small>{match.totalTurns} {t('otaria.turns')} · {match.totalActions} {t('otaria.actions')} · {match.reason.replaceAll('_', ' ')}</small>
              </span>
              <span className={styles.matchStatus}>{match.status}</span>
            </button>)}
          </div>
        </div>
        {selectedMatch ? <MatchTimeline match={selectedMatch} /> : <p className={styles.timelinePlaceholder}>{t('otaria.selectMatch')}</p>}
      </div>}
    </section>
  )
}

export function MatchTimeline({ match }: { match: OtariaSimulationMatch }) {
  const { t } = useTranslation()
  const [page, setPage] = useState(0)
  const [decisionsOnly, setDecisionsOnly] = useState(false)
  const turns = decisionsOnly
    ? match.turns.filter((turn) => turn.steps.some((step) => step.decisions.length > 0))
    : match.turns
  const pageSize = 10
  const pageCount = Math.max(1, Math.ceil(turns.length / pageSize))
  const safePage = Math.min(page, pageCount - 1)
  const visibleTurns = turns.slice(safePage * pageSize, (safePage + 1) * pageSize)
  const seatLabel = (playerId: string) => {
    const seatIndex = match.metadata.seats.findIndex((seat) => seat.playerId === playerId)
    return seatIndex >= 0 ? `${t('otaria.seatShort', { number: seatIndex + 1 })} · ${playerId}` : playerId
  }
  return (
    <div className={styles.timeline}>
      <header className={styles.matchHeader}>
        <div>
          <p className={styles.eyebrow}>{t('otaria.match')}</p>
          <h3>{match.metadata.matchId}</h3>
        </div>
        <span className={`${styles.outcome} ${styles[match.outcome.status.toLowerCase()]}`}>{match.outcome.status}</span>
      </header>
      <div className={styles.matchFacts}>
        <span><strong>{t('otaria.seed')}</strong> {match.metadata.seed}</span>
        <span><strong>{t('otaria.players')}</strong> {match.metadata.playerCount}</span>
        <span><strong>{t('otaria.reason')}</strong> {match.outcome.reason}</span>
        {match.metadata.seats.map((seat, index) => <span key={seat.playerId}>
          <strong>{t('otaria.seatProfile', { seat: index + 1 })}</strong>{' '}
          {seatCampaignProfile(match, seat) ?? t('otaria.profileUnknown')}
        </span>)}
      </div>
        {(match.deckOutLosses?.length ?? 0) > 0 && <div className={styles.deckOutList}>
          <h4>{t('otaria.deckOutReserveLosses')}</h4>
          {(match.deckOutLosses ?? []).map((loss) => <p key={`${loss.playerId}-${loss.turnNumber}`}>
            <strong>{loss.playerId}</strong> · Seat {loss.seatIndex} · {loss.controllerType}
            {loss.campaignProfile ? ` · ${loss.campaignProfile}` : ''}
            {' '}· Turn {loss.turnNumber} · {t('otaria.reserveCards', { count: loss.reserveCount })}
          </p>)}
        </div>}
      {match.failure && <p className={styles.failure}><strong>{match.failure.type}</strong>: {match.failure.message}</p>}
      <div className={styles.turnToolbar}>
        <button type="button" className={styles.filterButton} aria-pressed={decisionsOnly}
          onClick={() => { setDecisionsOnly((value) => !value); setPage(0) }}>
          {t('otaria.turnFilterDecisions')}
        </button>
        <div className={styles.pagination}>
          <button type="button" disabled={safePage === 0} onClick={() => setPage(safePage - 1)}>←</button>
          <span>{t('otaria.turnRange', {
            start: turns.length === 0 ? 0 : safePage * pageSize + 1,
            end: Math.min((safePage + 1) * pageSize, turns.length),
            total: turns.length,
          })}</span>
          <button type="button" disabled={safePage >= pageCount - 1} onClick={() => setPage(safePage + 1)}>→</button>
        </div>
      </div>
      {visibleTurns.length === 0
        ? <p className={styles.timelinePlaceholder}>{t('otaria.noMatchingTurns')}</p>
        : <div className={styles.turns}>
          {visibleTurns.map((turn, turnIndex) => (
            <details className={styles.turn} key={`${turn.turnNumber}-${turn.activePlayerId}`} open={safePage === 0 && turnIndex === 0}>
              <summary>
                <span className={styles.turnNumber}>{turn.turnNumber}</span>
                <span className={styles.turnSummary}>
                  <strong>{t('otaria.turn')} · {seatLabel(turn.activePlayerId)}</strong>
                  <small>{turn.steps.length} {t('otaria.actions')}</small>
                </span>
                <span className={styles.turnChosen}>
                  {turn.chosenActions.map((choice, index) => <span key={index}>{actionName(choice.action)}</span>)}
                </span>
              </summary>
              <div className={styles.turnSteps}>
                {turn.steps.map((step) => {
                  const detail = actionDetails(step.action)
                  const changed = step.changes.filter((change) =>
                    JSON.stringify(change.before) !== JSON.stringify(change.after))
                  return (
                    <article className={styles.step} key={step.sequence}>
                      <div className={styles.stepSequence}>#{step.sequence}</div>
                      <div className={styles.stepBody}>
                        <div className={styles.stepTitle}>
                          <strong>{actionName(step.action)}</strong>
                          <span>{seatLabel(step.actorId)}</span>
                        </div>
                        {detail.length > 0 && <div className={styles.actionDetails}>
                          {detail.map((entry) => <code key={entry}>{entry}</code>)}
                        </div>}
                        {step.decisions.length > 0 && <div className={styles.decisionFlags}>
                          {step.decisions.map((decision, index) => <span key={`${decision.type}-${index}`}>
                            {decision.type}{decision.detail ? ` · ${decision.detail}` : ''}
                          </span>)}
                        </div>}
                        {changed.length > 0 && <div className={styles.resourceChanges}>
                          {changed.map((change) => {
                            const deltas = resourceDelta(change.before, change.after)
                            return deltas.length > 0
                              ? <span key={change.playerId}><strong>{seatLabel(change.playerId)}</strong>: {deltas.join(' · ')}</span>
                              : null
                          })}
                        </div>}
                      </div>
                    </article>
                  )
                })}
              </div>
            </details>
          ))}
        </div>}
    </div>
  )
}

export function OtariaSimulationPage() {
  const { t } = useTranslation()
  return (
    <DevPage
      section={t('otaria.playtest')}
      title={t('otaria.simulationResults')}
      subtitle={t('otaria.simulationLab')}
      dev
      width="full"
    >
      <OtariaSimulationResults />
    </DevPage>
  )
}

export function OtariaPlaytestPage() {
  const { t } = useTranslation()
  const [options, setOptions] = useState<OtariaPlaytestOptions | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [starting, setStarting] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const launching = useRef(false)
  const redirected = useRef(false)
  const [name, setName] = useState(() => localStorage.getItem('argentum-player-name') || 'Explorer')
  const [opponents, setOpponents] = useState(2)
  const [hostSeat, setHostSeat] = useState(0)
  const [color, setColor] = useState<StartingColor | null>(null)
  const [boosterId, setBoosterId] = useState('')
  const [fullAi, setFullAi] = useState(false)
  const [aiThinkingDelayMs, setAiThinkingDelayMs] = useState(DEFAULT_AI_ACTION_DELAY_MS)
  const [campaignProfiles, setCampaignProfiles] = useState<Record<number, CampaignProfile>>({})
  const [online, setOnline] = useState(() => new URLSearchParams(window.location.search).has('lobby'))
  const [lobby, setLobby] = useState<OtariaLobby | null>(null)
  const [inviteLobbyId, setInviteLobbyId] = useState(() =>
    new URLSearchParams(window.location.search).get('lobby') || '',
  )
  const [invitePreview, setInvitePreview] = useState<OtariaLobby | null>(null)
  const [inviteSeat, setInviteSeat] = useState<number | null>(null)

  useEffect(() => {
    setCampaignProfiles((previous) => {
      const next: Record<number, CampaignProfile> = {}
      const profiles: CampaignProfile[] = ['AGGRESSIVE', 'DEFENSIVE', 'EXPLORATORY', 'MIRARI_RUNNER']
      const aiSeats = Array.from({ length: opponents + 1 }, (_, seat) => seat)
        .filter((seat) => fullAi || (online ? seat !== hostSeat : seat !== 0))
      aiSeats.forEach((seat, index) => {
        next[seat] = previous[seat] ?? profiles[index % profiles.length] ?? 'AGGRESSIVE'
      })
      return next
    })
  }, [opponents, fullAi, online, hostSeat])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    void (async () => {
      try {
        const response = await fetch(API, { signal: controller.signal })
        const data = await readOtariaResponse(response) as OtariaPlaytestOptions
        if (!controller.signal.aborted) setOptions(data)
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : t('otaria.couldNotLoadOtaria'))
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    })()
    return () => controller.abort()
  }, [attempt])

  useEffect(() => {
    if (!inviteLobbyId || lobby) return
    const controller = new AbortController()
    const memberToken = sessionStorage.getItem(`otaria-lobby-${inviteLobbyId}`)
    const memberQuery = memberToken ? `?memberToken=${encodeURIComponent(memberToken)}` : ''
    void fetch(`${API}/lobbies/${encodeURIComponent(inviteLobbyId)}${memberQuery}`, { signal: controller.signal })
      .then(readOtariaResponse)
      .then((data) => {
        if (!controller.signal.aborted) {
          const room = data as OtariaLobby
          if (room.memberToken) {
            setLobby(room)
            setOnline(true)
          } else {
            setInvitePreview(room)
            setInviteSeat(room.openSeats[0] ?? null)
          }
        }
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : t('otaria.couldNotLoadLobby'))
      })
    return () => controller.abort()
  }, [inviteLobbyId, lobby])

  const redirectWhenStarted = (session: OtariaLobby) => {
    if (redirected.current || !session.started || !session.gameToken) return
    redirected.current = true
    localStorage.setItem('argentum-player-name', name.trim())
    window.location.assign(`/?token=${encodeURIComponent(session.gameToken)}`)
  }

  useEffect(() => {
    if (!lobby?.memberToken) return
    const controller = new AbortController()
    const refresh = async () => {
      try {
        const response = await fetch(
          `${API}/lobbies/${encodeURIComponent(lobby.lobbyId)}?memberToken=${encodeURIComponent(lobby.memberToken!)}`,
          { signal: controller.signal },
        )
        const updated = await readOtariaResponse(response) as OtariaLobby
        if (!controller.signal.aborted) {
          setLobby(updated)
          redirectWhenStarted(updated)
        }
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : t('otaria.couldNotRefreshLobby'))
      }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), 2000)
    return () => {
      controller.abort()
      window.clearInterval(timer)
    }
  }, [lobby?.lobbyId, lobby?.memberToken])

  const start = async () => {
    if (launching.current || (!online && !options?.aiEnabled) || !name.trim()) return
    launching.current = true
    setStarting(true)
    setError(null)
    try {
      const response = await fetch(online ? `${API}/lobbies` : API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(online
          ? {
              playerName: name.trim(), tableSize: opponents + 1, seatIndex: hostSeat,
              color, boosterId: boosterId || null,
              aiCampaignProfiles: Object.fromEntries(
                Object.entries(campaignProfiles).filter(([seat]) => Number(seat) !== hostSeat),
              ),
            }
          : {
              playerName: name.trim(), aiOpponents: opponents, fullAi,
              ...(fullAi ? { aiThinkingDelayMs } : {}),
              color: fullAi ? null : color, boosterId: fullAi ? null : boosterId || null,
              campaignProfiles,
            }),
      })
      const result = await readOtariaResponse(response)
      if (online) {
        const session = result as OtariaLobby
        if (!session.memberToken) throw new Error(t('otaria.missingMembershipToken'))
        sessionStorage.setItem(`otaria-lobby-${session.lobbyId}`, session.memberToken)
        setLobby(session)
        setInvitePreview(null)
        setInviteLobbyId(session.lobbyId)
        window.history.replaceState(null, '', `/otaria?lobby=${encodeURIComponent(session.lobbyId)}`)
        launching.current = false
        setStarting(false)
        return
      }
      const session = result as ScenarioCreateResponse
      if (fullAi) {
        if (!session.sessionId || session.player1.token !== '(AI)' || session.player2.token !== '(AI)') {
          throw new Error(t('otaria.missingAllAiTable'))
        }
        window.location.assign(`/?spectate=${encodeURIComponent(session.sessionId)}`)
        return
      }
      if (!session.player1.token || session.player1.token === '(AI)') {
        throw new Error(t('otaria.missingHumanSeat'))
      }
      localStorage.setItem('argentum-player-name', name.trim())
      window.location.assign(`/?token=${encodeURIComponent(session.player1.token)}`)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('otaria.couldNotStartOtaria'))
      launching.current = false
      setStarting(false)
    }
  }

  const joinLobby = async () => {
    if (!invitePreview || inviteSeat === null || !name.trim() || launching.current) return
    launching.current = true
    setStarting(true)
    setError(null)
    try {
      const response = await fetch(`${API}/lobbies/${encodeURIComponent(invitePreview.lobbyId)}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playerName: name.trim(), seatIndex: inviteSeat, color, boosterId: boosterId || null,
        }),
      })
      const joined = await readOtariaResponse(response) as OtariaLobby
      if (!joined.memberToken) throw new Error(t('otaria.missingMembershipToken'))
      sessionStorage.setItem(`otaria-lobby-${joined.lobbyId}`, joined.memberToken)
      setLobby(joined)
      setInvitePreview(null)
      launching.current = false
      setStarting(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('otaria.couldNotJoinLobby'))
      launching.current = false
      setStarting(false)
    }
  }

  const setReady = async (ready: boolean) => {
    if (!lobby?.memberToken) return
    try {
      const response = await fetch(`${API}/lobbies/${encodeURIComponent(lobby.lobbyId)}/ready`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberToken: lobby.memberToken, ready }),
      })
      setLobby(await readOtariaResponse(response) as OtariaLobby)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('otaria.couldNotUpdateReady'))
    }
  }

  const setLobbyCampaignProfiles = async (seat: number, profile: CampaignProfile) => {
    if (!lobby?.memberToken) return
    const next = { ...(lobby.aiCampaignProfiles ?? {}), [seat]: profile }
    try {
      const response = await fetch(`${API}/lobbies/${encodeURIComponent(lobby.lobbyId)}/campaign-profiles`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberToken: lobby.memberToken, aiCampaignProfiles: next }),
      })
      setLobby(await readOtariaResponse(response) as OtariaLobby)
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('otaria.couldNotUpdateCampaignProfiles'))
    }
  }

  const startLobby = async () => {
    if (!lobby?.memberToken) return
    setStarting(true)
    try {
      const response = await fetch(`${API}/lobbies/${encodeURIComponent(lobby.lobbyId)}/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ memberToken: lobby.memberToken }),
      })
      const started = await readOtariaResponse(response) as OtariaLobby
      setLobby(started)
      redirectWhenStarted(started)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('otaria.couldNotStartLobby'))
      setStarting(false)
    }
  }

  const inviteLobby = lobby?.lobbyId ?? invitePreview?.lobbyId
  const inviteUrl = inviteLobby
    ? `${window.location.origin}/otaria?lobby=${encodeURIComponent(inviteLobby)}`
    : null

  return (
    <DevPage
      section={t('otaria.playtest')}
      title={t('otaria.pageTitle')}
      subtitle={t('otaria.pageSubtitle')}
    >
      {loading && <p role="status">{t('otaria.loading')}</p>}
      {error && <div role="alert" className={styles.error}>
        <p>{error}</p>
        {!options && <button type="button" className={pageStyles.button} onClick={() => setAttempt((value) => value + 1)}>{t('otaria.retry')}</button>}
      </div>}
      {options && <OtariaPlaytestContents
        options={options}
        name={name}
        onName={setName}
        opponents={opponents}
        onOpponents={(value) => { setOpponents(value); setHostSeat((seat) => Math.min(seat, value)) }}
        hostSeat={hostSeat}
        onHostSeat={setHostSeat}
        color={color}
        onColor={(value) => { setColor(value); setBoosterId('') }}
        boosterId={boosterId}
        onBoosterId={setBoosterId}
        fullAi={fullAi}
        onFullAi={(value) => { setFullAi(value); if (value) setOnline(false) }}
        aiThinkingDelayMs={aiThinkingDelayMs}
        onAiThinkingDelayMs={setAiThinkingDelayMs}
        campaignProfiles={campaignProfiles}
        onCampaignProfile={(seat, profile) => setCampaignProfiles((previous) => ({ ...previous, [seat]: profile }))}
        online={online}
        onOnline={(value) => { setOnline(value); if (value) setFullAi(false) }}
        starting={starting}
        onStart={() => void start()}
        lobby={lobby}
        invitePreview={invitePreview}
        inviteUrl={inviteUrl}
        inviteSeat={inviteSeat}
        onInviteSeat={setInviteSeat}
        onJoinLobby={() => void joinLobby()}
        onReady={(ready) => void setReady(ready)}
        onStartLobby={() => void startLobby()}
        onLobbyCampaignProfile={(seat, profile) => void setLobbyCampaignProfiles(seat, profile)}
      />}
    </DevPage>
  )
}

export function OtariaPlaytestContents({
  options, name, onName, opponents, onOpponents, hostSeat, onHostSeat, color, onColor, boosterId, onBoosterId,
  fullAi, onFullAi, aiThinkingDelayMs, onAiThinkingDelayMs, online, onOnline, starting, onStart, lobby, invitePreview, inviteUrl, inviteSeat,
  onInviteSeat, onJoinLobby, onReady, onStartLobby, campaignProfiles, onCampaignProfile, onLobbyCampaignProfile,
}: {
  options: OtariaPlaytestOptions
  name: string
  onName: (value: string) => void
  opponents: number
  onOpponents: (value: number) => void
  hostSeat: number
  onHostSeat: (value: number) => void
  color: StartingColor | null
  onColor: (value: StartingColor | null) => void
  boosterId: string
  onBoosterId: (value: string) => void
  fullAi: boolean
  onFullAi: (value: boolean) => void
  aiThinkingDelayMs: number
  onAiThinkingDelayMs: (value: number) => void
  online: boolean
  onOnline: (value: boolean) => void
  starting: boolean
  onStart: () => void
  lobby: OtariaLobby | null
  invitePreview: OtariaLobby | null
  inviteUrl: string | null
  inviteSeat: number | null
  onInviteSeat: (value: number | null) => void
  onJoinLobby: () => void
  onReady: (ready: boolean) => void
  onStartLobby: () => void
  campaignProfiles: Record<number, CampaignProfile>
  onCampaignProfile: (seat: number, profile: CampaignProfile) => void
  onLobbyCampaignProfile: (seat: number, profile: CampaignProfile) => void
}) {
  const { t } = useTranslation()
  const colorLabel = (value: StartingColor) => value === 'OTHER' ? t('otaria.otherColor') : t(`otaria.colorList.${COLOR_NAMES[value] as 'white' | 'blue' | 'black' | 'red' | 'green'}`)
  const availableDecks = options.decks.filter((candidate) => color === null || candidate.color === color)
  const deck = availableDecks.find((candidate) => candidate.id === boosterId)
  const validSelection = availableDecks.length > 0 && (!boosterId || !!deck)
  return (
    <div className={styles.layout}>
      <section className={`${pageStyles.panel} ${styles.setup}`} aria-labelledby="otaria-setup">
        <p className={styles.eyebrow}>{t('otaria.localPlaytest')}</p>
        <h2 id="otaria-setup">{t('otaria.setOut')}</h2>
        <p className={pageStyles.muted}>{t('otaria.boosterIntro')}</p>
        {!lobby && <fieldset className={styles.fieldset} disabled={starting}>
          <legend>{t('otaria.playMode')}</legend>
          <div className={styles.colors}>
            <button type="button" className={styles.choice} aria-pressed={!fullAi && !online} onClick={() => { onFullAi(false); onOnline(false) }}>{t('otaria.playVsAi')}</button>
            <button type="button" className={styles.choice} aria-pressed={online} onClick={() => onOnline(true)}>{t('otaria.onlineLobby')}</button>
            <button type="button" className={styles.choice} aria-pressed={fullAi} onClick={() => onFullAi(true)}>{t('otaria.fullAiFast')}</button>
          </div>
        </fieldset>}
        {!lobby && !invitePreview && online && <label className={styles.field}>
          {t('otaria.yourSeat')}
          <select className={pageStyles.input} value={hostSeat} onChange={(event) => onHostSeat(Number(event.target.value))} disabled={starting}>
            {Array.from({ length: opponents + 1 }, (_, seat) => <option key={seat} value={seat}>{t('otaria.seat', { number: seat + 1 })}</option>)}
          </select>
        </label>}
        {fullAi && <>
          <p className={pageStyles.muted}>{t('otaria.allAiDescription')}</p>
          <label className={styles.field} htmlFor="otaria-ai-action-delay">
            <span>{t('otaria.aiDelay', { milliseconds: aiThinkingDelayMs })}</span>
            <input
              id="otaria-ai-action-delay"
              className={pageStyles.input}
              type="range"
              aria-label={t('otaria.aiDelayLabel')}
              aria-describedby="otaria-ai-action-delay-description"
              min={0}
              max={5000}
              step={100}
              value={aiThinkingDelayMs}
              onChange={(event) => onAiThinkingDelayMs(Number(event.target.value))}
              disabled={starting}
            />
            <span id="otaria-ai-action-delay-description" className={pageStyles.muted}>{t('otaria.aiDelayDescription')}</span>
          </label>
        </>}
        {!lobby && <label className={styles.field}>
          {fullAi ? t('otaria.firstAiExplorer') : t('otaria.yourName')}
          <input className={pageStyles.input} value={name} onChange={(event) => onName(event.target.value)} maxLength={40} disabled={starting} />
        </label>}
        {!lobby && <fieldset className={styles.fieldset} disabled={starting}>
          <legend>{fullAi ? t('otaria.aiTableSize') : online ? t('otaria.tableSize') : t('otaria.aiOpponents')}</legend>
          <div className={styles.choices}>
            {[2, 3, 4].map((count) => <button
              type="button" key={count} aria-pressed={opponents === count}
              className={styles.choice} onClick={() => onOpponents(count)}
            >{fullAi ? count + 1 : online ? count + 1 : count} {online ? t('otaria.seats') : 'AI'} <small>{t('otaria.playersTotal', { count: count + 1 })}</small></button>)}
          </div>
        </fieldset>}
        {!lobby && <fieldset className={styles.fieldset} disabled={starting}>
          <legend>{t('otaria.aiBotRoles')}</legend>
          <div className={styles.roleGrid}>
            {Array.from({ length: opponents + 1 }, (_, seat) => seat)
              .filter((seat) => fullAi || (online ? seat !== hostSeat : seat !== 0))
              .map((seat) => <label className={styles.roleField} key={seat}>
                <span>{t('otaria.seat', { number: seat + 1 })}</span>
                <select
                  className={pageStyles.input}
                  value={campaignProfiles[seat] ?? 'AGGRESSIVE'}
                  onChange={(event) => onCampaignProfile(seat, event.target.value as CampaignProfile)}
                >
                  <option value="AGGRESSIVE">AGGRESSIVE</option>
                  <option value="DEFENSIVE">DEFENSIVE</option>
                  <option value="EXPLORATORY">EXPLORATORY</option>
                  <option value="MIRARI_RUNNER">MIRARI_RUNNER</option>
                </select>
              </label>)}
          </div>
        </fieldset>}
        {!lobby && (fullAi ? <p className={pageStyles.muted}>{t('otaria.randomColors')}</p> : <fieldset className={styles.fieldset} disabled={starting}>
          <legend>{t('otaria.startingBooster')}</legend>
          <div className={styles.colors}>
            <button type="button" className={styles.choice} aria-pressed={color === null} onClick={() => onColor(null)}>{t('otaria.anyColorRandom')}</button>
            {Object.values(Color).map((candidate) => <button
              type="button" key={candidate} className={styles.choice}
              aria-pressed={color === candidate} onClick={() => onColor(candidate)}
            ><i aria-hidden className={`ms ms-${ColorSymbols[candidate].toLowerCase()} ms-cost`} /> {colorLabel(candidate)}</button>)}
            <button type="button" className={styles.choice} aria-pressed={color === 'OTHER'} onClick={() => onColor('OTHER')}>{t('otaria.other')}</button>
          </div>
          <label className={styles.field}>
            {t('otaria.themeBooster')}
            <select className={pageStyles.input} value={boosterId} onChange={(event) => onBoosterId(event.target.value)}>
              <option value="">{t('otaria.randomBooster')}{color ? ` - ${colorLabel(color)}` : ` - ${t('otaria.anyColor')}`}</option>
              {[...new Set(availableDecks.map((candidate) => candidate.setCode))].map((setCode) =>
                <optgroup key={setCode} label={setCode === 'J22' ? t('otaria.jumpstart2022') : t('otaria.foundationsJumpstart')}>
                  {availableDecks.filter((candidate) => candidate.setCode === setCode).map((candidate) =>
                    <option key={candidate.id} value={candidate.id}>{candidate.id.split(':')[1]} - {colorLabel(candidate.color)}</option>)}
                </optgroup>)}
            </select>
          </label>
          <p className={pageStyles.muted}>{t('otaria.boostersAvailable', { count: availableDecks.length })}</p>
        </fieldset>)}
        {!lobby && <div className={styles.startingFacts}>
          <span><strong>15</strong> {t('otaria.life')}</span><span><strong>5</strong> {t('otaria.cardsInHand')}</span>
          <span><strong>2</strong> {t('otaria.landsInPlay')}</span><span>{t('otaria.noMulligan')}</span>
        </div>}
        {!options.aiEnabled && <p role="alert" className={styles.error}>
          {online
            ? t('otaria.aiDisabledOnline')
            : t('otaria.aiDisabledLocal')}
        </p>}
        {!lobby && !invitePreview && <button type="button" className={`${pageStyles.buttonPrimary} ${styles.launch}`}
          disabled={starting || (!online && !options.aiEnabled) || !name.trim() || (!fullAi && !validSelection)}
          onClick={onStart}
        >{starting ? t('otaria.preparing') : fullAi ? t('otaria.watchExplorers', { count: opponents + 1 }) : online ? t('otaria.createLobby') : t('otaria.startPlaytest', { count: opponents })}</button>}
        {lobby && <div className={styles.lobby}>
          <h3>{t('otaria.lobby', { id: lobby.lobbyId.slice(0, 8) })}</h3>
          <p>{t('otaria.shareInvite', { seats: lobby.tableSize, openSeats: lobby.aiSeatsOnStart, fillExplanation: options.aiEnabled ? t('otaria.filledByAi') : t('otaria.filledByHumans') })}</p>
          <label className={styles.field}>
            {t('otaria.inviteLink')}
            <input className={pageStyles.input} readOnly value={inviteUrl || ''} onFocus={(event) => event.currentTarget.select()} />
          </label>
          <ul className={styles.players}>
            {Array.from({ length: lobby.tableSize }, (_, seatIndex) => {
              const player = lobby.players.find((candidate) => candidate.seatIndex === seatIndex)
              return <li key={seatIndex}>
                <strong>{t('otaria.seat', { number: seatIndex + 1 })}</strong>
                <span>{player ? `${player.name}${player.you ? ` (${t('otaria.you')})` : ''}${player.host ? ` · ${t('otaria.host')}` : ''}` : t('otaria.openAiSeat')}</span>
                {player && <span>{player.ready ? t('otaria.ready') : t('otaria.notReady')}</span>}
                {!player && lobby.players.find((candidate) => candidate.you)?.host &&
                  <select
                    className={pageStyles.input}
                    aria-label={t('otaria.aiRoleForSeat', { seat: seatIndex + 1 })}
                    value={lobby.aiCampaignProfiles?.[seatIndex] ?? 'AGGRESSIVE'}
                    onChange={(event) => onLobbyCampaignProfile(
                      seatIndex,
                      event.target.value as CampaignProfile,
                    )}
                  >
                    <option value="AGGRESSIVE">AGGRESSIVE</option>
                    <option value="DEFENSIVE">DEFENSIVE</option>
                    <option value="EXPLORATORY">EXPLORATORY</option>
                    <option value="MIRARI_RUNNER">MIRARI_RUNNER</option>
                  </select>}
              </li>
            })}
          </ul>
          {!lobby.started && <div className={styles.colors}>
            <button type="button" className={styles.choice} disabled={starting}
              onClick={() => onReady(!lobby.players.find((player) => player.you)?.ready)}>
              {lobby.players.find((player) => player.you)?.ready ? t('otaria.cancelReady') : t('otaria.readyToStart')}
            </button>
            {lobby.players.find((player) => player.you)?.host &&
              <button type="button" className={styles.choice} disabled={starting || lobby.players.some((player) => !player.ready)}
                onClick={onStartLobby}>{t('otaria.startGame')}</button>}
          </div>}
          <p className={pageStyles.muted}>{t('otaria.lobbyExpires')}</p>
        </div>}
        {invitePreview && <div className={styles.lobby}>
          <h3>{t('otaria.joinLobbyTitle')}</h3>
          <p>{t('otaria.seatsOccupied', { occupied: invitePreview.players.length, total: invitePreview.tableSize, openSeats: invitePreview.aiSeatsOnStart })}</p>
          <label className={styles.field}>
            {t('otaria.chooseSeat')}
            <select className={pageStyles.input} value={inviteSeat ?? ''} onChange={(event) => onInviteSeat(event.target.value ? Number(event.target.value) : null)}>
              {invitePreview.openSeats.map((seat) => <option key={seat} value={seat}>{t('otaria.seat', { number: seat + 1 })}</option>)}
            </select>
          </label>
          <ul className={styles.players}>
            {invitePreview.players.map((player) => <li key={player.seatIndex}><strong>{t('otaria.seat', { number: player.seatIndex + 1 })}</strong><span>{player.name}{player.host ? ` · ${t('otaria.host')}` : ''}</span><span>{player.ready ? t('otaria.ready') : t('otaria.notReady')}</span></li>)}
          </ul>
          <button type="button" className={`${pageStyles.buttonPrimary} ${styles.launch}`}
            disabled={starting || inviteSeat === null || !name.trim() || !validSelection}
            onClick={onJoinLobby}>{starting ? t('otaria.joiningLobby') : t('otaria.joinLobby')}</button>
        </div>}
        {!lobby && !invitePreview && <p className={pageStyles.muted}>{t('otaria.privateTest')}</p>}
      </section>
      <div className={styles.details}>
        <section className={`${pageStyles.panel} ${styles.notice}`} aria-labelledby="otaria-limits">
          <h2 id="otaria-limits">{t('otaria.beforeYouPlay')}</h2>
          <ul>{options.limitations.map((limitation) => {
            const key = limitationKeyByText[limitation] ?? limitation
            return <li key={limitation}>{t(`otaria.limitations.${key}`, { defaultValue: limitation })}</li>
          })}</ul>
          <p>{t('otaria.inGameInstructions')}</p>
          <Link to="/help/playing#otaria-map">{t('otaria.interfaceGuide')}</Link>
          {options.missingCards.length > 0 && <details>
            <summary>{t('otaria.missingSupply', { count: options.missingCards.length })}</summary>
            <p>{options.missingCards.join(' ; ')}</p>
          </details>}
        </section>
        {!fullAi && <section className={pageStyles.panel} aria-labelledby="otaria-deck">
          <h2 id="otaria-deck">{deck ? `${deck.theme} - ${deck.setCode}` : t('otaria.surpriseBooster')}</h2>
          {deck ? <>
          <p className={pageStyles.muted}>{t('otaria.exactCards', { theme: deck.id.split(':')[1], lands: deck.startingLands.join(' + ') })}{' '}
            {deck.startingLandSource === 'SEPARATE_STOCK'
              ? t('otaria.wastesExtra')
              : t('otaria.basicsMoved')}</p>
          <br/>
          <ul className={styles.deck}>{Object.entries(deck.cards).map(([card, count]) => <li key={card}><span>{count}</span>{card}</li>)}</ul>
          </> : <p className={pageStyles.muted}>{t('otaria.serverRandomBooster', { selection: color ? t('otaria.colorBooster', { color: t(`otaria.colorList.${color}`, { defaultValue: COLOR_NAMES[color] }) }) : t('otaria.colorCategory') })}</p>}
        </section>}
      </div>
    </div>
  )
}
