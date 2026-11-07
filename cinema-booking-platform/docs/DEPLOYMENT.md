# Deployment Guide (native, no containers)

The recommended production topology is a single server running PostgreSQL, the Node.js API, and a reverse proxy that serves the built SPA and forwards `/api` and `/uploads` to the API on the same origin.

```
                 HTTPS :443
 Browser ──► nginx / Caddy / IIS ──┬── /            → client/dist (static, SPA fallback to index.html)
                                   ├── /api/*       → http://127.0.0.1:3000
                                   └── /uploads/*   → http://127.0.0.1:3000
                                            │
                                   Node.js API (systemd / NSSM / PM2)
                                            │
                                   PostgreSQL 14+ (localhost only)
```

Same-origin hosting keeps the refresh cookie `SameSite=Strict` and avoids CORS entirely.

---

## 1. Server prerequisites

| Component | Version | Notes |
|---|---|---|
| OS | Ubuntu 22.04/24.04, Debian 12, Windows Server 2019+ | Any OS with Node.js and PostgreSQL works |
| Node.js | 22 LTS (≥ 20.12) | Install from nodejs.org or your distribution's NodeSource packages |
| PostgreSQL | 16 recommended (≥ 14) | Includes `btree_gist`; client tools (`pg_dump`, `pg_restore`) of the same major version are required for backups |
| Reverse proxy | nginx, Caddy or IIS + URL Rewrite/ARR | Terminates TLS |

## 2. Database

```sql
-- as the postgres superuser
CREATE ROLE cinema WITH LOGIN PASSWORD '<strong-password>';
CREATE DATABASE cinema_booking OWNER cinema;
\c cinema_booking
CREATE EXTENSION IF NOT EXISTS btree_gist;   -- needed by the showtime overlap constraint
```

- Keep PostgreSQL bound to `localhost` (`listen_addresses = 'localhost'`) and allow only the API host in `pg_hba.conf` (`scram-sha-256`).
- **Role ownership:** the API role must own the schema because migrations and the in-app *restore* (`pg_restore --clean`) drop and recreate tables. Audit-log immutability does not depend on role separation — the database triggers block `UPDATE`, `DELETE` and `TRUNCATE` on `audit_logs` for every role, owner included. If your policy requires a non-owner runtime role, run the API with a role that has only `SELECT, INSERT, UPDATE, DELETE` and perform migrations and restores from the command line with the owner role (in-app restore will then be unavailable).

## 3. Application

```bash
# place the project, e.g. /opt/cinema-booking-platform
cd /opt/cinema-booking-platform

cp .env.example api/.env        # edit — see §4
cd api
npm ci                          # full install: the Prisma CLI and Nest CLI are needed to migrate and build
npm run prisma:validate
npm run db:migrate              # prisma migrate deploy (never `migrate dev` in production)
SEED_SAMPLE_DATA=false npm run db:seed   # roles, permissions, Super Admin, hall, format, settings, templates
npm run build

cd ../client
npm ci
npm run build                   # → client/dist
```

The seed is idempotent: re-running it never duplicates data and never overwrites settings an administrator has changed. Log in as the Super Admin immediately and change the password.

## 4. Production environment (`api/.env`)

| Variable | Production value |
|---|---|
| `NODE_ENV` | `production` |
| `PORT` | `3000` (bind is `0.0.0.0`; firewall it — only the proxy should reach it) |
| `APP_URL` | `https://cinema.example.com` |
| `CORS_ORIGINS` | `https://cinema.example.com` |
| `TRUST_PROXY` | `true` (correct client IPs for rate limiting and audit logs) |
| `DATABASE_URL` | `postgresql://cinema:<password>@localhost:5432/cinema_booking?schema=public` |
| `JWT_ACCESS_SECRET`, `OTP_SECRET` | ≥ 32 random characters each (startup fails otherwise) |
| `PAYMENT_MOCK_ENABLED` | `false` |
| `PAYMENT_MOCK_SECRET` | any random value (unused when the mock is disabled) |
| `OTP_DEV_ECHO` | leave unset (ignored in production anyway) |
| `SWAGGER_ENABLED` | `false` unless you want public API docs |
| `SMTP_*`, `MAIL_FROM`, `SMS_*`, `SHAM_CASH_*`, `GOOGLE_CLIENT_ID` | see [INTEGRATIONS.md](INTEGRATIONS.md) |
| `STORAGE_LOCAL_DIR` | absolute path outside the web root, e.g. `/var/lib/cinema/uploads` |
| `BACKUP_DIR` | absolute path, e.g. `/var/lib/cinema/backups` (mode `0700`) |
| `BACKUP_ENCRYPTION_KEY` | ≥ 32 random characters — **store a copy in a password manager**; backups cannot be decrypted without it |
| `PG_DUMP_PATH`, `PG_RESTORE_PATH` | full paths if the tools are not on `PATH` (e.g. `C:\Program Files\PostgreSQL\16\bin\pg_dump.exe`) |
| `SEED_SUPERADMIN_*` | the initial Super Admin; `SEED_SAMPLE_DATA=false` |
| `CINEMA_TIMEZONE` | `Asia/Damascus` |

Generate secrets with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"`. Never commit `api/.env`.

## 5. Process supervision

### Linux — systemd

```ini
# /etc/systemd/system/cinema-api.service
[Unit]
Description=Cinema Booking API
After=network.target postgresql.service

[Service]
Type=simple
User=cinema
WorkingDirectory=/opt/cinema-booking-platform/api
ExecStart=/usr/bin/node dist/main.js
Restart=always
RestartSec=3
Environment=NODE_ENV=production
NoNewPrivileges=true
ProtectSystem=full
ReadWritePaths=/var/lib/cinema

[Install]
WantedBy=multi-user.target
```

