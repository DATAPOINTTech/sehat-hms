# Cloudflare D1 API (Migration in progress)

This folder contains a Cloudflare Worker + D1 setup. The PHP API is still the complete API.
The Worker currently provides only:

- `GET /api/health`
- `GET /api/doctors`
- `GET /api/panels`
- `GET /api/patients` (list and search)

Other endpoints return `501` until they are moved. **Do not point the live frontend at this Worker yet.**

## Use the PHP API on Vercel with D1

You can keep the PHP API on Vercel. The PHP app uses Cloudflare's D1 HTTPS API through its PDO adapter; this is different from a direct D1 Worker binding and can be slower because SQL queries make network requests.

1. In Cloudflare, create the D1 database and apply the schema using the D1 migration steps below. Import existing data if needed.
2. In Vercel, create a backend project with **Root Directory** set to `backend` (this folder contains `vercel.json`).
3. In the Vercel backend project's **Settings → Environment Variables**, add these server-only values for the Production environment:
	- `D1_ACCOUNT_ID`
	- `D1_DATABASE_ID`
	- `D1_API_TOKEN` — use a Cloudflare token with only the required D1 edit permission.
4. If the backend uploads lab reports to R2, also add the `R2_*` variables from `backend/.env.example`.
5. Deploy the backend. Then open `https://YOUR-BACKEND-DOMAIN/api/health`; the response should say `Cloudflare D1 Connected`.
6. In the Vercel project for the frontend, set `NEXT_PUBLIC_API_URL` to `https://YOUR-BACKEND-DOMAIN/api`, then redeploy the frontend.

Keep D1 credentials only in the backend project's Vercel environment variables. Never add them to frontend settings with a `NEXT_PUBLIC_` prefix, or commit them to Git. For local SQLite development, leave the D1 variables empty in your local `.env`.

## Production safety warning

This project still needs server-side authorization on every protected API route. The frontend permission guard alone does not protect the data API, and demo accounts/passwords must be replaced. Use synthetic data for deployment testing; do not put real patient data into production until authorization, account security, CORS restrictions, backups, and applicable healthcare privacy requirements have been reviewed.

## 1. Create a D1 database

Install a current Node.js LTS version, then open a terminal in this folder and install the Worker tools:

```sh
npm install
npx wrangler login
npx wrangler d1 create sehat-hms
```

Cloudflare prints a `database_id`. Copy it into `wrangler.toml`, replacing the all-zero placeholder ID.

## 2. Create the tables

For local development, run:

```sh
npm run db:migrate:local
npm run dev
```

For the Cloudflare database, run this only after checking that the database ID is correct:

```sh
npm run db:migrate:remote
```

The first migration creates the D1 tables and indexes. It does not copy data from `backend/data/hms.sqlite` and does not add demo records.

## Copy existing SQLite data (optional)

Do this only after the D1 schema migration, and use a new/empty D1 database. First, make a private backup of the SQLite file. Then, from this folder, export rows using PHP with `pdo_sqlite` enabled:

```sh
php scripts/export-sqlite.php ./hms.private.sql
```

Review the row counts printed by the script. Import the private file:

```sh
npx wrangler d1 execute sehat-hms --remote --file=./hms.private.sql
```

The export contains sensitive medical and staff data. It is ignored by Git, but delete it securely after validating the import. Do not upload it or paste its contents into chat. For a large database, test the import on a staging database first; D1 has query and request-size limits.

## 3. Deploy the Worker

```sh
npm run deploy
```

Wrangler prints the Worker URL. Check its `/api/health` path. It should report `Cloudflare D1 Connected`.

## Data and production safety

- Back up the SQLite database before migration. It may contain private patient and staff information.
- Keep database exports outside Git. Do not send exports or patient data in chat.
- Import data into a new D1 database first, then compare row counts and test the important workflows.
- Do not point `NEXT_PUBLIC_API_URL` at the Cloudflare Worker until all routes have been migrated and tested. When using PHP on Vercel, point it at the Vercel PHP API URL instead.
- The PHP D1 adapter is a compatibility path over HTTPS. For better latency, the long-term option is to move all routes to the Worker and use its native D1 binding.
- The Worker currently does not use R2 for reports. Add an R2 bucket binding before moving lab upload endpoints.
- Configure access control and secret values before production. Existing frontend-only route protection is not a replacement for API authorization.

## Migration status

The schema is based on the latest tables and columns in `backend/init_db.php`. D1 is not a SQLite file that the PHP/Vercel runtime can open with a normal PDO connection. The PHP app uses a REST adapter; the Worker uses D1's native binding. The Worker conversion is staged: port the write workflows and remaining routes, then add a controlled data import and cutover plan.
