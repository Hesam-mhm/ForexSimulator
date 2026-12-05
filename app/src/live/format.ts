import type { DemoCloseReason } from './biquote'

export function money(value: number | null | undefined): string {
  const amount = Number(value ?? 0)
  return amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

export function signedMoney(value: number | null | undefined): string {
  const amount = Number(value ?? 0)
  const sign = amount > 0 ? '+' : amount < 0 ? '−' : ''
  return `${sign}$${money(Math.abs(amount))}`
}

export function fmtPrice(value: number | null | undefined, digits = 2): string {
  if (value == null || !Number.isFinite(value)) return '—'
  return value.toFixed(digits)
}

/** ISO timestamp → "2026-12-05 11:05:17 UTC" (feed timestamps are UTC). */
export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const parsed = Date.parse(iso)
  if (!Number.isFinite(parsed)) return '—'
  return `${new Date(parsed).toISOString().replace('T', ' ').slice(0, 19)} UTC`
}

export const REASON_LABEL: Record<DemoCloseReason, string> = {
  user: 'MANUAL',
  stop_loss: 'STOP LOSS',
  take_profit: 'TAKE PROFIT',
  stop_out: 'STOP OUT',
}
