# Almanac

A self-hosted, local-first journal and to-do list for one person. Use it in the browser, in the terminal or on Android; it works offline and syncs through your own server.

![Almanac in the browser: a calendar and task list beside a day's journal, with events, tasks due, an equation, an interactive savings chart, meeting notes and Python code](docs/demo.png)

## Features

- **Daily journal** with LaTeX, code, images and interactive HTML figures
- **Tasks** from one line: `submit abstract fri #paper` sets the due date and category
- **Notes boxes** for meetings or reading, shown by day or by label
- **Calendar** of your past year, plus events from Proton Calendar or any ICS link
- **Papers:** paste an arXiv, DOI or ADS link to get a task named for the paper
- **Offline first:** every device keeps a full copy and merges edits when it reconnects
- **Claude** can read your journal and add to it over MCP (`almanac mcp`)

## Quick start

```sh
docker compose up -d --build
```

Open <http://localhost:8787>. To use it from your other devices over Tailscale:

```sh
tailscale serve --bg --https=8787 http://127.0.0.1:8787
```

## Terminal app

![The same day in the terminal app: calendar and task list on the left, the journal on the right, in a dark terminal](docs/demo-tui.png)

With Node 22.12 or newer:

```sh
npm ci
npm install -g ./tui
almanac --server https://<host>.<tailnet>.ts.net:8787
```

Press `?` to list the keys.

## Documentation

- [Features](docs/features.md): everything it does, and known limitations
- [Setup](docs/setup.md): deployment, calendars, ADS and the Android app
- [Terminal app](docs/terminal.md): keys, shell commands and Claude
- [How it works](docs/internals.md): architecture, sync and tests

## Development

```sh
scripts/node npm install
scripts/node npm test
scripts/dev                # http://127.0.0.1:5173
```

`scripts/node` runs a command in a Node 22 container, for hosts with an older Node.

## License

AGPL-3.0
