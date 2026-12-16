# Pi Drive

Personal file upload and gallery web app hosted on **Vercel** or **GitHub Pages** that talks directly from your browser to a **Raspberry Pi** storage API exposed over **Tailscale Funnel**.

## Project Layout

- `index.html` (`/` or `/drive`) — Direct Drive & upload workspace (storage analytics, drag-and-drop + `Ctrl+V` paste uploader with speed/ETA, search/filter/sort, grid/list views, batch delete, image lightbox with zoom, and previews for video, audio, PDF, and text/code files).
- `home.html` (`/home`) — Overview landing page with live 3-hop architecture visualizer and feature showcase.
- `login.html` (`/login`) — Dedicated split-screen sign-in portal with clipboard paste, token visibility toggle, and browser-only Pi endpoint override.
- `setup.html` (`/setup`) — Live browser connection probe (`401` reachability + CORS verification) and interactive config generator.
- `assets/` — Shared configuration (`config.js`), theme/layout styles (`shared.css`), shared helpers (`shared.js`), and Drive logic (`drive.js`).
- `vercel.json` & `.vercelignore` — Clean-URL root static configuration (`/`, `/drive`, `/home`, `/login`, `/setup`) while excluding `pi/` and `tests/` from Vercel uploads.
- `pi/` — Raspberry Pi Flask API (`api.py`), `requirements.txt`, `webdrive-api.service`, `.env.example`, and local `.env` (gitignored).
- `tests/` — Automated unit and frontend verification tests.

## Part 1: Raspberry Pi Setup

1. **Generate a strong API token**

   ```bash
   openssl rand -hex 24
   ```

2. **Copy `pi/api.py` and `pi/.env` to `~/webdrive/` on the Pi and install Flask**

   ```bash
   sudo apt update && sudo apt install -y python3-flask
   ```

3. **Configure `~/webdrive/.env` and install the systemd service**

   Ensure `~/webdrive/.env` contains your `API_TOKEN` and `ALLOWED_ORIGIN` (your Vercel URL with no trailing slash), then create `/etc/systemd/system/webdrive-api.service` from `pi/webdrive-api.service` (which reads `EnvironmentFile=/home/prasanth/webdrive/.env`):

   ```bash
   sudo systemctl daemon-reload
   sudo systemctl enable --now webdrive-api
   sudo systemctl status webdrive-api
   ```

4. **Expose the API over HTTPS with Tailscale Funnel**

   ```bash
   curl -fsSL https://tailscale.com/install.sh | sh
   sudo tailscale up
   sudo tailscale funnel --bg 5001
   ```

   Copy the printed `https://...ts.net` URL.

## Part 2: GitHub & Vercel Direct Deploy

1. Open `assets/config.js` and replace `https://YOUR-PI-URL` with your Tailscale Funnel URL:

   ```js
   window.PI_DRIVE_CONFIG = {
     DEFAULT_API: "https://your-pi.tail1234.ts.net"
   };
   ```

2. Push to GitHub and connect the repo to Vercel (Framework Preset: **Other**, Root Directory: `./`), or deploy directly from the root folder:

   ```bash
   vercel --prod
   ```

3. Open `https://your-site.vercel.app`, visit `/setup` to probe your Pi connection, and sign in at `/login` using your Pi token to open the root Drive uploader (`/`).

## Verification

- Test the Pi API directly:

  ```bash
  curl -H "Authorization: Bearer YOUR_TOKEN" https://YOUR-PI-URL/api/files
  ```

- Run local automated tests:

  ```bash
  python3 -m unittest discover -s tests -v
  ```
