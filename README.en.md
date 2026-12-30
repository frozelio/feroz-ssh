# feroz-ssh

[Leia em português](README.md)

SSH client for Windows and Linux, with connections organized in folders and one terminal per tab.

- Sign in with password, private key, or agent (Pageant and ssh-agent)
- Server host key verification, blocking connections if the key changes
- Passwords encrypted on your computer
- Favorites, search, and quick connect
- Tabs with reconnect, and confirmation before closing an active session
- Built-in help
- Single-file backup
- Light and dark themes (plus English and Brazilian Portuguese UI)

![feroz-ssh: connections in folders, terminal and file panel (sample data)](docs/img/principal-en.png)

Current version: **0.4.0** (includes SSH terminal, connection manager, backup, and file transfer over SFTP and SCP).

## Install

**Windows:** run `feroz-ssh-<version>-instalador.exe`. The installer is not signed, so Windows may show a warning. First, [check the file's SHA-256](docs/GUIDE.en.md#check-the-file-before-installing). Step-by-step instructions are in the [user guide](docs/GUIDE.en.md).

**Linux (64-bit):** install the `.deb` or run the `AppImage`, as described in the [guide](docs/GUIDE.en.md#install-on-linux).

## Build from source

On Windows, with Git and Node.js (tested with version 26):

```powershell
npm ci
npm run dist
```

The installer is created in `dist/`. On Linux, use `npm run dist:linux` to build the `AppImage` and the `.deb`. To run without installing, use `npm run dev`. Details are in the [technical documentation](docs/TECNICO.md) (Portuguese).

## Contributing and reporting issues

Bugs and suggestions can be opened in the repository _issues_. Before submitting a change, run `npm test`, `npm run typecheck`, and `npm run lint`. Security issues must **not** be posted to public issues: see [SECURITY.md](SECURITY.md).

## Documentation

- [User guide](docs/GUIDE.en.md): how to use the app
- [Technical documentation](docs/TECNICO.md): how to build, test, and maintain (Portuguese)

## Source code and license

<https://github.com/frozelio/feroz-ssh>

Copyright (C) 2026 feroz. License [GPL-2.0-only](LICENSE), with no warranty of any kind. Dependency licenses are listed in `THIRD-PARTY-NOTICES`, generated alongside the installer.
