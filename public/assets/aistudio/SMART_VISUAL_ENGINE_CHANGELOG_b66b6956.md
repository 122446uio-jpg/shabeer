# Smart Visual Engine — Auto Scene Preview Upgrade

## Workflow
1. AUTO is the default background selection in the Create tab.
2. Generate first creates the voiceover (or uses uploaded audio), transcribes it with Faster-Whisper, and divides it into timed scenes.
3. Gemini creates short visual search queries when a Gemini key is configured. If Gemini planning is unavailable, the existing keyword fallback is used.
4. Each scene searches Pixabay, Pinterest, then Coverr. The chosen clips are downloaded, normalized/cropped/zoomed, and retained as individual preview MP4 files.
5. The UI displays a video preview for every scene, along with timing, query, source, dimensions and fallback status.
6. Final rendering does not begin until the user clicks **APPROVE ALL & RENDER**.
7. Approval reuses the exact voiceover, scene clips, and transcript from the preview. It does not repeat stock search or voice generation.
8. Only approved stock URLs are written to `used_stock.json`. Discarded previews do not consume stock URLs.

## Existing functionality retained
- 13 video styles and their preview videos
- 63 caption templates
- 30 Gemini voices
- Pixabay, Pinterest, Coverr, Wikimedia and Archive.org manual stock search options
- Character upload, background removal and saved characters
- Manual background selection and upload
- Existing FFmpeg rendering pipeline, job history, bulk-video controls and API-key settings
- Six dashboard themes and Midnight Pro default

## Notes / limitations
- AUTO scene preview/approval is available in the Create tab. Bulk mode currently blocks AUTO mode to avoid silently skipping the per-scene approval step; bulk mode remains available with manual/default backgrounds.
- If no suitable stock clip can be downloaded, the preview identifies the fallback clip/background. Review these entries before approving.
- Search quality and availability depend on provider API access, internet connectivity and provider terms.
- The app remains a local Windows/Python application. This change does not deploy the service to a public domain or add production authentication.
