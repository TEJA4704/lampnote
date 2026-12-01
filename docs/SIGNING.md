# Trusting the download

Lampnote's installer is **not signed with a paid code-signing certificate**. Those cost money every year, and this is a free project. This page says plainly what that means, how to check a download anyway, and the free routes being followed to remove the Windows warning.

## What you will see

When you run a freshly downloaded `Lampnote-Setup-x.y.z.exe`, Windows SmartScreen shows a blue box: "Windows protected your PC". That box appears for every program from a publisher Windows does not yet know. It is not a virus finding.

Choose **More info**, then **Run anyway**.

## How to check that a download is genuine

Every release is built by GitHub Actions from the source in this repository (`.github/workflows/release.yml`). Nobody builds it on a private computer. Two things are published with it:

**1. Checksums.** `SHA256SUMS.txt` on the release page lists the SHA-256 of each file. In PowerShell:

```powershell
Get-FileHash ".\Lampnote-Setup-0.1.0.exe" -Algorithm SHA256
```

The value must match the line in `SHA256SUMS.txt`.

**2. A build record (provenance).** GitHub signs a statement that says: this exact file was built by this workflow, from this commit, in this repository. With the [GitHub CLI](https://cli.github.com):

```powershell
gh attestation verify ".\Lampnote-Setup-0.1.0.exe" --repo TEJA4704/lampnote
```

A pass means the file is the one GitHub built from the public source, unchanged. This check is stronger than a certificate in one way: a certificate says who the publisher is, while the build record says which source the file came from.

Build records are made only while the repository is public (a GitHub limit for free accounts). Every release from 0.1.0 on has one.

Before a release is published, the same workflow runs the installer on a clean Windows machine, confirms Windows lists Lampnote as installed, and runs the automated checks on the installed copy.

## Free routes to an installer without the warning

None of these costs money. Each needs a step that only the project owner can take, so they are listed with their state.

| Route | What it gives | State |
|---|---|---|
| **SignPath Foundation** | A real code-signing certificate, free for open-source projects. Files are signed on SignPath's servers from the GitHub build, so SmartScreen sees a known publisher. | Not applied yet. The repository is public with an MIT licence, which their terms ask for. Still needed: two-step sign-in on GitHub and an application at signpath.org. |
| **Microsoft Store** | Microsoft signs the package and installs it with no warning. Registration for individual developers has been free since September 2025. | **Live since 1 Dec 2026:** [Lampnote in the Microsoft Store](https://apps.microsoft.com/detail/9P1G1VPRG11S). This is the install with no warning. See [STORE.md](STORE.md). |
| **winget** | `winget install Lampnote`. Windows' own package manager downloads the installer and checks its hash. | Works today through the Store: `winget install 9P1G1VPRG11S --source msstore`. A separate entry in `microsoft/winget-pkgs` for the GitHub installer is not submitted. |
| **Scoop** | `scoop install lampnote` from a small "bucket" file in this repository. | Not set up. The public release it needs exists. |

A self-signed certificate is not on the list on purpose. It would make the file look signed without proving anything, and each user would have to install the certificate by hand.

## If SignPath approves the project

SignPath asks every project it signs for to publish a code signing policy. This is the draft; it takes effect only when signing starts.

- **What is signed:** only installers built by `.github/workflows/release.yml` from a tagged commit on the `main` branch of this repository.
- **Who can approve a release:** the repository owner.
- **Reviews:** changes from other people are reviewed by the owner before they are merged.
- **Privacy:** Lampnote has no telemetry and no account. It contacts the internet only when you ask it to: the AI helper with a service you chose, a picture you allowed, a link you clicked, or Git pull and push.

## For the owner: order of work

1. Done on 30 Nov 2026: the repository is public and release 0.1.0 is out with its installer, checksums and build record. For a later release: raise `version` in `package.json`, push a `v<version>` tag, wait for the workflow, then publish the draft release it leaves.
2. Turn on two-step sign-in for the GitHub account if it is off.
3. Apply to SignPath Foundation. When approved, add their signing step to the release workflow between "build" and "checksums".
4. Submit to winget, which needs only the release address and its hash.
5. Optional: the Microsoft Store, for people who prefer to install from there.
