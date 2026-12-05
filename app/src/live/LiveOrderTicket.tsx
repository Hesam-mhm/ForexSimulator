// Order ticket for the live section — market, limit and stop orders submitted to
// the biquote demo trading API. Sizing can be manual (lots) or risk-based, using
// the contract size the API reports for the instrument.

import { useMemo, useState } from 'react'
import type { DemoAccount, DemoInstrument, PlaceOrderBody } from './biquote'

type Props = {
  symbol: string
  bid: number
  ask: number
  instrument: DemoInstrument | null
  account: DemoAccount | null
  busy: boolean
  marketOpen: boolean
  onSubmit: (body: PlaceOrderBody) => void
}

type OrderType = 'market' | 'limit' | 'stop'

const ORDER_TYPES: { value: OrderType; label: string }[] = [
  { value: 'market', label: 'Market' },
  { value: 'limit', label: 'Limit' },
  { value: 'stop', label: 'Stop' },
]

function clampVolume(value: number, instrument: DemoInstrument | null): number {
  const min = instrument?.minVolume ?? 0.01
  const step = instrument?.volumeStep ?? 0.01
  const max = instrument?.maxVolume ?? 1000
  const clamped = Math.min(max, Math.max(min, value))
  const steps = Math.round((clamped - min) / step)
  return Number((min + steps * step).toFixed(4))
}

