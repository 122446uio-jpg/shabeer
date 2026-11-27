# Shabeer AI Video Maker v6 — Hybrid Deployment Plan

## What this upgrade changes
- The existing local Python/FFmpeg rendering engine remains the rendering engine.
- The dashboard now has a responsive workspace layout and six selectable themes.
- The selected theme is stored in the current browser's local storage.
- AUTO Background now prepares per-scene stock clips, exposes individual video previews, and only starts final rendering after the user approves the preview set. The approved voiceover and background are reused for final rendering.
- Existing UI element IDs and the current `/api/...` workflow are retained.

## Important: domain deployment is not enabled by this ZIP alone
The current application is a single-process local Python HTTP server. It binds to `127.0.0.1:8765`, opens a local browser, and expects local folders, FFmpeg and Windows-oriented assets. It does not yet provide production authentication, a remote worker protocol, TLS termination, or a secure public API. Do not expose this server directly to the public internet.

## Recommended hybrid topology
1. **Public domain / VPS:** host the web dashboard behind HTTPS and a reverse proxy.
2. **Private render worker:** keep FFmpeg, Whisper, rembg, media folders and rendering on the user's Windows PC or a dedicated GPU machine.
3. **Secure connection:** connect the worker to the cloud through an outbound-only private tunnel or authenticated message queue. Do not publish port 8765 openly.
4. **Job and asset storage:** use a database for users/jobs and private object storage for uploaded media and finished videos. Apply per-user quotas and expiration policies.
5. **Security before launch:** implement user authentication, authorization on every job/file endpoint, request size limits, upload validation, rate limits, secret management, CSRF protection where applicable, and HTTPS.

## Suggested implementation phases
- Phase A (included): dashboard redesign, theme selector, responsive layout, workspace navigation, and AUTO scene-preview/approval workflow.
- Phase B (required before domain launch): split web API from render worker; add authentication and job persistence; replace local-only file paths with managed storage.
- Phase C: deploy the web/API service to a VPS, connect the private worker, configure the domain and HTTPS, then test concurrent jobs and recovery after restart.

## Running the current local build
1. Extract the ZIP into a folder on Windows.
2. Install the Python requirements using the existing `install.bat` if needed.
3. Ensure FFmpeg and the other existing dependencies are installed as required by the project.
4. Run `run.bat`.
5. Open `http://127.0.0.1:8765` if the browser does not open automatically.

The domain/VPS and remote-worker phases are intentionally not claimed as completed in this local ZIP. They require infrastructure credentials, a domain, a server and additional security/worker implementation.
