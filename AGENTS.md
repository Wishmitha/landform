# Landform workflow

- Keep development on `dev` and leave `main` empty unless the user directs otherwise.
- Verify changes before committing. For atlas changes, run `npm run build` and, with Vite on localhost:5173, `npm test`, `npm run test:boundaries`, `npm run test:pairs` and `npm run test:global`.
- Review the diff and update `.gitignore` for unnecessary local files. Keep the runtime assets in `public/admin/` tracked.
- Once checks pass, commit the requested changes and push to `origin/dev`. Verify that the remote commit matches the local commit.
