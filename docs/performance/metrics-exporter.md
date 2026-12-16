# Metrics exporter

`GET /metrics` exposes Prometheus text format for the current backend runtime.

The collector must supply the configured bearer token. Worker gauges use the latest fresh heartbeat from each worker process. The export checker requires numeric samples and a dead-job series. See [P1 operations evidence](P1-OPERATIONS.md) for freshness, counter semantics and the loopback test.

## Required series

- `socialsky_service_up`
- `socialsky_api_requests_total`
- `socialsky_api_failures_total`
- `socialsky_api_latency_ms`
- `socialsky_mongo_queries_total`
- `socialsky_mongo_query_latency_ms`
- `socialsky_cache_operations_total`
- `socialsky_queue_jobs`
- `socialsky_worker_jobs_total`
- `socialsky_socket_connections`
- `socialsky_playback_events_total`

## Alert candidates

| Area | Suggested signal |
| --- | --- |
| API failures | Increase in `socialsky_api_failures_total`. |
| API latency | High p95 from `socialsky_api_latency_ms`. |
| MongoDB latency | High `socialsky_mongo_query_latency_ms`. |
| Queue backlog | Growing `socialsky_queue_jobs` pending counts. |
| Worker failures | Increase in failed worker jobs. |
| Socket auth | Increase in socket auth failures. |
| Playback errors | Increase in playback error telemetry. |
