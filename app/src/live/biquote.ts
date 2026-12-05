// Typed REST client for the biquote.io API — https://biquote.io/docs/
// Read endpoints are public (no key). Trading uses a virtual demo account:
// the account key is sent in the `X-Demo-Key` header and is the account itself.

export const BIQUOTE_BASE = 'https://biquote.io'

export type BiquoteErrorBody = {
  code?: string
  message?: string
  error?: string
  hint?: string
}

export class BiquoteError extends Error {
  status: number
  code: string | null
  hint?: string

  constructor(status: number, code: string | null, message: string, hint?: string) {
    super(message)
    this.name = 'BiquoteError'
    this.status = status
    this.code = code
    this.hint = hint
  }
}

/** True when the failure means "this key is not a usable account any more". */
export function isAuthError(error: unknown): boolean {
  if (!(error instanceof BiquoteError)) return false
  return error.status === 401 || error.code === 'unauthorized'
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(`${BIQUOTE_BASE}${path}`, init)
  } catch {
    throw new BiquoteError(0, 'network_error', 'Could not reach biquote.io — check your connection.')
  }

  if (response.status === 204) return undefined as T

  const text = await response.text()
  let body: BiquoteErrorBody | null = null
  if (text) {
    try {
      body = JSON.parse(text) as BiquoteErrorBody
    } catch {
      body = null
    }
  }

  if (!response.ok) {
    const code = body?.code ?? body?.error ?? null
    const message = body?.message ?? body?.error ?? `Request failed (${response.status})`
    throw new BiquoteError(response.status, code, message, body?.hint)
  }

  if (!text) return undefined as T
  return JSON.parse(text) as T
}

function get<T>(path: string) {
  return requestJson<T>(path)
}

