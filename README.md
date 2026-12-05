# Forex Historical Price Simulator

A browser-based, **demo-only** trading simulator for replaying historical XAUUSD (gold) prices. It combines tick-derived one-minute candles, optional real tick replay, a charting workspace, simulated orders, account/risk metrics, and a backtest dashboard.

> **Disclaimer:** This project is an educational/backtesting tool, not a broker and not investment advice. Orders are simulated and are never sent to a real exchange or broker. Historical performance does not predict future results.

## معرفی پروژه و تصاویر (فارسی)

Forex Simulator یک محیط شبیه‌سازی و بک‌تست معاملات روی داده‌های تاریخی است. کاربران می‌توانند حساب آزمایشی بسازند، زمان بازار را کند یا جلو ببرند، سفارش‌های مجازی ثبت کنند، روی چارت تحلیل انجام دهند و عملکرد خود را بر اساس زمان و سشن بررسی کنند. معاملات این پروژه به بازار واقعی ارسال نمی‌شوند.

برای شروع سریع، [راهنمای فارسی استفاده](USER_GUIDE.md) را ببینید.

### داشبورد و انتخاب حساب

در داشبورد نماد و زمان شروع بک‌تست را انتخاب کنید، حساب آزمایشی بسازید یا حساب قبلی را ادامه دهید. اتصال پوشه‌ی JSON برای نگهداری و انتقال فایل‌های حساب در دسترس است.

![داشبورد انتخاب نماد، زمان شروع و حساب آزمایشی](docs/screenshots/dashboard-accounts.png)

### خلاصه‌ی عملکرد و تحلیل معاملات

داشبورد عملکرد، سود و زیان، نرخ برد، افت سرمایه، نمودارها و تفکیک نتیجه بر اساس هفته، ماه، ساعت و روز هفته را نشان می‌دهد. با انجام معاملات، جدول‌ها و نمودارها بر اساس داده‌های همان حساب پر می‌شوند.

![بخش عملکرد حساب و گزارش تفکیک‌شده‌ی معاملات](docs/screenshots/dashboard-performance.png)

### چارت و بازپخش بازار

چارت شامل کندل‌های تاریخی، ابزارهای تحلیل و کنترل‌های بازپخش است. از کنترل‌های بالای صفحه برای پخش/توقف، حرکت مرحله‌ای، ذخیره، رفتن به کندل آخر یا نزدیک‌ترین بازشدن سشن‌های Tokyo، London و New York استفاده کنید.

![چارت تاریخی، میانگین‌های متحرک و کنترل‌های بازپخش](docs/screenshots/chart-workspace.png)

### تنظیمات EMA و اندیکاتورها

تعداد دلخواه EMA اضافه کنید، دوره و رنگ هر خط را تغییر دهید و جفت مورد مقایسه را انتخاب کنید. فاصله‌ی دو EMA را بر حسب قیمت یا ATR و زمان/تعداد کندل از آخرین کراس مشاهده کنید. سطوح سشن و خطوط شبکه نیز از منوی اندیکاتورها قابل تنظیم هستند.

![تنظیم دوره و رنگ EMA و انتخاب جفت برای تحلیل فاصله و آخرین کراس](docs/screenshots/ema-indicators.png)

### تنظیمات ظاهری چارت

تم، رنگ کندل‌ها، پس‌زمینه و سایر گزینه‌های نمایشی چارت را از پنجره‌ی تنظیمات تغییر دهید.

![پنجره‌ی تنظیمات ظاهر چارت](docs/screenshots/chart-settings.png)

### سفارش‌ها و پنل معاملات

پنل حساب و سفارش، موجودی و مارجین را کنار فرم ثبت معامله نشان می‌دهد. پنل معاملات پایین چارت برای پیگیری پوزیشن‌های باز، سفارش‌های معلق و تاریخچه استفاده می‌شود.

![چارت، پنل حساب، فرم ثبت سفارش و پنل معاملات](docs/screenshots/trading-terminal.png)

## Contents