export default function LiveOrderTicket({
  symbol,
  bid,
  ask,
  instrument,
  account,
  busy,
  marketOpen,
  onSubmit,
}: Props) {
  const [orderType, setOrderType] = useState<OrderType>('market')
  const [volume, setVolume] = useState(0.1)
  const [price, setPrice] = useState('')
  const [useSlTp, setUseSlTp] = useState(true)
  const [sl, setSl] = useState('')
  const [tp, setTp] = useState('')
  const [riskSizing, setRiskSizing] = useState(false)
  const [riskPercent, setRiskPercent] = useState(1)

  const digits = instrument?.digits ?? 2
  const canTrade = bid > 0 && ask > 0

  const parseOptional = (value: string): number | null => {
    if (!value.trim()) return null
    const parsed = Number(value)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null
  }

  const parsedPrice = orderType === 'market' ? null : Number(price) || null
  const parsedSl = useSlTp ? parseOptional(sl) : null
  const parsedTp = useSlTp ? parseOptional(tp) : null

  const entryForSide = (side: 'buy' | 'sell') => (side === 'buy' ? ask : bid)

  const riskLot = useMemo(() => {
    if (!riskSizing || parsedSl == null || !instrument) return null
    const entry = entryForSide('buy')
    const distance = Math.abs(entry - parsedSl)
    if (!(distance > 0)) return null
    const budget = (account?.balance ?? 0) * (riskPercent / 100)
    const profitPerLot = distance * instrument.contractSize
    if (!(profitPerLot > 0)) return null
    return clampVolume(budget / profitPerLot, instrument)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [riskSizing, parsedSl, instrument, riskPercent, account?.balance, ask, bid])

  const chosenVolume = riskSizing && riskLot != null ? riskLot : volume
  const estMargin = instrument ? instrument.marginPerLot * chosenVolume : null
  const exceedsMargin =
    estMargin != null && account != null && estMargin > account.freeMargin

  const volumeInvalid =
    !Number.isFinite(chosenVolume) ||
    chosenVolume <= 0 ||
    (instrument != null && (chosenVolume < instrument.minVolume || chosenVolume > instrument.maxVolume))

  const priceMissing = orderType !== 'market' && !(parsedPrice != null && parsedPrice > 0)
  const marketBlocked = orderType === 'market' && !marketOpen
  const riskMissing = Boolean(riskSizing && riskLot == null && parsedSl != null)
  const disabled = busy || !canTrade || volumeInvalid || priceMissing || riskMissing || exceedsMargin

  const submit = (side: 'buy' | 'sell') => {
    if (disabled) return
    const body: PlaceOrderBody = {
      symbol,
      side,
      volume: Number(chosenVolume.toFixed(4)),
      type: orderType === 'market' ? undefined : orderType,
      price: orderType === 'market' ? undefined : parsedPrice ?? undefined,
      stopLoss: parsedSl,
      takeProfit: parsedTp,
      comment: 'forex-simulator live',
    }
    onSubmit(body)
  }

  const stepVolume = (delta: number) => setVolume((prev) => clampVolume(prev + delta, instrument))

  return (
    <div className="panel live-order-panel">
      <div className="panel-title">Order Ticket</div>

      <div className="order-type-row">
        {ORDER_TYPES.map((type) => (
          <button
            key={type.value}
            className={`chip ${orderType === type.value ? 'chip-active' : ''}`}
            disabled={busy}
            onClick={() => setOrderType(type.value)}
          >
            {type.label}
          </button>
        ))}
      </div>

      <label className="risk-sizing-toggle">
        <input type="checkbox" checked={riskSizing} onChange={(e) => setRiskSizing(e.target.checked)} />
        <span>Risk-based position size</span>
      </label>
      {riskSizing && (
        <div className="risk-sizing-settings">
          <label>
            Risk (% of balance)
            <input
              type="number"
              min="0.01"
              max="100"
              step="0.1"
              value={riskPercent}
              onChange={(e) => setRiskPercent(Math.max(0.01, Math.min(100, Number(e.target.value) || 0.01)))}
            />
          </label>
          <span className="hint">
            {riskLot != null ? `Auto lot: ${riskLot.toFixed(2)}` : 'Set a stop loss to size the trade'}
          </span>
        </div>
      )}

      <div className="lot-row">
        <span>Volume (lot)</span>
        <div className="lot-stepper">
          <button
            className="btn btn-secondary btn-tiny"
            disabled={riskSizing}
            onClick={() => stepVolume(-(instrument?.volumeStep ?? 0.01))}
          >
            −
          </button>
          <input
            className="lot-input"
            type="number"
            min={instrument?.minVolume ?? 0.01}
            max={instrument?.maxVolume ?? 1000}
            step={instrument?.volumeStep ?? 0.01}
            value={chosenVolume}
            disabled={riskSizing}
            onChange={(e) => setVolume(clampVolume(Number(e.target.value) || instrument?.minVolume || 0.01, instrument))}
          />
          <button
            className="btn btn-secondary btn-tiny"
            disabled={riskSizing}
            onClick={() => stepVolume(instrument?.volumeStep ?? 0.01)}
          >
            +
          </button>
        </div>
      </div>
      {instrument && (
        <div className="hint live-instrument-hint">
          {instrument.symbol}: 1 lot = {instrument.contractSize.toLocaleString('en-US')} {instrument.profitCurrency ?? 'units'} ·
          min {instrument.minVolume} / step {instrument.volumeStep} · margin ≈ ${instrument.marginPerLot.toFixed(2)}/lot
        </div>
      )}

      {orderType !== 'market' && (
        <div className="sltp-row">
          <input
            className="sltp-input"
            type="number"
            step={`0.${'0'.repeat(Math.max(digits - 1, 1))}`}
            placeholder={`Trigger price (${orderType})`}
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </div>
      )}

      <label className="sltp-toggle">
        <input type="checkbox" checked={useSlTp} onChange={(e) => setUseSlTp(e.target.checked)} />
        Set Stop Loss / Take Profit
      </label>
      {useSlTp && (
        <div className="sltp-row">
          <input className="sltp-input" type="number" placeholder="Stop Loss price" value={sl} onChange={(e) => setSl(e.target.value)} />
          <input className="sltp-input" type="number" placeholder="Take Profit (optional)" value={tp} onChange={(e) => setTp(e.target.value)} />
        </div>
      )}

      <div className="margin-est">
        Required margin: {estMargin != null ? `$${estMargin.toFixed(2)}` : '—'}
        {exceedsMargin && <span className="pnl-neg"> — exceeds free margin</span>}
      </div>

      {marketBlocked && (
        <div className="live-ticket-note">Market closed for {symbol} — market orders are disabled; use a limit or stop order.</div>
      )}
      {riskSizing && riskLot == null && parsedSl == null && (
        <div className="live-ticket-note">Enter a stop loss price to calculate the lot size.</div>
      )}

      <div className="order-buttons">
        <button className="btn btn-sell" disabled={disabled} onClick={() => submit('sell')}>
          {orderType === 'market' ? 'SELL' : `${orderType.toUpperCase()} SELL`}
          {orderType === 'market' && bid > 0 && <span className="order-price">{bid.toFixed(digits)}</span>}
        </button>
        <button className="btn btn-buy" disabled={disabled} onClick={() => submit('buy')}>
          {orderType === 'market' ? 'BUY' : `${orderType.toUpperCase()} BUY`}
          {orderType === 'market' && ask > 0 && <span className="order-price">{ask.toFixed(digits)}</span>}
        </button>
      </div>
    </div>
  )
}
