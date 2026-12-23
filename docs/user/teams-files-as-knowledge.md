# Teams and SharePoint files as a knowledge source

Files that your team keeps in Microsoft Teams or SharePoint can be used as project knowledge without any extra connection. You sync the library to your PC with OneDrive, then add the synced folder to a knowledge base. T3Lab Harness reads it like any other folder on the disk. It does not sign in to Microsoft 365 and it sends nothing to Microsoft.

This is the first step of "Teams files as knowledge". A direct connection to one SharePoint site through the Microsoft Graph API is planned for later and needs an administrator's consent; this page does not need it.

## What you need

- A Teams channel or SharePoint site whose Files library you may open.
- OneDrive signed in on this PC (it comes with Windows and Microsoft 365).
- A project in T3Lab Harness.

## 1. Sync the library to your PC

1. In Teams, open the channel and its **Files** tab. In SharePoint, open the site's **Documents** library.
2. Press **Sync** in the toolbar. If a browser asks, allow it to open OneDrive.
3. Wait until the folder appears in File Explorer, under your company name, for example `C:\Users\you\Company\Tower A - Documents`.
4. Right-click the folder and choose **Always keep on this device**. Without this, OneDrive keeps files as online-only placeholders and the app can only read the ones you opened before.

Sync only the folder you need, not the whole library: a smaller folder is indexed faster.

## 2. Add the folder to a knowledge base

1. Choose the project, then open **Knowledge**.
2. Create a knowledge base (for example "Specifications"), or pick one.
3. Press **Add files or folder** and choose the synced folder.

A folder brings every PDF, Word (docx), Excel (xlsx) and text file in it, and DXF drawings and IFC models when the CAD/IFC formats part of the knowledge worker is installed. DWG files are not read; export DXF.

Agents now find the files with the knowledge search tool and cite the page.

## 3. Keep it up to date

OneDrive updates the folder when someone changes a file in Teams or SharePoint. The knowledge base does not follow by itself. Press **Re-index** in Knowledge to bring in new and changed files. Files that were deleted in Teams are removed from the base at the next **Re-index**.

If you use the folder also as the project folder, the agents' file tools see it too. In **Auto** (the default) and **Accept edits** they can write in it without asking first, and a file you change in the synced folder is uploaded by OneDrive, so teammates see it.

## Good to know

- **Only what OneDrive has on the disk is read.** An online-only file is skipped until it is downloaded. If a file is missing from the base, check that its icon in File Explorer is a green tick.
- **Permissions stay with Microsoft.** You can only sync what your account may see. Everyone who adds the same folder to their own PC reads their own copy.
- **Nothing is posted back.** Reading a synced folder never writes to Teams. Posting cards to a channel is a separate feature (Connections, Teams) and is always your choice.
- **Where the text goes.** Indexing and keyword search run on this PC. If you choose an embedding model on a cloud server, chunk text goes to that server; the Knowledge view says where before you choose.
- **IT policy.** If your organization limits cloud models or team features, the same limits apply here. See the IT deployment page of your administrator.

## If something does not work

| Problem | What to try |
|---|---|
| The folder is not offered when adding | Open it once in File Explorer so OneDrive has created it, then try again. |
| A file does not show in the base | Make the file "Always keep on this device", then **Re-index**. |
| The base is slow or very large | Add a subfolder instead of the whole library. |
| OneDrive shows "sync paused" | Resume sync in the OneDrive tray icon, then **Re-index**. |