function post<T>(path: string, body?: unknown, key?: string) {
  return requestJson<T>(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(key ? { 'X-Demo-Key': key } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

function patch<T>(path: string, body: unknown, key: string) {
  return requestJson<T>(path, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'X-Demo-Key': key,
    },
    body: JSON.stringify(body),
  })
}

function del<T>(path: string, key: string) {
  return requestJson<T>(path, { method: 'DELETE', headers: { 'X-Demo-Key': key } })
}

// ---------------------------------------------------------------- market data

export type Tick = {
  symbol: string
  description?: string
  bid: number
  ask: number
  mid: number
  spread: number
  high?: number
  low?: number
  direction?: 'UP' | 'DOWN' | 'FLAT'
  dayDiffPercent?: number
  timestamp?: string
  time?: string
  source?: string
  marketState?: string
  stale?: boolean
  quoteAgeSeconds?: number
  lastQuoteAt?: string
}

export type ActiveSymbol = {
  name: string
  description?: string
  type?: string
  exchange?: string
  source?: string
}

export type OhlcBar = {
  openTime: string
  open: number
  high: number
  low: number
  close: number
  volume: number
  tickVolume: number
  isOpen: boolean
}

export type OhlcResponse = {
  symbol: string
  interval: string
  bars: OhlcBar[]
}

export type LiveInterval = '1m' | '5m' | '15m' | '30m' | '1h' | '4h' | '1d'

export const INTERVAL_SECONDS: Record<LiveInterval, number> = {
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '30m': 1800,
  '1h': 3600,
  '4h': 14400,
  '1d': 86400,
}

// ------------------------------------------------------------ demo account

export type DemoAccount = {
  id: string | null
  name: string | null
  currency: string | null
  balance: number
  equity: number
  margin: number
  freeMargin: number
  marginLevel: number | null
  floatingProfit: number
  leverage: number
  stopOutLevel: number
  marginCallLevel: number
  openPositions: number
  pendingOrders: number
  createdAt: string
}

export type DemoAccountCreated = {
  accountId: string | null
  accountKey: string | null
  note?: string | null
  account: DemoAccount
}

export type DemoSide = 'buy' | 'sell'
export type DemoOrderType = 'market' | 'limit' | 'stop'

export type DemoPosition = {
  id: number
  symbol: string
  side: DemoSide
  volume: number
  openPrice: number
  openTime: string
  stopLoss: number | null
  takeProfit: number | null
  currentPrice: number
  profit: number
  margin: number
  comment: string | null
}

export type DemoOrder = {
  id: number
  symbol: string
  side: DemoSide
  type: Exclude<DemoOrderType, 'market'>
  volume: number
  price: number
  stopLoss: number | null
  takeProfit: number | null
  comment: string | null
  createdAt: string
}

export type DemoCloseReason = 'user' | 'stop_loss' | 'take_profit' | 'stop_out'

export type DemoDeal = {
  id: number
  positionId: number
  symbol: string
  side: DemoSide
  volume: number
  openPrice: number
  openTime: string
  closePrice: number
  closeTime: string
  profit: number
  reason: DemoCloseReason
  comment: string | null
}

export type DemoInstrument = {
  symbol: string
  contractSize: number
  profitCurrency: string | null
  minVolume: number
  volumeStep: number
  maxVolume: number
  digits: number
  source: string
  tradable: boolean
  leverage: number
  marginPerLot: number
}

export type PlaceOrderBody = {
  symbol: string
  side: DemoSide
  volume: number
  type?: Exclude<DemoOrderType, 'market'>
  price?: number
  stopLoss?: number | null
  takeProfit?: number | null
  comment?: string
}

export type PlaceOrderResult = {
  position: DemoPosition | null
  order: DemoOrder | null
  account: DemoAccount
}

export type CreateAccountBody = {
  balance?: number
  leverage?: number
  stopOutLevel?: number
  marginCallLevel?: number
  name?: string
}

export type ClosePositionResult = {
  deals: DemoDeal[]
  account: DemoAccount
}

// ------------------------------------------------------------------ client

const demoKey = (key: string) => ({ 'X-Demo-Key': key })

export const biquote = {
  tick: (symbol: string) => get(`/api/${encodeURIComponent(symbol)}?allowStale=true`) as Promise<Tick>,

  latest: async (symbols: string[]) => {
    if (!symbols.length) return []
    const query = symbols.map((s) => `symbols=${encodeURIComponent(s)}`).join('&')
    const data = await get<unknown>(`/api/latest?${query}`)
    // The batch endpoint answers with an object keyed by symbol; older
    // deployments answered with a bare array.
    if (Array.isArray(data)) return data as Tick[]
    if (data && typeof data === 'object') return Object.values(data) as Tick[]
    return []
  },

  activeSymbols: () => get('/api/active') as Promise<ActiveSymbol[]>,

  ohlc: (symbol: string, interval: LiveInterval, limit = 300) =>
    get(`/api/${encodeURIComponent(symbol)}/ohlc?interval=${interval}&limit=${limit}`) as Promise<OhlcResponse>,

  demo: {
    createAccount: (body: CreateAccountBody) =>
      post<DemoAccountCreated>('/api/demo/accounts', body),

    account: (key: string) =>
      requestJson<DemoAccount>('/api/demo/account', { headers: demoKey(key) }),

    updateAccount: (key: string, body: Partial<CreateAccountBody>) =>
      patch<DemoAccount>('/api/demo/account', body, key),

    resetAccount: (key: string, balance?: number) =>
      post<DemoAccount>('/api/demo/account/reset', balance != null ? { balance } : {}, key),

    deleteAccount: (key: string) => del<void>('/api/demo/account', key),

    placeOrder: (key: string, body: PlaceOrderBody) =>
      post<PlaceOrderResult>('/api/demo/orders', body, key),

    orders: (key: string) => requestJson<DemoOrder[]>('/api/demo/orders', { headers: demoKey(key) }),

    updateOrder: (key: string, id: number, body: Partial<DemoOrder>) =>
      patch<DemoOrder>(`/api/demo/orders/${id}`, body, key),

    cancelOrder: (key: string, id: number) => del<void>(`/api/demo/orders/${id}`, key),

    positions: (key: string) =>
      requestJson<DemoPosition[]>('/api/demo/positions', { headers: demoKey(key) }),

    updatePosition: (key: string, id: number, body: { stopLoss?: number | null; takeProfit?: number | null }) =>
      patch<DemoPosition>(`/api/demo/positions/${id}`, body, key),

    closePosition: (key: string, id: number, volume?: number) =>
      post<ClosePositionResult>(`/api/demo/positions/${id}/close`, volume != null ? { volume } : {}, key),

    closeAll: (key: string) =>
      post<{ account: DemoAccount }>('/api/demo/positions/close-all', {}, key),

    history: (key: string, limit = 100, before?: number) => {
      const query = `limit=${limit}${before != null ? `&before=${before}` : ''}`
      return requestJson<DemoDeal[]>(`/api/demo/history?${query}`, { headers: demoKey(key) })
    },

    instrument: (symbol: string) =>
      get(`/api/demo/instruments/${encodeURIComponent(symbol)}`) as Promise<DemoInstrument>,
  },
}
