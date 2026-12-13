# APEX Engine — Versioned Analytical JSON Schema (`1.0.0`)

`chart.getRangeAnalysis({ fromMs, toMs })` returns a deterministic, descriptive JSON object designed for both the Intelligent Range Inspector UI and external AI agents.

## Guarantees
- **Deterministic:** Same candles + range + quality state always produce identical JSON.
- **Explicit units & methodology:** Every metric declares its calculation basis and unit.
- **Zero predictions:** Strictly descriptive historical evidence — never forecasts or trading advice.

## Example Payload (`schemaVersion: "1.0.0"`)

```json
{
  "schemaVersion": "1.0.0",
  "generatedAtMs": 1765616400000,
  "symbol": "BTC/USD",
  "timeframe": "1m",
  "requestedRange": {
    "fromMs": 1765612800000,
    "toMs": 1765616340000
  },
  "effectiveRange": {
    "fromMs": 1765612800000,
    "toMs": 1765616340000
  },
  "units": {
    "price": "USD",
    "returnPct": "percent",
    "maxDrawdownPct": "percent",
    "realizedVolatilityPct": "percent_per_bar",
    "timestamps": "utc_epoch_ms"
  },
  "methodology": {
    "returnBasis": "first_open_to_last_close",
    "volatilityBasis": "sample_stddev_log_returns_per_bar_unannualized",
    "drawdownBasis": "peak_high_to_trough_low_within_range",
    "coverageBasis": "observed_bars_over_expected_bars"
  },
  "metrics": {
    "observationCount": 57,
    "expectedObservationCount": 60,
    "coverageRatio": 0.95,
    "startOpen": 94100.0,
    "endClose": 94615.4,
    "returnAbsolute": 515.4,
    "returnPct": 0.5477,
    "highPrice": 94980.0,
    "lowPrice": 93210.0,
    "priceRangeAbsolute": 1770.0,
    "priceRangePct": 1.8989,
    "maxDrawdownPct": -1.8635,
    "maxDrawdownPeakMs": 1765614120000,
    "maxDrawdownTroughMs": 1765615080000,
    "realizedVolatilityPct": 0.214,
    "totalVolume": 14820
  },
  "qualityWarnings": [
    "CONFIRMED_MISSING_INTERVALS"
  ]
}
```

## Warning Codes
- `EMPTY_RANGE` — No bars fall within `requestedRange`.
- `LOW_SAMPLE_SIZE` — Fewer than 3 bars observed (volatility may be `null` or noisy).
- `CONFIRMED_MISSING_INTERVALS` — Missing bars confirmed inside active session or reconnect outage.
- `UNKNOWN_COVERAGE_GAPS` — Bar gaps detected without calendar metadata.
- `HISTORICAL_CORRECTIONS_PRESENT` — Authoritative corrections were applied to this series.
- `STALE_FEED` — Feed watchdog currently flags connection as stale.
- `VOLUME_UNAVAILABLE` — Series contains no volume observations.
