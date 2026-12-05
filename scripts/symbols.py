"""Symbols used by the legacy parquet and Dukascopy news-tick pipelines.

Tick-only instruments are registered in the app and their dedicated downloader
instead, so they do not implicitly enter these older data pipelines.
"""

SYMBOLS = ["XAUUSD"]
