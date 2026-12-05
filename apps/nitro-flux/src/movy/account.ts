import { readJson, writeJson } from '@/storage'
import type { MovyQuota } from '@/movy/api'

const BACKOFF = 'flux.movy.account-backoff.v1'
const REPLACEMENT_LOG = 'flux.movy.account-log.v1'

const USERNAME_ALPHABET = 'abcdefghijkmnopqrstuvwxyz23456789'
const PASSWORD_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%'

function randomIndex(length: number) {
  const crypto = (globalThis as { crypto?: { getRandomValues?: (values: Uint32Array) => Uint32Array } }).crypto
  if (crypto?.getRandomValues) return crypto.getRandomValues(new Uint32Array(1))[0]! % length
  return Math.floor(Math.random() * length)
}

export function generateUsername() {
  let suffix = ''
  for (let index = 0; index < 10; index += 1) suffix += USERNAME_ALPHABET[randomIndex(USERNAME_ALPHABET.length)]
  return `flux${suffix}`
}

export function generatePassword() {
  let password = ''
  for (let index = 0; index < 18; index += 1) password += PASSWORD_ALPHABET[randomIndex(PASSWORD_ALPHABET.length)]
  return password
}

export type AccountBackoff = { failures: number; until: number }

export function accountCreationBackoff(): AccountBackoff {
  const saved = readJson<Partial<AccountBackoff>>(BACKOFF, {})
  return { failures: Number(saved.failures) || 0, until: Number(saved.until) || 0 }
}

export function recordCreationFailure(retryAfterSeconds: number | null) {
  const current = accountCreationBackoff()
  const failures = current.failures + 1
  const delay = Math.min(
    6 * 60 * 60_000,
    Math.max(60_000 * 2 ** (failures - 1), (retryAfterSeconds ?? 0) * 1000),
  )
  writeJson(BACKOFF, { failures, until: Date.now() + delay })
}

export function resetAccountCreationBackoff() {
  writeJson(BACKOFF, { failures: 0, until: 0 })
}

export function quotaLabel(quota?: MovyQuota | null) {
  if (!quota) return 'Quota unknown'
  if (quota.remaining <= 0) return 'No downloads left'
  if (quota.limit <= 0) return 'Quota unavailable'
  return `${quota.remaining} of ${quota.limit} downloads left`
}

export function replacementAllowed(cap: number) {
  return readReplacementLog().length < cap
}

export function replacementsToday() {
  return readReplacementLog().length
}

export function recordReplacement() {
  const timestamps = readReplacementLog()
  timestamps.push(Date.now())
  writeJson(REPLACEMENT_LOG, timestamps)
}

function readReplacementLog(): number[] {
  const cutoff = Date.now() - 24 * 60 * 60_000
  return readJson<number[]>(REPLACEMENT_LOG, []).filter((value) => typeof value === 'number' && value >= cutoff)
}
