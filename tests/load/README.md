# Load testing (k6)

Measures API latency against the target in **BR-SYS-001**: p95 < 2 s at peak load.
The test runs the read paths a citizen app uses most, against a database seeded with 100,000 reports
(the topic's "100,000+ reports" requirement).

| Name in results | Request | Share |
|---|---|---|
| `reports_list` | `GET /v1/reports?page=1..5&pageSize=20` | 30% |
| `reports_search` | `GET /v1/reports?status=…&keyword=…` | 15% |
| `report_detail` | `GET /v1/reports/{id}` | 15% |
| `my_reports` | `GET /v1/reports/my` | 15% |
| `categories` | `GET /v1/catalog/pollution-categories` (anonymous) | 15% |
| `leaderboard` | `GET /v1/gamification/leaderboard` (anonymous) | 10% |

Each virtual user waits 0.5–1.5 s between requests, like a person switching screens.
Load ramps to `PEAK_VUS` (default 150), holds for `HOLD` (default 3 min), then ramps down.

Not covered: report submission (needs photo upload to R2 and is capped at 5 per hour per user by BR-REP-010)
and login (bcrypt is deliberately slow; BR-AUTH-011 locks accounts on repeated failures).

## Run

Prerequisites: Docker, .NET 9 SDK, [k6](https://grafana.com/docs/k6/latest/set-up/install-k6/)
(`winget install k6 --source winget` or `brew install k6`), `psql`.

**1. Start the database and the API once** (see *Getting Started* in the root README). The first start applies
migrations and seeds the demo accounts, including `citizen@greenlens.dev`. Stop the API afterwards.

**2. Seed 100,000 reports** (local database only):

```bash
psql "postgresql://postgres:postgres@localhost:5432/greenlens_dev" -f tests/load/seed-load-data.sql
```

Clones get codes `LT-…` and terminal statuses, so background jobs ignore them and send no notifications.
On an empty database the script first creates one template report. If the demo citizen account was not
seeded (the mobile demo seeder needs the ward 27145 office), clones go to `admin@greenlens.com.vn`; run k6 with
`LT_EMAIL=admin@greenlens.com.vn` in that case.

**3. Start the API in Release mode with load-test settings.** The global rate limit (60 req/min per IP,
300 req/min per user, BR-SYS-004) would otherwise reject a load test that runs from one machine as one user.

```bash
# bash
ApiRateLimit__AnonymousPermitLimit=10000 ApiRateLimit__AuthenticatedPermitLimit=10000 \
Serilog__MinimumLevel__Default=Warning \
dotnet run -c Release --project src/Greenlens.Api
```

```powershell
# PowerShell
$env:ApiRateLimit__AnonymousPermitLimit="10000"; $env:ApiRateLimit__AuthenticatedPermitLimit="10000"
$env:Serilog__MinimumLevel__Default="Warning"
dotnet run -c Release --project src/Greenlens.Api
```

**4. Run k6** in a second terminal (`LT_PASSWORD` = the demo password in `docs/SEED_ACCOUNTS.md`):

```bash
LT_PASSWORD='<demo password>' SUMMARY_FILE=tests/load/results/$(date +%F)-local.md k6 run tests/load/greenlens-load.js
```

```powershell
$env:LT_PASSWORD='<demo password>'; $env:SUMMARY_FILE="tests/load/results/$(Get-Date -Format yyyy-MM-dd)-local.md"
k6 run tests/load/greenlens-load.js
```

k6 prints a summary table and writes it to `SUMMARY_FILE` (default `tests/load/results/latest.md`).
Run it with `RAMP=10s HOLD=20s PEAK_VUS=10` first as a quick smoke check.

| Variable | Default | Meaning |
|---|---|---|
| `BASE_URL` | `http://localhost:5162` | API address |
| `LT_EMAIL` / `LT_PASSWORD` | `citizen@greenlens.dev` / — | Account used for authenticated requests |
| `PEAK_VUS` | `150` | Virtual users at peak |
| `RAMP` / `HOLD` | `1m` / `3m` | Length of each ramp stage / of the peak |

Keep `PEAK_VUS` at or below about 150: at roughly one request per second per user, more than that exceeds the
10,000 req/min ceiling of the rate limiter for a single user.

**5. Record the result**: commit the file in `tests/load/results/` and note the machine (CPU, RAM, OS)
at the top, since results depend on it. Then remove the test data:

```bash
psql "postgresql://postgres:postgres@localhost:5432/greenlens_dev" -c "DELETE FROM reports WHERE code LIKE 'LT-%';"
```

## Reading the result

- **p95** is the number to report: 95% of requests were at least this fast.
- API, PostgreSQL and k6 share one machine here, so this is a lower bound for a dedicated server, not a
  production figure.
- A failed threshold makes k6 exit with a non-zero code, so the script can also run in CI later.
