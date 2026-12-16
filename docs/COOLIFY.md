# Deploying Living Prague with Coolify

This guide deploys **Living Prague** to your own VPS managed by **Coolify** at `https://prague.alaventus.com` using [`docker-compose.coolify.yaml`](../docker-compose.coolify.yaml).

## 1. Prepare the 3D City Tiles (~135 MB)

Because baked 3D tiles (`web/public/city/`) are gitignored, choose one of two ways to provide them to the container's `living_prague_tiles` volume:

### Option A — Automatic download via `TILES_URL` (recommended)
1. Pack the baked Prague tiles once on your local machine (WSL / Linux / Git Bash):
   ```sh
   CITY=prague sh tools/pack-city.sh
   ```
   This creates `release/living-prague-city-<version>.tar` (~135 MB) and prints its SHA-256 checksum into `cities/prague/tiles.env`.
2. Upload that `.tar` file to a GitHub Release on `https://github.com/HarryMtv/living-prague/releases` (or any HTTPS storage / R2 / S3).
3. Copy the direct download URL and set `TILES_URL` (and optionally `TILES_SHA256`) in Coolify's Environment Variables.
4. On the first start, `deploy/coolify-start.mjs` downloads and extracts the tiles into the persistent `living_prague_tiles` volume automatically. Subsequent restarts and code redeploys skip downloading and start immediately.

### Option B — Direct upload to VPS volume (no GitHub Release needed)
Copy your local `web/public/city/` folder directly into the Coolify volume on your VPS (or switch `living_prague_tiles` in `docker-compose.coolify.yaml` to a host path like `/data/living-prague/city:/app/web/public/city:ro` and `rsync` tiles there once).

## 2. Create the Resource in Coolify

1. **Projects → Add New Resource → Public / Private Git Repository**
   - Repository: `https://github.com/HarryMtv/living-prague`
   - Branch: `main`
   - **Build Pack:** `Docker Compose`
   - **Docker Compose Location:** `/docker-compose.coolify.yaml`
2. **Domains (service `app`):**
   - Set Domain to: `https://prague.alaventus.com:8787`
   - At your DNS provider (or Cloudflare DNS), point `prague.alaventus.com` (`A` record) to your VPS IP.
3. **Environment Variables:**
   ```env
   CITY=prague
   PUBLIC_URL=https://prague.alaventus.com
   TRUST_PROXY=proxy
   GOLEMIO_API_KEY=your-golemio-api-key
   AIRCRAFT_PROVIDER=adsb.lol
   TILES_URL=https://github.com/HarryMtv/living-prague/releases/download/tiles-v1/living-prague-city-XXXX.tar
   TILES_SHA256=optional-sha256-from-tiles-env
   ```
   - If you enable **Cloudflare Proxy (orange cloud)** in front of Coolify, set `TRUST_PROXY=cloudflare`, add a Cache Rule for `/city/`, `/assets/`, `/media/`, `/api/history/block`, and turn off Rocket Loader & Email Obfuscation.
   - Note: `AIRCRAFT_PROVIDER=adsb.lol` is set by default for public deployments (since `adsb.fi` is personal/non-commercial only).
4. Click **Deploy**.

## 3. Verify After Deploy

- Health check: `curl -fsS https://prague.alaventus.com/api/health`
- Tiles loaded: `curl -fsS https://prague.alaventus.com/city/meta.json | head -c 200`
- SSE stream: `curl -sN -H 'accept-encoding: gzip' https://prague.alaventus.com/api/stream --max-time 5 | gunzip 2>/dev/null | head -c 80`
  *(If Traefik/proxy buffers gzipped SSE events, set `STREAM_GZIP=0` in Coolify Environment Variables and redeploy.)*