```bash
sudo useradd --system --home /opt/cinema-booking-platform cinema
sudo mkdir -p /var/lib/cinema/{uploads,backups} && sudo chown -R cinema: /var/lib/cinema && sudo chmod 700 /var/lib/cinema/backups
sudo systemctl daemon-reload && sudo systemctl enable --now cinema-api
journalctl -u cinema-api -f      # structured JSON logs
```

### Windows — NSSM (or PM2)

```powershell
nssm install CinemaAPI "C:\Program Files\nodejs\node.exe" "dist\main.js"
nssm set CinemaAPI AppDirectory C:\cinema-booking-platform\api
nssm set CinemaAPI AppEnvironmentExtra NODE_ENV=production
nssm set CinemaAPI AppStdout C:\cinema-booking-platform\logs\api.log
nssm set CinemaAPI AppStderr C:\cinema-booking-platform\logs\api-error.log
nssm start CinemaAPI
```

Cross-platform alternative: `npm i -g pm2 && pm2 start dist/main.js --name cinema-api && pm2 save` (plus `pm2 startup` on Linux or `pm2-windows-startup` on Windows).

## 6. Reverse proxy

### nginx

```nginx
server {
    listen 443 ssl http2;
    server_name cinema.example.com;

    ssl_certificate     /etc/letsencrypt/live/cinema.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/cinema.example.com/privkey.pem;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;

    root /opt/cinema-booking-platform/client/dist;
    index index.html;
    gzip on;
    gzip_types text/css application/javascript application/json image/svg+xml;

    # Hashed build assets can be cached for a year
    location /assets/ { expires 1y; add_header Cache-Control "public, immutable"; }

    location /api/ {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 120s;          # report exports and backups
        client_max_body_size 210m;        # trailer uploads (UPLOAD_MAX_VIDEO_MB=200)
    }
    location /uploads/ {
        proxy_pass http://127.0.0.1:3000;
    }
    # SPA routes
    location / { try_files $uri /index.html; }
}
server { listen 80; server_name cinema.example.com; return 301 https://$host$request_uri; }
```

**Caddy** equivalent: `cinema.example.com { root * /opt/cinema-booking-platform/client/dist; reverse_proxy /api/* 127.0.0.1:3000; reverse_proxy /uploads/* 127.0.0.1:3000; try_files {path} /index.html; file_server; encode gzip }` (automatic HTTPS).

**IIS:** host `client\dist` as the site, install URL Rewrite + ARR, add reverse-proxy rules for `^api/(.*)` and `^uploads/(.*)` to `http://localhost:3000/{R:0}`, and a fallback rule rewriting non-file requests to `/index.html`. Raise `maxAllowedContentLength` for trailer uploads.

The scanner uses the camera through `getUserMedia`, which browsers only allow on **HTTPS** (or `localhost`).

## 7. Operations

| Task | How |
|---|---|
| Health check | `GET /api/health` runs `SELECT 1` and returns `{ "status": "ok", "time": … }`; any non-200 means the API or database is down — point your uptime monitor here |
| Logs | JSON lines on stdout (`journalctl`, NSSM log files); every request has an `X-Request-Id` |
| Backups | Admin → Backups → *Create encrypted backup*. V1 has no automatic schedule by design; agree a manual routine (e.g. daily before opening). Copy `BACKUP_DIR` off-site regularly — it only holds encrypted files. |
| Restore | Admin → Backups → *Restore* (permission `backups.restore`; type `RESTORE` to confirm). A safety backup is taken first and the result is verified and audited. |
| Maintenance | Admin → Maintenance: schedule a window; customers see a maintenance page, staff keep working. |
| Upgrades | Take a backup → replace the code → `cd api && npm ci && npm run db:migrate && npm run build` → `cd ../client && npm ci && npm run build` → restart the service. |
| Rotate `JWT_ACCESS_SECRET` | Restart with the new value; access tokens expire within 15 minutes and refresh sessions keep working. |
| Rotate `OTP_SECRET` | Pending one-time codes become invalid; users simply request a new code. |
| Rotate `BACKUP_ENCRYPTION_KEY` | Older backups need the old key — keep both until those backups age out of retention. |

## 8. Scaling notes

The V1 target (one cinema, one hall) is comfortably served by one API process. If you run more than one:

- set `JOBS_ENABLED=false` on all but one instance (the jobs are idempotent, but one scheduler is enough);
- rate limits are kept in memory per instance — put the instances behind sticky sessions or move the throttler to a shared store;
- seat-locking correctness does not depend on the number of instances: it is enforced by PostgreSQL (partial unique index, row locks, exclusion constraint).

## 9. Production checklist

- [ ] HTTPS with HSTS; HTTP redirects to HTTPS
- [ ] `NODE_ENV=production`, mock payments disabled, sample data not seeded, Swagger disabled (or protected)
- [ ] Strong unique secrets; `api/.env` readable only by the service user
- [ ] PostgreSQL not exposed publicly; API port reachable only from the proxy
- [ ] Super Admin password changed; staff accounts created with least privilege
- [ ] SMTP, SMS and (when ready) Sham Cash verified end-to-end — see [INTEGRATIONS.md](INTEGRATIONS.md)
- [ ] Cinema identity, WhatsApp number, fees/taxes, hold duration and ticket policy reviewed in Settings
- [ ] First encrypted backup created, downloaded and the encryption key stored safely
- [ ] Scanner tested on the staff phones over HTTPS, including offline mode and sync
