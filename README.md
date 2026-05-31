# animus-subject-noaa-swpc-alerts

NOAA Space Weather Prediction Center alerts, watches, and warnings subject
backend for Animus.

## Install

```bash
animus plugin install launchapp-dev/animus-subject-noaa-swpc-alerts --require-signature
```

## Configuration

Optional environment:

- `NOAA_SWPC_ALERTS_URL` defaults to `https://services.swpc.noaa.gov/products/alerts.json`.
- `NOAA_SWPC_PRODUCT_ID` filters by SWPC `product_id`, such as `K04A` or `K04W`.
- `NOAA_SWPC_MESSAGE_CODE` filters by bulletin message code, such as `ALTK04` or `WARK04`.
- `NOAA_SWPC_SEVERITY` filters by message type, such as `alert`, `warning`, `watch`, `summary`, `cancelled`, or `message`.
- `NOAA_SWPC_QUERY` applies a local text query to bulletin metadata and message text.
- `NOAA_SWPC_LIMIT` caps each list page between 1 and 500 alerts. Defaults to `100`.

## Subject Kind

This plugin serves `noaa.swpc.alert` subjects. Subject ids are shaped as:

```text
noaa.swpc.alert:K04A:2026-05-30T20%3A36%3A21.880Z:<encoded-alert-payload>
```

The plugin maps public NOAA SWPC alerts, watches, and warnings to Animus
subjects. Product id, issue time, bulletin message code, serial number, message
type, headline, validity fields, potential impacts, full message text, and raw
record metadata are preserved in `custom`.

## Source

The default source is NOAA SWPC's current alerts, watches, and warnings JSON:

- `https://services.swpc.noaa.gov/products/alerts.json`
- `https://www.swpc.noaa.gov/products/alerts-watches-and-warnings`
