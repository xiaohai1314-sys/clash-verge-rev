import { useSyncExternalStore } from 'react'

import type { ProxyViewV1 } from '@/types/proxy-view'

/**
 * Airport traffic accounting.
 *
 * Counts only the traffic of connections whose outbound chain passes
 * through one of the user-selected "airport" proxy groups (group members
 * are expanded to node names, so chained and global-mode connections are
 * matched too). Totals are accumulated from the global connection
 * monitor: active connections contribute per-update deltas, closed
 * connections contribute their remaining bytes exactly once.
 *
 * The counters live in localStorage so they survive restarts. Counting
 * only happens while the app runs, which is also the only time proxy
 * traffic exists.
 */

export interface AirportTrafficDay {
  up: number
  down: number
}

export interface AirportTrafficState {
  totalUp: number
  totalDown: number
  days: Record<string, AirportTrafficDay>
  /** Names of the proxy groups treated as airport groups. */
  groups: string[]
}

const STORAGE_KEY = 'clash-verge-airport-traffic-v1'

const emptyState = (): AirportTrafficState => ({
  totalUp: 0,
  totalDown: 0,
  days: {},
  groups: [],
})

const loadState = (): AirportTrafficState => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return emptyState()
    const parsed = JSON.parse(raw) as Partial<AirportTrafficState>
    return {
      totalUp: typeof parsed.totalUp === 'number' ? parsed.totalUp : 0,
      totalDown: typeof parsed.totalDown === 'number' ? parsed.totalDown : 0,
      days:
        parsed.days && typeof parsed.days === 'object' ? parsed.days : {},
      groups: Array.isArray(parsed.groups)
        ? parsed.groups.filter((g): g is string => typeof g === 'string')
        : [],
    }
  } catch {
    return emptyState()
  }
}

let state: AirportTrafficState = loadState()
const listeners = new Set<() => void>()

const emit = () => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // Storage full/unavailable: keep counting in memory.
  }
  listeners.forEach((listener) => listener())
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const getSnapshot = () => state

export const useAirportTrafficState = () =>
  useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

export const setAirportTrafficGroups = (groups: string[]) => {
  state = { ...state, groups }
  emit()
}

export const resetAirportTraffic = () => {
  state = { ...emptyState(), groups: state.groups }
  lastSeen.clear()
  processedClosed.clear()
  emit()
}

/** Local date key, e.g. 2026-11-29. */
export const airportTrafficDayKey = (date = new Date()) => {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

/**
 * Expand selected group names into the full set of names a connection
 * chain may contain: the groups themselves, nested groups, and every
 * member node name.
 */
export const expandAirportNames = (
  view: ProxyViewV1,
  selected: string[],
): Set<string> => {
  const names = new Set<string>()
  const groupsByName = new Map<string, ProxyViewV1['groups'][number]>()
  view.groups.forEach((group) => groupsByName.set(group.name, group))
  if (view.global) groupsByName.set(view.global.name, view.global)

  const visited = new Set<string>()
  const visit = (groupName: string, depth: number) => {
    if (depth > 8 || visited.has(groupName)) return
    visited.add(groupName)
    const group = groupsByName.get(groupName)
    if (!group) return
    names.add(group.name)
    group.members.forEach((member) => {
      if (member.kind === 'group') {
        visit(member.name, depth + 1)
      } else if (member.kind === 'node') {
        const node = view.records[member.recordId]
        if (node) names.add(node.name)
      }
    })
  }

  selected.forEach((name) => visit(name, 0))
  return names
}

let airportNames: Set<string> | null = null

export const setAirportTrafficNames = (names: Set<string> | null) => {
  airportNames = names
}

const isAirportConnection = (conn: IConnectionsItem) =>
  !!airportNames &&
  airportNames.size > 0 &&
  conn.chains.some((name) => airportNames!.has(name))

const lastSeen = new Map<string, { up: number; down: number }>()
const processedClosed = new Set<string>()

/**
 * Feed one snapshot from the connection monitor. Safe to call on every
 * monitor update; unchanged snapshots add zero.
 */
export const ingestAirportTraffic = (
  active: IConnectionsItem[],
  closed: IConnectionsItem[],
) => {
  let addUp = 0
  let addDown = 0

  const activeIds = new Set<string>()
  for (const conn of active) {
    activeIds.add(conn.id)
    const prev = lastSeen.get(conn.id)
    if (isAirportConnection(conn)) {
      addUp += Math.max(0, conn.upload - (prev?.up ?? 0))
      addDown += Math.max(0, conn.download - (prev?.down ?? 0))
    }
    // Track every connection, counted or not, so enabling a group later
    // never dumps a backlog of already-transferred bytes.
    lastSeen.set(conn.id, { up: conn.upload, down: conn.download })
  }

  for (const conn of closed) {
    if (processedClosed.has(conn.id)) continue
    processedClosed.add(conn.id)
    const prev = lastSeen.get(conn.id)
    if (isAirportConnection(conn)) {
      addUp += Math.max(0, conn.upload - (prev?.up ?? 0))
      addDown += Math.max(0, conn.download - (prev?.down ?? 0))
    }
    lastSeen.delete(conn.id)
  }

  // Connections that vanished without a closed entry (monitor buffer
  // rotation, core restart) keep what was already counted; drop them.
  for (const id of lastSeen.keys()) {
    if (!activeIds.has(id)) lastSeen.delete(id)
  }

  // The monitor retains at most 500 closed connections; keep the
  // processed set in the same order of magnitude.
  if (processedClosed.size > 1500) {
    const keep = [...processedClosed].slice(-750)
    processedClosed.clear()
    keep.forEach((id) => processedClosed.add(id))
  }

  if (addUp <= 0 && addDown <= 0) return

  const key = airportTrafficDayKey()
  const day = state.days[key] ?? { up: 0, down: 0 }
  state = {
    ...state,
    totalUp: state.totalUp + addUp,
    totalDown: state.totalDown + addDown,
    days: {
      ...state.days,
      [key]: { up: day.up + addUp, down: day.down + addDown },
    },
  }
  emit()
}
