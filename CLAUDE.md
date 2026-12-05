# kylerbooth.com

- Static site on Netlify (project astonishing-bonbon-4cb178). Pushing to `main` deploys automatically. If a deploy shows "Skipped", Netlify credits ran out.
- The home page is a "magic word" gate: typing PLEASE opens `/directory/`.
- **Keep `/directory/index.html` up to date.** Whenever a new page is added (or one is renamed or removed), update the `PAGES` array there in the same commit.
- Keep the WSOP pages (`/wsop/`, `/wsop/tv/`, `/wsop/host/`) OUT of the directory: it is a surprise party. Only add them back if Kyler says so.
- Bundle changes into as few pushes as possible; each deploy uses credits.
