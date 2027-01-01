# feroz-ssh User Guide

feroz-ssh is an SSH client for Windows and Linux: you organize your connections in folders and open each one in a terminal tab. It also transfers files over SFTP and SCP.

## Install

1. Run `feroz-ssh-0.4.2-instalador.exe`. First, [check the file](#check-the-file-before-installing).
2. The installer is not digitally signed, so Windows may show "Windows protected your PC". Only continue (**More info** → **Run anyway**) if the file came from a source you trust.
3. Choose the folder if you want, and finish. Installation is for your user account only.

## Check the file before installing

SHA-256 is the installer's "fingerprint". If the file is replaced or corrupted in transit, the value changes.

1. Ask whoever sent the installer for the SHA-256, preferably through another channel (if the file came via cloud storage, receive the hash via messaging).
2. Open the installer's folder, right-click an empty area, and choose **Open in Terminal** (or, with `Shift`, **Open PowerShell window here**).
3. Run the command using the filename you received:

```powershell
(Get-FileHash .\feroz-ssh-0.4.2-instalador.exe).Hash
```

4. Compare it with the value you received. Uppercase and lowercase do not matter. To avoid comparing by eye, replace `PASTE_HERE` with the received value; the result should be `True`:

```powershell
(Get-FileHash .\feroz-ssh-0.4.2-instalador.exe).Hash -eq 'PASTE_HERE'
```

**If it is different (`False`), do not install.** Delete the file and ask for it again.

Checking the hash proves the file matches what the sender provided. It does not replace trusting the sender.

## Install on Linux

There are two packages for 64-bit (x86_64) computers. Check the file before using it:

```bash
sha256sum feroz-ssh-0.4.2-linux-amd64.deb
```

Compare the result with the SHA-256 you got from the sender. **If it differs, do not install it.**

**`.deb` package** (Debian, Ubuntu, Linux Mint). Adds the app to the applications menu:

```bash
sudo apt install ./feroz-ssh-0.4.2-linux-amd64.deb
```

To remove it: `sudo apt remove feroz-ssh`. Your connections stay in `~/.config/feroz-ssh`.

**AppImage** (nothing to install; you run the file):

```bash
chmod +x feroz-ssh-0.4.2-linux-x86_64.AppImage
./feroz-ssh-0.4.2-linux-x86_64.AppImage
```

If you get a FUSE error, install `libfuse2` (`libfuse2t64` on Ubuntu 24.04 or newer).

On Linux, passwords are only saved when a system keyring is available (GNOME Keyring or KWallet). Agent login uses `ssh-agent` (the `SSH_AUTH_SOCK` variable).

## Update

The app does not auto-update, but it tells you: on startup it asks GitHub and, if there is a new version, shows **Version X available** in the bottom bar, which opens the download page. None of your data is sent (GitHub sees your IP address, as with any website). To turn it off, uncheck **Tell me when a new version is out** in **Preferences**.

To install a new version, export a backup, close the app, and run the new installer over the existing installation. Your connections remain intact. The installed version is shown in **About**.

## First connection

1. Click **New connection** (the **+** button at the top of the sidebar, or `Ctrl+Shift+T`).
2. Choose how to sign in: **Password**, **Key**, or **Agent**.
3. Fill in **Host**, **Port** (22 by default), and **Username**. **Name**, **Folder**, and **Notes** are optional.
4. **Save & connect** stores the connection in the list and opens the terminal. **Connect only** opens without saving, for a one-off session. **Save** stores without connecting.

To open a saved connection, double-click it, or select it and press `Enter`. If the password is missing, the app prompts for it.

With **Connect only**, nothing is saved. A password entered when opening a saved connection is not stored either: to save it, edit the connection.

If a saved connection fails, you can pick another authentication method (password, key or agent) in the same window. Check **Use this method from now on** to save the change (with the typed password) once it connects. While **Connecting…**, the first **Cancel** only stops the attempt; the second one closes the window.

### The server key prompt

The first time you connect to a server, **First connection to this server** appears with a **fingerprint**. It identifies the server. If possible, verify it with the server administrator and click **Trust & connect**.

If **This server key has changed** appears later, the connection is blocked. This could be a server reinstall or someone impersonating it. Confirm with the administrator before clicking **Remove old key**.

## Authentication methods

| Method       | When to use                                                    | What to provide                                   |
| ------------ | -------------------------------------------------------------- | ------------------------------------------------- |
| **Password** | Standard username and password                                 | Password                                          |
| **Key**      | You have a private key file (OpenSSH, PEM, or PuTTY `.ppk`)    | The file (**Browse…**) and its passphrase, if any |
| **Agent**    | Your keys are already loaded in Pageant or the system `ssh-agent` | Nothing                                           |

If the server asks for a code (two-factor authentication, for example), the app displays the prompt during connection.

## Quick connect and search

- In **user@host:port**, type the address and press `Enter` or click the arrow. The connection dialog opens pre-filled. The port is optional. For IPv6 with a port, use `[address]:port`.
- In **Search connection**, type part of the name, host, or username. When only one connection matches, `Enter` connects to it. **X** or `Esc` clears the search.

## Organize

- **New folder:** button at the top of the sidebar. Folders can be nested inside folders.
- **Move:** drag the connection or folder into another folder. Dropping on empty space moves it to the root. The right-click menu also has **Move to…**.
- **Favorites:** right-click → **Add to favorites**. Favorites appear at the top.
- **Duplicate:** right-click → **Duplicate**. Opens a copy for you to adjust and save. The saved password is copied only if the host, port, user, and sign-in method (and key file) stay the same.
- **Edit:** click the pencil icon, press `F2`, or use the right-click menu.
- **Delete:** `Delete` key or right-click → **Delete…**. The app asks for confirmation. Deleting a folder deletes everything inside it, including saved passwords, and **cannot be undone**.

When editing, leaving the password field blank keeps the saved password. To remove it, check **Delete saved password**. The saved password is never shown on screen again. If you change the authentication method, any password that no longer applies is discarded.

## Using the terminal

Each connection opens in a tab. To close it, use the tab's close button, middle-click, or `Ctrl+Shift+W`. Closing ends the session, so the app **asks for confirmation** if it is active. A tab that has already disconnected or failed closes immediately. Closing the app window with active sessions also asks for confirmation. If the connection drops or the session ends, click **Reconnect** in the tab banner: it reconnects in the same tab, preserving previous output. Saved connections use the stored password; otherwise, the app prompts again. Anything running on the server before the drop is not resumed.

| Shortcut                      | Action                  |
| ----------------------------- | ----------------------- |
| `Ctrl+Shift+T`                | New connection          |
| `Ctrl+Shift+W`                | Close tab               |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Next tab / previous tab |
| `Ctrl+1` to `Ctrl+8`          | Go to tab by number     |
| `Ctrl+9`                      | Go to last tab          |
| `Ctrl+Shift+C`                | Copy selected text      |
| `Ctrl+Shift+V`                | Paste                   |
| `Ctrl+Shift+F`                | Search the terminal     |

`Ctrl+Shift+F` (or right-click → **Find…**) searches the terminal text. `Enter` goes to the previous match, above; `Shift+Enter` to the next one, below; `Esc` closes.

Right-clicking inside the terminal shows **Copy**, **Paste**, and **Select all**. `Ctrl+C` and `Ctrl+V` are sent to the server, as in any terminal.

## Files (SFTP and SCP)

In a connected session, click **Files** on the terminal top bar to open the side panel:

- **Browse:** double-click a folder to open it; type a remote path and press `Enter`; **Back**, **Forward**, **Up one level**, **Refresh**, and **Show hidden** are in the header.
- **Actions:** **Upload** (or drag and drop files from your computer onto the panel), **Download** (or double-click/`Enter` on a file), **New folder**, **Rename** (`F2`), **`chmod`** (octal permissions such as `755` or `644`), and **Delete** (`Delete`, with confirmation). Rename, permissions, copy path, and delete are also in the right-click menu of each item.
- **Replacing:** if the file already exists on the server, the app asks before uploading (**Replace**, **Cancel** or, when the batch also has new files, **Skip existing**). If it cannot check, it says so and asks for the same confirmation. On download, the save dialog does the asking.
- **Cancel and errors:** the file that was already at the destination stays as it was. The app writes to a temporary (`.part`) file in the same folder and swaps it in at the end, so you need permission to create files in that folder and free space for the new one.
- **Transfer queue:** shows progress and protocol (**SFTP** or **SCP**), lets you cancel an active/queued transfer, and clear finished items.
- **SCP-only servers:** if the server refuses SFTP, the panel explains that SCP cannot browse folders and lets you upload or download by entering the full remote path. You can also trigger direct SCP transfers via the **SCP** button.
- **SCP-only servers without a shell** (common on network devices): there is no way to rename, so an upload writes straight to the destination, after confirmation. If it is cancelled or fails, the file on the server may be left incomplete. On failure the message warns you; on cancel there is no warning, so check the server.

## Appearance and preferences

On the bottom bar:

- **Appearance:** theme (**System**, **Dark**, **Light**) and style (**Amber** or **Lilac**).
- **Preferences:** terminal font, font size, scrollback lines, and language (**Português (Brasil)** or **English**).
- **Help:** the essentials of this guide and shortcuts, built into the app without needing internet.
- **About:** version, license, and project URL.

## Backup

Saved passwords are tied to your system user account on this computer. **To move to another computer or reinstall the system, make a backup.** Copying the data folder is not enough.

**Export** (backup button at the top of the sidebar):

1. To include passwords, set a **backup password** of at least 8 characters and repeat it. Without it, the file only stores folders and connections.
2. Click **Export** and choose where to save.

If you forget the backup password, there is no way to recover the passwords from the file. Private key files are **not** included in the backup: copy them separately.

**Import:** open backup, choose **Import**, then **Choose file**, enter the password if prompted, review the list, and confirm. New connections are added, existing ones are updated, and nothing is deleted.

Server host keys you previously trusted are not included in the backup. On a new computer, the app will ask you to confirm them again.

## Common issues

| Message                                            | What to check                                              |
| -------------------------------------------------- | ---------------------------------------------------------- |
| Incorrect username or password                     | Username and password; whether the server allows passwords |
| The server rejected the key                        | Username and whether the public key is authorized there    |
| The server did not accept any key from the agent   | Whether Pageant or ssh-agent is running with the key       |
| The agent did not respond (after about 10 seconds) | Close and reopen Pageant and load your key                 |
| Connection refused                                 | Host, port, and whether the SSH server is running          |
| Server not found                                   | Whether the address is spelled correctly                   |
| Connection timed out / Server unreachable          | Network, VPN, and firewall                                 |

## Where data is stored and how to uninstall

Data is stored in `%APPDATA%\feroz-ssh` (paste this path in File Explorer).

To uninstall, use **Settings** → **Apps**. **Your connections and passwords remain** in the data folder. To remove everything, delete that folder afterward.
