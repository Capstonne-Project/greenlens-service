# GreenLens load test result

- Run at: 2026-12-07T05:04:16.314Z
- Target: `http://localhost:5162`
- Peak virtual users: 10 (hold 20s)
- Requests: 337 (6.6 req/s)
- Failed requests: 0.00%
- Thresholds (p95 < 2s, errors < 1%): PASSED

| Endpoint | Requests | Median | p95 | p99 | Max |
|---|---|---|---|---|---|
| All | 337 | 28 ms | 66 ms | 168 ms | 871 ms |
| reports_list | 110 | 30 ms | 36 ms | 46 ms | 50 ms |
| reports_search | 56 | 35 ms | 155 ms | 168 ms | 168 ms |
| report_detail | 38 | 13 ms | 32 ms | 211 ms | 315 ms |
| my_reports | 46 | 28 ms | 50 ms | 76 ms | 85 ms |
| categories | 44 | 5 ms | 10 ms | 16 ms | 20 ms |
| leaderboard | 41 | 6 ms | 12 ms | 39 ms | 57 ms |
