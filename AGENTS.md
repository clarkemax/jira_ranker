# Repository Guidelines

## Project Structure

Jira Ranker is a single-page app with an Electron desktop wrapper. Source files and assets live at the repository root.

- `index.html` defines the queue and settings views, and `style.css` styles them.
- `app.js` manages Jira settings, issue loading, drag-and-drop ranking, and synchronization.
- `main.js` creates the Electron window and configures navigation and request handling.
- `sortable.min.js` is the vendored SortableJS asset. Preserve its load order before `app.js` in `index.html`.

## Development and Build Commands

Run these commands from the repository root.

- `npm ci` installs the locked Electron and packaging dependencies.
- `npm start` launches the desktop app for local development.
- `npm run build` packages a portable Windows executable under `dist/`. The build configuration references `build/icon.ico`, which is missing from the tracked files.
- `./build.ps1` creates `jira_ranker.zip` from the four browser assets and pauses when finished.

## Coding Style and Naming

Match the surrounding code. Use four-space indentation in `app.js`, HTML, and CSS, and two spaces in `main.js`. Use camelCase for JavaScript functions and variables and kebab-case for CSS classes and DOM IDs. Reuse existing CSS custom properties and follow the Russian wording in user-facing UI. The repository has no configured linter or formatter.

## Testing

The repository has no automated test suite or coverage threshold. Run `node --check app.js` and `node --check main.js` for syntax checks. Launch the app and smoke-test the affected workflow. For ranking changes, verify issue loading, drag-and-drop, and synchronization against a test Jira project. Keep personal access tokens and sensitive Jira data out of commits, screenshots, and shared logs.

## Commits and Pull Requests

Git history contains only `Initial commit`. Use short, imperative subjects such as `Fix rank order after reload`. In pull requests, summarize the behavior change and list the checks you ran. Link the relevant issue when available and include screenshots for visible UI changes.
