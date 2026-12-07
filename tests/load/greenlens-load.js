// k6 load test for the GreenLens read paths a citizen app hits most.
// Usage: see tests/load/README.md
// BR-SYS-001: API p95 < 2s at peak load.
import http from 'k6/http';
import { check, fail, sleep } from 'k6';

const BASE_URL = (__ENV.BASE_URL || 'http://localhost:5162').replace(/\/$/, '');
const EMAIL = __ENV.LT_EMAIL || 'citizen@greenlens.dev';
const PASSWORD = __ENV.LT_PASSWORD;
const PEAK_VUS = Number(__ENV.PEAK_VUS || 150);
const RAMP = __ENV.RAMP || '1m';
const HOLD = __ENV.HOLD || '3m';

const ENDPOINTS = ['reports_list', 'reports_search', 'report_detail', 'my_reports', 'categories', 'leaderboard'];

const thresholds = {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<2000'],
    checks: ['rate>0.99'],
};
// A threshold per endpoint makes k6 report each endpoint's own percentiles.
for (const name of ENDPOINTS) {
    thresholds[`http_req_duration{name:${name}}`] = ['p(95)<2000'];
    thresholds[`http_reqs{name:${name}}`] = ['count>=0']; // always passes; only makes k6 track per-endpoint counts
}

export const options = {
    scenarios: {
        citizen_browse: {
            executor: 'ramping-vus',
            startVUs: 0,
            stages: [
                { duration: RAMP, target: Math.ceil(PEAK_VUS / 3) },
                { duration: RAMP, target: PEAK_VUS },
                { duration: HOLD, target: PEAK_VUS },
                { duration: RAMP, target: 0 },
            ],
            gracefulRampDown: '10s',
        },
    },
    thresholds,
    summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
};

export function setup() {
    if (!PASSWORD) fail('Set LT_PASSWORD (password of the LT_EMAIL account).');

    const res = http.post(`${BASE_URL}/v1/auth/login`, JSON.stringify({ email: EMAIL, password: PASSWORD }), {
        headers: { 'Content-Type': 'application/json' },
        tags: { name: 'setup_login' },
    });
    const token = res.status === 200 ? res.json('data.accessToken') : null;
    if (!token) fail(`Login failed (${res.status}): ${res.body}`);

    const auth = { headers: { Authorization: `Bearer ${token}` } };
    const list = http.get(`${BASE_URL}/v1/reports?page=1&pageSize=50`, { ...auth, tags: { name: 'setup_list' } });
    const ids = (list.json('data.items') || []).map((r) => r.id);
    if (ids.length === 0) fail('No reports found. Run tests/load/seed-load-data.sql first.');

    return { token, ids };
}

function get(path, name, token) {
    const params = { tags: { name }, headers: { 'Accept-Encoding': 'br, gzip' } };
    if (token) params.headers.Authorization = `Bearer ${token}`;
    const res = http.get(`${BASE_URL}${path}`, params);
    check(res, { [`${name} 200`]: (r) => r.status === 200 });
    return res;
}

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// Weighted mix of what the citizen app does when browsing.
export default function (data) {
    const roll = Math.random();
    if (roll < 0.30) get(`/v1/reports?page=${1 + Math.floor(Math.random() * 5)}&pageSize=20`, 'reports_list', data.token);
    else if (roll < 0.45) get(`/v1/reports?status=${pick(['Closed', 'Rejected'])}&keyword=${pick(['rac', 'khoi', 'nuoc'])}&page=1&pageSize=20`, 'reports_search', data.token);
    else if (roll < 0.60) get(`/v1/reports/${pick(data.ids)}`, 'report_detail', data.token);
    else if (roll < 0.75) get('/v1/reports/my?page=1&pageSize=20', 'my_reports', data.token);
    else if (roll < 0.90) get('/v1/catalog/pollution-categories', 'categories');
    else get('/v1/gamification/leaderboard', 'leaderboard');

    sleep(0.5 + Math.random()); // think time between screens
}

function fmt(ms) {
    return ms === undefined ? '-' : `${ms.toFixed(0)} ms`;
}

export function handleSummary(data) {
    const m = data.metrics;
    const row = (label, metric, reqs) => {
        const v = metric ? metric.values : {};
        return `| ${label} | ${reqs ? reqs.values.count : '-'} | ${fmt(v.med)} | ${fmt(v['p(95)'])} | ${fmt(v['p(99)'])} | ${fmt(v.max)} |`;
    };
    const lines = [
        `# GreenLens load test result`,
        ``,
        `- Run at: ${new Date().toISOString()}`,
        `- Target: \`${BASE_URL}\``,
        `- Peak virtual users: ${PEAK_VUS} (hold ${HOLD})`,
        `- Requests: ${m.http_reqs.values.count} (${m.http_reqs.values.rate.toFixed(1)} req/s)`,
        `- Failed requests: ${(m.http_req_failed.values.rate * 100).toFixed(2)}%`,
        `- Thresholds (p95 < 2s, errors < 1%): ${Object.values(data.metrics).every((x) => !x.thresholds || Object.values(x.thresholds).every((t) => t.ok)) ? 'PASSED' : 'FAILED'}`,
        ``,
        `| Endpoint | Requests | Median | p95 | p99 | Max |`,
        `|---|---|---|---|---|---|`,
        row('All', m.http_req_duration, m.http_reqs),
        ...ENDPOINTS.map((n) => row(n, m[`http_req_duration{name:${n}}`], m[`http_reqs{name:${n}}`])),
        ``,
    ];
    const md = lines.join('\n');
    return { stdout: md + '\n', [__ENV.SUMMARY_FILE || 'tests/load/results/latest.md']: md };
}
