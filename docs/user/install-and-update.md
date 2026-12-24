# Install and update

This page shows how to install T3Lab Harness with one command, how the app gets new versions, and how to turn updates off or choose the beta channel.

**Installing needs no admin rights.** The installs are for your own user. The one exception is the Linux `.deb` option, which installs for the whole system with `sudo apt`.

## Install with one command

### Windows

Open PowerShell and run:

```powershell
$env:T3LAB_VERSION='0.2.1-beta.4'; irm https://harness.t3lab.space/install.ps1 | iex
```

There is no stable release yet. [harness.t3lab.space/app](https://harness.t3lab.space/app) shows this command for the newest beta. Without `$env:T3LAB_VERSION` the script installs the newest stable release, or the newest beta while there is no stable one.

The same page has a **Use on desktop** button that downloads the installer. When the download ends, press **Save**. The page then lists what is left: open the file from your downloads, choose **Keep** if the browser holds it back (the builds are unsigned; Edge asks for ⋯, **Keep**, **Show more**, **Keep anyway**), answer Windows with **More info** and **Run anyway**, and wait for the page to connect. When T3Lab already runs on the PC, the button says **Connect**.

Chrome, Edge and Firefox ask before a website may reach a program on your PC. The page asks only after you press **Use on desktop** or **Connect**: choose **Allow**. If you chose Block, the page says "The browser is blocking the connection" and shows how to allow it again; **Open in a window** opens the app's own window, which needs no permission. Once the page is connected, **Install as app** (Chrome and Edge) keeps T3Lab in its own window. The page has switches for English or Vietnamese and light or dark in its top right corner.

The script finds the release, downloads the installer and checks its SHA-256 against `SHA256SUMS.txt` from the same release. If the check fails, nothing is installed. Then the script runs the installer for your user without questions and starts the app.

### macOS and Linux (not available yet)

**There are no released files for macOS or Linux yet.** The command below does not work today. Only Windows can be installed now.

Once a release has files for your system, open a terminal and run:

```sh
# Does not work yet: no release has a file for macOS or Linux.
curl -fsSL https://harness.t3lab.space/install.sh | sh
```

- **macOS** (Apple silicon only): the script copies the app to `~/Applications`. It removes the download flag from that app only.
- **Linux** (x86_64 only): the script installs the AppImage as `~/.local/bin/t3lab-harness` and adds a menu entry. Some systems need FUSE 2 for AppImages (Ubuntu 22.04 and later: `sudo apt install libfuse2`). With `--deb`, it installs the `.deb` with `sudo apt` instead, and asks for your password.

The script stops with a message if the release has no file for your system. Then wait for a release that has it. The release process builds the macOS file but does not build Linux files yet.

## Options

The macOS and Linux options, and the portable build, are for later: no release has those files yet.

On Windows, the piped command cannot take parameters, so set the options as environment variables first. You can also run `install.ps1` as a file and pass the parameters. On macOS and Linux, pass the options after `sh -s --`, as the example below shows, or set the environment variables.

| Windows (`install.ps1`) | macOS and Linux (`install.sh`) | What it does |
|---|---|---|
| `$env:T3LAB_VERSION = '0.2.1-beta.4'` or `-Version 0.2.1-beta.4` | `T3LAB_VERSION=0.2.1` or `--version 0.2.1` | Installs that version. The default is the newest stable release, or the newest beta while there is no stable one. |
| `$env:T3LAB_PORTABLE = '1'` or `-Portable` | not available | Unzips the portable build instead of running the installer. Not available yet: no release has the portable zip. |
| `$env:T3LAB_DIR = 'D:\T3Lab'` or `-InstallDir D:\T3Lab` | not available | The folder for the portable build. The default is `%LOCALAPPDATA%\T3Lab\Harness-portable`. |
| `$env:T3LAB_NO_START = '1'` or `-NoStart` | `T3LAB_NO_START=1` or `--no-start` | Does not start the app at the end. |
| not available | `T3LAB_DEB=1` or `--deb` | Linux only: installs the `.deb` instead of the AppImage. |

Examples:

```powershell
$env:T3LAB_VERSION = '0.2.1-beta.4'
$env:T3LAB_NO_START = '1'
irm https://harness.t3lab.space/install.ps1 | iex
```

```sh
# Does not work yet: no release has a file for macOS or Linux.
curl -fsSL https://harness.t3lab.space/install.sh | sh -s -- --version 0.2.1
```

## Download the installer yourself

Every release is on the [GitHub Releases page](https://github.com/thanhtranarch/t3lab_harness/releases). For Windows you can download:

- `T3Lab-Harness-<version>-setup-win-x64.exe`: the installer. It installs for your user only, with no admin rights.
- `T3Lab-Harness-<version>-portable-win-x64.zip`: the portable build. The releases so far do not have it. See [Portable build](#portable-build).

Check the file against `SHA256SUMS.txt` on the same page before you run it.

## Windows SmartScreen

The Windows builds are not signed with a publisher certificate yet. On the first install, Windows SmartScreen can show "Windows protected your PC".

1. Check the SHA-256 of the file against `SHA256SUMS.txt` on the release page. It must match.
2. Choose **More info**, then **Run anyway**.

## Automatic updates

With **Update automatically** on (the default), the app does this by itself:

1. It checks for a new version 30 seconds after it starts. After that it checks once a day.
2. If there is a newer version, it downloads it in the background and checks its signature.
3. When the download is verified, **Restart to update** appears in the left rail and in **Settings → About and updates**.

The app never installs a new version without your click.

## Restart to update

Press **Restart to update** in the left rail or in **Settings → About and updates**.

- If an agent run is in progress, the app asks you to wait for it or to stop it. It does not stop a run without asking.
- Then the app closes, installs the update and starts again with the new version.

## Turn automatic updates off

- To stop the automatic checks and downloads, turn off **Update automatically** in **Settings → About and updates**. The **Check for updates** button still works when you press it.
- Your IT team can turn updates off for every user with the policy field `updates: "off"`. Then the app makes no update check, download or install. The switch and the **Check for updates** button are disabled, and the app says your organization manages updates. See [IT deployment](../it-deployment.md).

## Beta channel

Beta gets test versions first. Use it on one PC before you use a new version in the office.

1. Open **Settings → About and updates**.
2. Under **Channel**, choose **Beta**.

There is no stable release yet. The app starts on **Stable**, where a check fails until the first stable release is out, so choose **Beta** to get updates today.

Beta versions have tags such as `0.3.0-beta.1`. The app never installs an older version. If you switch from Beta back to Stable, you keep your beta until a newer stable version is out.

Your IT team can allow only one channel with `updates: "stable"` or `updates: "beta"`. Then the channel switch is locked.

## Portable build

No release has the portable zip yet. This is how it works once one does.

The portable build does not update itself. It can check for a new version and show a link to the new portable zip.

To update it:

1. Download the new portable zip (or use `install.ps1 -Portable`).
2. Close the app.
3. Unzip the new version over the same folder. The `data` folder next to the program is kept.

## Problems

- **The app or the page does not connect.** Right-click the T3Lab icon in the tray and choose **Check set-up**: it lists what is wrong on this PC and has one button for each fix. See [Diagnostics](diagnostics.md#check-set-up).
- **"Updates are off: ..."** This build has no update address or no updater key. Official releases have both. Development builds do not.
- **A folder opens and the page stays on "Connecting to T3Lab".** 0.2.1-beta.3 opens a folder instead of the browser tab that connects the page. Right-click the T3Lab icon in the Windows tray (next to the clock) and choose **Open in a window (offline)**: the same app opens in its own window. 0.2.1-beta.4 opens the tab.
- **"Could not read the release".** The command has no version and there is no stable release yet, or the version is wrong. Use the command from [Windows](#windows).
- **"SHA-256 mismatch".** The download does not match the release. Nothing was installed. Try again later. If it still fails, report it.
- **"release vX has no ...".** The release does not have a file for your system yet. Use the release page or another version.

For the release process, see [docs/release.md](../release.md).