- [Highlights](#highlights)
- [راهنمای استفاده فارسی](USER_GUIDE.md)
- [Requirements](#requirements)
- [Run locally](#run-locally)
- [Download historical data](#download-historical-data)
- [Data layout and behavior](#data-layout-and-behavior)
- [Using the simulator](#using-the-simulator)
- [Build and preview](#build-and-preview)
- [Run with Docker](#run-with-docker)
- [Push to GitHub](#push-to-github)
- [Deploy to GitHub Pages](#deploy-to-github-pages)
- [Project layout](#project-layout)
- [Troubleshooting](#troubleshooting)
- [Data, licensing, and privacy](#data-licensing-and-privacy)

## Highlights

### Historical chart and replay

- XAUUSD history built from Dukascopy bid/ask ticks and aggregated into M1, M5, M15, H1, H4, D1, and W1 chart timeframes.
- Play, pause, step forward/backward, choose replay speed, zoom, and jump to scheduled macroeconomic events.
- When a daily tick tape is available, replay uses real ticks for more detailed intra-candle prices. Otherwise, the simulator uses its candle-based price path.
- All chart, simulation, event, and trade timestamps use **UTC**.

### Trading and account simulation

- Simulated market, limit, and stop orders with configurable lot size and leverage.
- Demo positions with editable stop-loss and take-profit levels, floating P/L, balance, equity, used/free margin, and margin level.
- Risk-based lot sizing and automatic stop-out protection.
- Multiple local demo accounts, trade history, and account performance summaries.

### Live trading (biquote.io)

- A separate **Live Trading** view streams real-time quotes from [biquote.io](https://biquote.io/docs/) over SignalR (`/hubs/tick`) and trades them on a free virtual **demo account** — no signup and no real money. When the hub is unreachable the view falls back to REST polling automatically.
- Market, limit and stop orders with optional stop-loss/take-profit, risk-based lot sizing, instrument volume limits and margin from `/api/demo/instruments/{symbol}`.
- Live chart with streamed candle updates and BID/ASK price lines, plus a terminal with open positions (edit stops, partial or full close), pending orders, trade history and pushed account events (fills, margin calls, stop-outs).
- Open, attach, reset or sign out of the demo account from the UI; the account key is stored only in this browser's `localStorage`. Entry points: `● Live Trading` on the dashboard and `● Live` in the backtest top bar (the backtest pauses and saves its progress first).

### Chart workspace

- Candlesticks with VWAP, EMA, RSI, and ATR indicators.
- Drawing tools include trendlines, rays, horizontal lines/rays, rectangles, measurements, notes, Fibonacci target levels, and Long/Short position risk-reward zones.
- Account state is mirrored to browser `localStorage`. Connect an account folder to save one portable JSON file per account; each file includes the account, backtest progress/trade history, and that profile's chart drawings and settings. Copy the folder or export/import an account JSON to move a backtest to another system.

### Macro news

- FOMC, NFP, and CPI events are listed in the in-app calendar.
- Optional event-specific real tick windows can be downloaded to replay market activity around supported events.

## Requirements

- Node.js 20 or newer (includes `npm` and `npx`).
- Python 3.10 or newer for data scripts.
- Internet access to fetch market history from Dukascopy.
- Enough free disk space for the tick tapes. The current data set is roughly **438 MB** under `app/public/data` at the time this README was written; the size grows with the selected date range and downloaded news windows.

## Run locally

### One-command setup (macOS / Linux)

After cloning the repository, run this from its root:

```bash
./scripts/setup_and_run.sh
```

The script creates `.venv`, installs the Python data-tool dependencies and frontend packages, downloads/prepares historical data, then starts Vite. On a fresh checkout, the default download covers weekdays from 2026-01-01 through two days ago and may take a while and require substantial disk space. It resumes from existing tick tapes if rerun.

To start the app using data already present, skip downloading:

```bash
./scripts/setup_and_run.sh --skip-data
```

Downloader options can be passed through to limit the date range or skip news ticks:

```bash
./scripts/setup_and_run.sh --start 2026-03-01 --end 2026-03-31 --skip-news
```

Use `./scripts/setup_and_run.sh --help` to see script options. The script requires Python 3.10+ and Node.js 20+; the Vite server runs in the foreground and can be stopped with `Ctrl+C`.

### Manual setup

From the repository root, install dependencies and prepare data:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r scripts/requirements.txt
python3 scripts/download_data.py
```

Then install and start the frontend:

```bash
cd app
npm install
npm run dev
```

Open the local URL printed by Vite. The configured development port is `3001` (Vite may select another port if it is already occupied). A fresh checkout does not contain the large generated market-data files; if history is unavailable, run the downloader from the repository root and reload.

## Download historical data

The app's current supported instrument is **XAUUSD**. The unified downloader is:

```bash
python3 scripts/download_data.py
```

By default it:

1. Downloads weekday tick data from **2026-01-01** through two days ago (UTC), avoiding the provider's potentially incomplete latest data.
2. Skips tick tapes that already exist, so rerunning the command fills missing dates and fetches newly available dates.
3. Converts the downloaded data to compressed `FXTK` tick tapes.
4. Rebuilds monthly M1 candles and their index from the available tapes.
5. Downloads the configured real-tick windows around scheduled news events.

The downloader uses `npx dukascopy-node` to fetch tick data. It may take a while on a fresh checkout and needs a working Node.js installation and network connection.

### Date range and options

```bash
# Fetch one month; end dates are inclusive and interpreted as UTC
python3 scripts/download_data.py --start 2026-03-01 --end 2026-03-31

# Check the requested range without downloading or writing output
python3 scripts/download_data.py --dry-run --start 2026-03-01 --end 2026-03-31

# Download candles/tick tapes but skip separate news-event tick windows
python3 scripts/download_data.py --skip-news

# Combine options
python3 scripts/download_data.py --start 2026-01-01 --end 2026-06-30 --skip-news
```

Existing valid daily tapes are not replaced automatically. To repair a corrupt tape, remove that specific local file under `app/public/data/ticks/XAUUSD/` and rerun the downloader for its date. The script records individual failures and exits non-zero so the failed days can be retried.

### Lower-level data tools

These are available for maintenance and data-pipeline work:

| Script | Purpose |
| --- | --- |
| `scripts/download_data.py` | Main resumable downloader and data-preparation command. |
| `scripts/download_real_data.py` | Low-level Dukascopy daily tick downloader used by the main script. |
| `scripts/tick_tape.py` | Converts raw daily tick JSON into the compact binary `FXTK` tape format. |
| `scripts/build_tick_candles.py` | Builds monthly M1 candles from local XAUUSD tick tapes. |
| `scripts/download_news_ticks.py` | Fetches real tick windows around events listed in the script. |
| `scripts/dukascopy_downloader.py` | Hourly Dukascopy download/decode helpers used by the parquet-based data tools. |
| `scripts/backfill_symbol.py` / `scripts/backfill_month.py` | Historical parquet backfill helpers. |
| `scripts/convert_data.py` | Converts local parquet candles to the legacy/static symbol JSON format. |
| `scripts/update_candles.py` | Refreshes existing parquet candle history; it requires local parquet files to update. |

## Data layout and behavior

Generated data is deliberately excluded from Git; the downloader recreates the files the frontend serves statically:

```text
app/public/data/                 # Generated runtime assets; gitignored
├── tick_candles/XAUUSD/
│   ├── index.json                # Monthly candle manifest consumed by the app
│   └── YYYY-MM.json              # Tick-derived M1 OHLC candles
├── ticks/XAUUSD/
│   ├── YYYY-MM-DD.bin.gz         # Compressed real tick tape, fetched lazily during replay
│   └── manifest.json
└── news_ticks/XAUUSD/
    ├── EVENT_YYYY-MM-DD.json    # Optional event-window bid/ask ticks
    └── manifest.json

data/                            # Local scratch / parquet data; gitignored
└── dukascopy_raw/                # Temporary raw download files
```

The browser loads the monthly M1 candles up front and requests real tick tapes for the simulation day on demand. If a tape is missing for a day, the app can still display its candles and continue with candle-based intra-bar simulation. News tick windows are an additional optional enhancement.

`data/` may contain local parquet archives used by the maintenance/backfill scripts. These are not needed by the current XAUUSD-only browser loader when the generated `app/public/data/tick_candles/XAUUSD/` files are present.

## Using the simulator

1. On the dashboard, connect an account JSON folder (or select/create a demo account). Folder access is available in browsers that support the File System Access API, such as Chromium-based desktop browsers on localhost/HTTPS.
2. Each account is saved as `forex-account-<id>.json` in that folder. The dashboard loads accounts from the JSON files when the folder is connected; the same account data is also mirrored to `localStorage`.
3. Choose a historical starting date/time and start the backtest. Existing accounts resume from their saved progress (or just after their most recent trade, if that is later).
4. Use the floating replay controls to play/pause, step through time, choose step size/speed, save progress, or jump to the next 06:00 UTC point. Save and Auto 5m update the account JSON when a folder is connected.
5. Place simulated market or pending orders from the chart/trading panel. Adjust SL/TP lines on the chart and monitor positions in the Trade Terminal.
6. Use the drawing toolbar to annotate the chart. Long/Short position tools use the entry point followed by a stop point and display a default 1:2 risk/reward zone.

Useful keyboard shortcuts:

- `Space`: play/pause replay (when focus is not in a form control).
- `V`: cursor/select drawing tool.
- `Alt+T`: trendline.
- `Alt+H`: horizontal line.
- `Alt+J`: horizontal ray.
- `Delete` / `Backspace`: delete the selected drawing.
- `Escape`: cancel the current drawing or clear the selection.

## Build and preview

From the `app/` directory:

```bash
npm install
npm run build
npm run preview
```

`npm run build` runs the TypeScript project build and creates the production bundle in `app/dist/`. Run the data downloader from the repository root before building if `app/public/data/` is not already populated.

For a root-domain preview (for example, a custom domain), set the base path explicitly when building:

```bash
VITE_BASE_PATH=/ npm run build
```

## Deploy to GitHub Pages

This repository does not currently include a GitHub Actions deployment workflow. To deploy manually:

1. Download/generate the required market data with `python3 scripts/download_data.py`.
2. Build the frontend from `app/`:

   ```bash
   npm install
   VITE_BASE_PATH=/your-repository-name/ npm run build
   ```

   Use `VITE_BASE_PATH=/` for a user/organization Pages site or a custom domain served from the root.
3. Publish the contents of `app/dist/` to GitHub Pages using your preferred deployment workflow, and select **GitHub Actions** or another supported source under **Settings → Pages**.

The generated data is excluded from Git, so it must be prepared again in the deployment environment and is included in the published site. This can make builds slow and the Pages artifact large. Check current GitHub Pages storage and bandwidth limits before publishing the full tick-tape archive. If those limits become a problem, host `app/public/data/` on a separate static object store/CDN and configure the app's data base URL accordingly.

## Run with Docker

The production image is built from the local frontend source and served by Nginx. Download the data first so it is included in the image:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r scripts/requirements.txt
python3 scripts/download_data.py

docker compose up --build
```

Open `http://localhost:4001`. For the Vite development server in Docker, run `docker compose --profile dev up` and open `http://localhost:5173`. The development profile installs frontend dependencies in the container; it does not download market data.

## Push to GitHub

After creating an empty repository on GitHub, add its URL as the `origin` remote and push the project branch:

```bash
git remote add origin https://github.com/<your-user>/<your-repository>.git
git add .
git commit -m "Initial project upload"
git branch -M main
git push -u origin main
```

The market data directories are ignored and will not be uploaded by these commands. A fresh clone needs to run the data downloader before the historical chart can load data. If any data files were committed in an earlier repository history, `.gitignore` alone cannot remove those old blobs; see [Troubleshooting](#troubleshooting).

## Project layout

```text
.
├── app/
│   ├── public/data/               # Generated/ignored market data
│   ├── src/
│   │   ├── components/            # Chart, dashboard, account and order UI
│   │   ├── engine/                # Historical playback and price engine
│   │   ├── hooks/                 # Account state and trading behavior
│   │   ├── indicators/            # Indicator calculations and session levels
│   │   ├── utils/                 # Formatting and account performance helpers
│   │   ├── App.tsx                # Main application composition
│   │   └── data.ts                # Static market-data loader
│   ├── package.json
│   └── vite.config.ts
├── data/                          # Ignored local parquet/raw data
├── scripts/                       # Data download, conversion and maintenance tools
└── README.md
```

## Troubleshooting

### “Historical data unavailable” or an empty chart

Run the downloader from the repository root and reload:

```bash
python3 scripts/download_data.py
```

Check that `app/public/data/tick_candles/XAUUSD/index.json` exists and lists one or more monthly files.

### `npx` is not found

Install Node.js 20 or newer, open a new terminal, and verify:

```bash
node --version
npm --version
npx --version
```

### Download failures or missing days

Dukascopy may not publish a file for a market holiday, may publish recent data with a delay, or the connection may time out. Rerun the same command to retry missing dates. The downloader skips completed tapes and reports dates that failed.

### GitHub Pages returns 404 for JavaScript or data files

Check **Settings → Pages** and confirm the site was deployed by Actions. For a project site, keep `VITE_BASE_PATH` set to `/<repository-name>/`; for a root/custom domain, set it to `/` and rebuild.

### A large data directory is still shown by Git

`.gitignore` prevents new untracked files from being added, but it does not untrack files already committed. Remove previously tracked data from the index while retaining local files, then commit that removal:

```bash
git rm -r --cached --ignore-unmatch data app/public/data
git add .gitignore
```

This does **not** erase data from older Git commits. If the repository's existing history contains large market-data blobs and you need to keep them out of a new public repository, publish from a clean repository/history or deliberately rewrite the history before pushing.

## Data, licensing, and privacy

- Historical price data is fetched from Dukascopy. Review the provider's current terms and confirm that your intended use and redistribution are allowed before making the resulting dataset publicly available.
- The generated price and tick files are excluded from Git, but a GitHub Pages deployment serves them publicly to site visitors.
- The app has no trading backend and sends no orders. Account state, trades, and drawings are stored locally in `localStorage` and, when an account folder is connected, in the user's JSON files. Files are never uploaded to a server.
- No API keys or broker credentials are required by the current app or data scripts.
- The repository does not currently provide a software license. Add a license file before inviting reuse if you want to grant others explicit permissions to use, modify, or redistribute the code.
