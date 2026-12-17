# Contributing

Use Node.js 20 or later. Run `npm ci` in the repository root, edit the source in `src/` and run `npm test`. The test command runs ESLint, the unit tests and the production build. Check the bundle with `node --check purgecord.user.js`.

- Include the generated `purgecord.user.js` when the build changes it. CI compares it with a fresh build. Use LF line endings for HTML and CSS so the Windows build matches Linux.
- Test deletion logic with synthetic messages and mocked API calls. Include checks for requests that must never be sent.
- Keep the installed userscript self-contained. Avoid runtime dependencies and remote code.
- Leave version changes to the release maintainer.

For UI work, `npm start` starts Rollup in watch mode. Use an isolated browser profile. Stop the development server when finished. Do not share real tokens, account IDs, private messages or network captures in bug reports.
