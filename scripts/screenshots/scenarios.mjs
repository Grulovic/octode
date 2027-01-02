export const categories = {
  Projects: async ({ page, button, shot }) => {
    await shot("Project picker", page.locator(".project-card").first());
    const find = page.getByRole("textbox", { name: "Find a project" });
    await find.fill("Studio");
    await shot("Filtered project picker", page.locator(".project-card").filter({ hasText: "Studio" }));
    await find.clear();
    await button("New project").click();
    const create = page.getByRole("dialog", { name: "Create project" });
    await shot("New project modal", create);
    await create.getByRole("button", { name: "Clone Git repository…" }).click();
    await shot("Clone repository modal", page.getByRole("dialog", { name: /Clone/i }));
    await page.getByRole("dialog", { name: /Clone/i }).getByRole("button", { name: "Close" }).click();
    await create.getByRole("button", { name: "Close" }).click();
    await button("Edit project Harbor").click();
    await shot("Edit project modal", page.getByRole("dialog", { name: "Edit project" }));
  },

  Code: async ({ page, button, select, shot, openProject }) => {
    await page.evaluate(() => { window.octodeScreenshotRecovery = true; });
    await openProject();
    await shot("File tree", page.locator(".file-tree").getByText("README.md"));
    await shot("Recovered draft notice", page.getByText("Recovered Code drafts", { exact: true }));
    await button("Review").click();
    await shot("Recovered draft comparison", page.getByRole("dialog", { name: "Review recovered draft" }).locator(".monaco-diff-editor .line-insert").first());
    await button("Close recovery review").click();
    await select("Current project").click();
    await shot("Project dropdown", page.getByRole("option", { name: /Studio/ }));
    await page.keyboard.press("Escape");
    await select("Current project folder").click();
    await shot("Project folder dropdown", page.getByRole("option", { name: /harbor-web/ }));
    await page.keyboard.press("Escape");
    const readme = page.locator('.file-tree [title="/fixtures/harbor/README.md"]');
    await readme.click({ button: "right" });
    await shot("File context menu", page.getByRole("menu"));
    await page.keyboard.press("Escape");
    await readme.click();
    await shot("Monaco editor", page.locator(".monaco-editor .view-lines"));
    await button("Markdown preview").click();
    await button("Preview").click();
    await shot("Markdown preview", page.getByRole("article", { name: "Markdown preview" }));
    await page.keyboard.press("ControlOrMeta+p");
    await page.getByLabel("Search project files").fill("rooms");
    await shot("Quick open results", page.getByRole("option", { name: /rooms.ts/ }).first());
    await page.keyboard.press("Escape");
    await button("New file").click();
    await shot("New file dialog", page.getByRole("dialog", { name: "File operation" }));
    await button("Cancel file operation").click();
    await button("New folder").click();
    await shot("New folder dialog", page.getByRole("dialog", { name: "File operation" }));
    await button("Cancel file operation").click();
    await readme.click();
    await button("Delete selected item").click();
    await shot("Move file to Trash confirmation", button("Move to Trash"));
    await button("Cancel file operation").click();
    await button("Search").click();
    await page.getByLabel("Search text in project").fill("listRooms");
    await shot("Project text search", page.getByText("export function listRooms() {", { exact: true }));
    await button("Toggle project replace").click();
    await page.getByLabel("Replace with").fill("listAvailableRooms");
    await button("Preview replacements").click();
    await shot("Project replace review", page.getByRole("dialog", { name: "Preview project replacement" }).locator(".monaco-diff-editor .line-insert").first());
  },

  Git: async ({ page, button, shot, openProject }) => {
    await openProject();
    await button("Git").click();
    const file = page.locator(".git-file-select").filter({ hasText: "README.md" });
    await shot("Changes and history", file);
    await button("Current project branch").click();
    await shot("Branch dropdown", page.getByRole("dialog", { name: "Git branches and actions" }));
    await page.keyboard.press("Escape");
    await file.click();
    await shot("Working tree diff", page.getByRole("region", { name: "Git diff" }));
    await button("Staged").click();
    await shot("Staged diff", page.getByRole("region", { name: "Git diff" }).getByText(/Staged · README.md/));
    await button("Stash checked changes…").click();
    await page.getByRole("textbox", { name: "Stash name" }).fill("Harbor release documentation");
    await shot("Stash checked changes review", page.getByRole("dialog", { name: "Name stash" }));
    await button("Close stash popup").click();
    await page.getByRole("textbox", { name: "Commit message" }).fill("Document the Harbor API");
    await button("Commit & Push…").click();
    await shot("Commit and push review", page.getByRole("dialog", { name: "Commit and push" }));
  },

  Terminal: async ({ page, button, select, shot, openProject, fail }) => {
    await openProject();
    await button("Local terminal").click();
    const panel = page.locator(".terminal-panel");
    const status = page.locator(".local-terminal-session:visible .terminal-status");
    const option = name => page.getByRole("option", { name, exact: true });
    const menuShot = async (menu, title, item) => {
      await select(menu).click();
      await shot(title, option(item));
      await page.keyboard.press("Escape");
    };
    const currentCommandMenu = "Run saved command";
    const newCommandMenu = "Run saved command in new terminal";
    const emptyHint = "Add commands in Settings → Terminal";
    await shot("Connected local shell", status.filter({ hasText: /^Connected$/ }));
    await menuShot("New terminal", "New shell folder dropdown", "harbor-web");
    await menuShot("New AI terminal", "AI launch folder dropdown", "harbor-web");
    await menuShot(currentCommandMenu, "Current shell command dropdown without saved commands", emptyHint);
    await menuShot(newCommandMenu, "New shell folder and command dropdown without saved commands", emptyHint);

    await page.evaluate(async () => {
      const { loadSettings, saveSettings } = await import("/src/lib/settings.ts");
      saveSettings({
        ...loadSettings(),
        terminalCommands: [
          { id: "tests", name: "Run tests", command: "npm test" },
          { id: "pwd", name: "Print working directory", command: "pwd" },
          { id: "git-status", name: null, command: "git status --short" },
        ],
      });
    });
    const printWorkingDirectory = /^Print working directory/;
    await menuShot(currentCommandMenu, "Current shell command dropdown with saved commands", printWorkingDirectory);
    await select(newCommandMenu).click();
    await shot("New shell folder and command dropdown with saved commands", option(printWorkingDirectory));
    await option("harbor-web").click();
    await shot("New shell command dropdown after changing the destination folder", option("harbor-web").and(page.getByRole("option", { selected: true })));
    await option(printWorkingDirectory).click();
    const newTab = panel.getByRole("button", { name: /Print working directory \/ harbor-web/ });
    await shot("Multiple local tabs after launching a saved command", newTab);

    await newTab.dblclick();
    const rename = page.getByRole("textbox", { name: "Rename terminal 2" });
    await rename.fill("Harbor web shell");
    await shot("Renaming a terminal tab", rename);
    await rename.press("Enter");
    const session = page.locator(".terminal-card.selected .local-terminal-session");
    const search = session.getByRole("textbox", { name: "Find in terminal" });
    await search.fill("/fixtures/harbor-web");
    await search.press("Enter");
    const result = session.locator(".terminal-search-result");
    await shot("Search finds saved command output", result.filter({ hasText: "1 / 1" }));
    await search.fill("no matching output");
    await search.press("Enter");
    await shot("Search with no matches", result.filter({ hasText: "No matches" }));

    await fail("terminal_create", "The example shell could not start.");
    await select("New terminal").click();
    await option("harbor-web").click();
    // Narrow cards hide the status label, so wait for the card that holds it.
    await shot("Shell startup error", page.locator(".terminal-card").filter({ has: page.locator(".terminal-status", { hasText: "Could not start shell" }) }));
    await fail();
    for (const number of [3, 2, 1]) {
      const close = button("Close terminal " + number);
      await close.click();
      await close.waitFor({ state: "hidden" });
    }
    await shot("No local terminal sessions", panel.getByRole("button", { name: "Open terminal" }));
  },

  Servers: async ({ page, button, select, shot, openProject, fail }) => {
    await openProject();
    await button("Servers").click();
    await shot("Connection list", button(/^Harbor staging/));
    await button("Server Settings").click();
    await button(/^Harbor staging/).click();
    await shot("Connection settings", page.getByLabel("Host", { exact: true }));
    await select("Vault credential").click();
    await shot("Vault credential dropdown", page.getByRole("option", { name: "Create new…" }));
    await page.getByRole("option", { name: "Create new…" }).click();
    await shot("New credential modal", page.getByRole("dialog", { name: "Create Vault credential" }));
    await page.keyboard.press("Escape");
    await select("Authentication").click();
    await shot("Authentication dropdown", page.getByRole("option", { name: /password/i }));
    await page.keyboard.press("Escape");
    await fail("ssh_connect", "Connection timed out. Check the host and port.");
    await button("Connect").click();
    await shot("Connection failure", page.getByText(/Connection timed out/));
    await fail();
    await page.locator(".server-tabs").getByRole("button", { name: "Terminals" }).click();
    const chooseServer = () => page.locator(".server-terminal-panel .server-picker").getByRole("button", { name: /^Harbor staging/ }).click();
    const shells = page.locator(".server-terminal-panel .terminal-card .xterm");
    await chooseServer();
    await shot("Connected SSH shell", shells);
    await button("New server terminal").click();
    await chooseServer();
    await shot("Multiple SSH terminal cards", shells.nth(1));
    await button("SFTP").click();
    await page.locator(".server-picker:visible").getByRole("button", { name: /^Harbor staging/ }).click();
    await shot("SFTP browser", page.getByText("README.md", { exact: true }));
    await page.getByText("README.md", { exact: true }).click();
    await shot("SFTP file selected for an action", page.locator(".sftp-table tr.selected"));
    await select("More file actions").click();
    await shot("SFTP file actions menu", page.getByRole("option", { name: "Rename…" }));
    await page.keyboard.press("Escape");
    const transfers = page.getByRole("region", { name: "File transfers" });
    await button("Download").click();
    await shot("Completed SFTP download", transfers.getByText(/done · 2,840/));
    await page.getByText("README.md", { exact: true }).click();
    await fail("sftp_transfer", "Permission denied downloading the example file.");
    await button("Download").click();
    await shot("Failed SFTP download", transfers.getByText(/Permission denied downloading the example file/));
    await fail();
    await page.locator(".server-tabs").getByRole("button", { name: /^logs$/i }).click();
    await page.locator(".server-picker:visible").getByRole("button", { name: /^Harbor staging/ }).click();
    await shot("Log source list", page.getByText("Application log", { exact: true }));
    await button("Discover logs").first().click();
    await shot("Log discovery results and selection", page.getByText("Discovered log sources", { exact: true }));
    await button("Close log discovery").click();
    await button("Watch").click();
    const log = page.getByLabel("Remote log output");
    await shot("Live log entries", log.getByText(/Harbor worker started/));
    await select("More log actions").click();
    await shot("Log actions menu", page.getByRole("option", { name: "Remove source" }));
    await page.keyboard.press("Escape");
    await page.getByRole("textbox", { name: "Search log entries" }).fill("timed out");
    await shot("Filtered error log", log.getByText(/Room availability refresh timed out/));
    await button("Stop").click();
    await fail("ssh_log_read", "Permission denied opening the example log file.");
    await button("Watch").click();
    await shot("Log watch failure", page.getByText(/Permission denied opening the example log file/));
    await fail();
  },

  Database: async ({ page, button, select, shot, openProject, fail }) => {
    await openProject();
    await button("Database").click();
    await shot("Saved connection list", button(/^Harbor database/));
    await button(/^Harbor database/).click();
    await shot("Connection settings", select("Engine"));
    await select("More actions for Harbor database").click();
    await shot("Connection actions menu", page.getByRole("option", { name: "Duplicate" }));
    await page.keyboard.press("Escape");
    await select("Engine").click();
    await shot("Database engine dropdown", page.getByRole("option", { name: /PostgreSQL/i }));
    await page.keyboard.press("Escape");
    await fail("database_connect", "Connection refused. Verify the database settings.");
    await button("Connect").click();
    await shot("Connection failure", page.getByText(/Connection refused/));
    await fail();
    await button("Connect").click();
    await button(/^rooms/).click();
    const garden = page.getByText("Garden Suite", { exact: true });
    await shot("Table grid", garden);
    await select("More result actions").click();
    await shot("Table results menu", page.getByRole("option", { name: "Copy all as CSV" }));
    await page.keyboard.press("Escape");
    await button("Table info").click();
    await shot("Read-only table metadata", button("Table data"));
    await button("Table data").click();
    await garden.dblclick();
    const editor = page.getByRole("textbox", { name: "Edit name row 1" });
    await shot("Inline cell edit", editor);
    await editor.fill("Garden Studio");
    await editor.press("Enter");
    await shot("Queued cell update", button("Apply changes"));
    await button("Review SQL").click();
    await page.getByText("SQL and parameters (1)").click();
    await shot("Queued changes SQL review", page.locator(".database-pending-sql pre"));
    await fail("database_apply_rows", "The row changed on disk. Refresh before retrying.");
    await button("Apply changes").click();
    await shot("Row conflict with pending edits preserved", page.getByText(/The row changed on disk/));
    await fail();
    await button("Discard changes").click();
    await page.locator(".database-json-value").first().dblclick();
    await shot("JSON cell drawer", page.getByRole("dialog", { name: "JSON cell settings" }).locator(".monaco-editor .view-lines"));
    await button("Close JSON editor").click();
    await page.locator(".database-date-value").first().dblclick();
    await button("Choose date").click();
    await shot("Date picker", page.getByRole("dialog", { name: "Choose cell date" }));
    await page.keyboard.press("Escape");
    await page.getByRole("textbox", { name: "Edit created_at row 1" }).press("Escape");
    await button("Insert row").click();
    await shot("Draft row insert", page.getByText("1 pending row change", { exact: true }));
    await button("Discard changes").click();
    await button("Console").click();
    await shot("SQL console", page.locator(".sql-editor-surface .monaco-editor .view-lines"));
    await button("Run SQL").click();
    await shot("SQL query results", page.getByText("Garden Suite", { exact: true }));
    await fail("database_query", "SQL error: no such table: archived_rooms.");
    await button("Run SQL").click();
    await shot("SQL query failure", page.getByText("Query failed", { exact: true }));
    await fail();
    await button("Database").last().click();
    await shot("Import and export", page.getByRole("heading", { name: "Import & export" }));
    await select("Format").click();
    const json = page.getByRole("option", { name: "JSON · typed table data" });
    await shot("Export format dropdown", json);
    await json.click();
    await page.getByRole("checkbox", { name: /rooms/ }).check();
    await button("Export selected tables…").click();
    await shot("Successful table export", page.getByText(/Exported 2 rows from 1 table/));
    await page.getByRole("tab", { name: "Import", exact: true }).click();
    await select("Format").click();
    const csv = page.getByRole("option", { name: "CSV · mapped table import" });
    await shot("Import format dropdown", csv);
    await csv.click();
    await select("Destination table").click();
    const destination = page.getByRole("option", { name: "main.rooms" });
    await shot("CSV destination table dropdown", destination);
    await destination.click();
    await button("Choose CSV file…").click();
    await shot("CSV column mapping and row preview", page.getByLabel("CSV import preview"));
    await button("Import CSV").click();
    await shot("Successful CSV import", page.getByText(/Import completed · 2 rows affected/));
  },

  API: async ({ page, button, select, shot, openProject, fail }) => {
    await openProject();
    await button("API").click();
    await shot("Request list", button(/List rooms/));
    await button(/List rooms/).click();
    await shot("Request before the first response", page.getByText("Send this request to see its response.", { exact: true }));
    await shot("Query parameters", page.getByRole("textbox", { name: "Request URL" }));
    await select("Active environment").click();
    await shot("Environment dropdown", page.getByRole("option", { name: "Development" }));
    await page.getByRole("option", { name: "Development" }).click();
    await select("HTTP method").click();
    await shot("HTTP method dropdown", page.getByRole("option", { name: "POST" }));
    await page.keyboard.press("Escape");
    for (const tab of ["Headers", "Auth"]) {
      await page.locator(".api-request-tabs button").filter({ hasText: tab }).click();
      await shot("Request " + tab.toLowerCase(), page.locator(".api-request-body"));
    }
    await select("Authentication").click();
    await shot("Request authentication dropdown", page.getByRole("option", { name: /Basic/ }));
    await page.keyboard.press("Escape");
    await button("Send").click();
    await shot("Successful JSON response", page.getByText(/200 OK/).first());
    await select("More API actions").click();
    await shot("API actions menu", page.getByRole("option", { name: "Delete environment" }));
    await page.keyboard.press("Escape");
    const responseTabs = page.locator(".api-response-tabs");
    await responseTabs.getByRole("button", { name: "headers", exact: true }).click();
    await shot("Successful response headers", page.getByText("content-type: application/json", { exact: true }));
    await responseTabs.getByRole("button", { name: "body", exact: true }).click();
    await fail("api_send", "Request timed out after 30 seconds.");
    await button("Send").click();
    await shot("Request timeout", page.getByText(/Request timed out/).first());
    await page.getByRole("tab", { name: "History" }).click();
    await shot("Response history", page.getByRole("tabpanel", { name: "History" }));
    await button("Edit environment").click();
    await shot("Environment settings", page.getByRole("textbox", { name: /Environment name/ }));
    await button("Back to request").click();
    await page.getByRole("tab", { name: /^Requests/ }).click();
    await button(/Create room/).click();
    await page.locator(".api-request-tabs button").filter({ hasText: "Body" }).click();
    await shot("JSON request body", page.locator(".api-body-editor .monaco-editor .view-lines"));
    await select("Body type").click();
    await shot("Request body type dropdown", page.getByRole("option", { name: "multipart", exact: true }));
    await page.getByRole("option", { name: "multipart", exact: true }).click();
    await page.locator(".api-request-body").getByRole("button", { name: "Add", exact: true }).click();
    await page.getByLabel("Form fields 1 name").fill("attachment");
    await shot("Multipart request form", button("Choose file for Form fields 1"));
    const url = page.getByRole("textbox", { name: "Request URL" });
    await url.fill("not-a-url");
    await button("Send").click();
    await shot("Invalid request URL", page.locator("#request-url-error"));
    await page.getByTitle("Review unsaved changes").click();
    await shot("Unsaved request changes modal", page.getByRole("dialog", { name: "Unsaved changes" }));
  },

  Stickies: async ({ page, button, select, shot, fail }) => {
    await button("Stickies").click();
    await shot("Board view", page.getByRole("heading", { name: "Harbor release" }));
    await page.getByRole("textbox", { name: "List item" }).first().click();
    await shot("Rich text editing toolbar", page.getByRole("toolbar", { name: "Item formatting" }));
    await button("List View").click();
    await shot("Project list view", page.getByRole("tab", { name: "Harbor release" }));
    const release = page.getByRole("tabpanel", { name: "Harbor release" });
    await release.getByRole("checkbox", { name: "Show closed items" }).check();
    await shot("List view showing closed tasks", release.locator('[data-sticky-item="shipped"]'));
    await release.getByRole("button", { name: "Edit note", exact: true }).click();
    await shot("Editing a sticky title and color", release.getByRole("textbox", { name: "Note title" }));
    await release.getByRole("button", { name: "Finish editing note", exact: true }).click();
    await select("More Stickies actions").click();
    await page.getByRole("option", { name: "Edit tags" }).click();
    await shot("Tag editor modal", page.getByRole("dialog", { name: "Edit Stickies tags" }));
    await button("Add custom tag").click();
    await shot("Editing a new custom tag", page.getByRole("textbox", { name: "Tag name" }).last());
    await button("Done").click();
    await fail("save_stickies", "The example board could not be saved.");
    await button("Add sticky note").click();
    await shot("Autosave failure with sticky draft preserved", page.getByText(/The example board could not be saved/));
  },

  Notes: async ({ page, button, select, shot, fail }) => {
    await button("Notes").click();
    await button(/^Release notes.md/).click();
    await shot("Markdown source", page.locator(".notes-editor .monaco-editor .view-lines"));
    await select("More note actions").click();
    await shot("Note actions menu", page.getByRole("option", { name: "Copy MD for Gmail" }));
    await page.keyboard.press("Escape");
    await button("Markdown preview").click();
    await button("Split").click();
    await shot("Markdown split preview", page.getByRole("article", { name: "Markdown preview" }));
    await button("Preview").click();
    await shot("Markdown preview without source pane", page.getByRole("article", { name: "Markdown preview" }));
    const title = page.getByRole("textbox", { name: "Note title" });
    await title.fill("Release notes draft.md");
    const notes = page.getByRole("region", { name: "Global notes" });
    await shot("Unsaved note edits", notes.getByText("Unsaved changes", { exact: true }));
    await fail("save_notes_workspace", "The example note could not be saved.");
    await notes.getByRole("button", { name: "Save", exact: true }).click();
    await shot("Note save failure with draft preserved", page.getByText(/The example note could not be saved/));
    await fail();
    await notes.getByRole("button", { name: "Save", exact: true }).click();
    await shot("Note saved after retry", notes.locator(".notes-save-state").filter({ hasText: /^Saved$/ }));
    const search = page.getByLabel("Search notes");
    await search.fill("no matching note");
    await shot("Notes search with no matches", page.getByText("No matching notes or folders"));
  },

  Vault: async ({ page, button, select, shot, fail }) => {
    await button("Vault").click();
    await button("Harbor").click();
    await shot("Project vault", button("Show password for Demo login"));
    await button("Edit").click();
    await shot("Edit vault", select("New item type"));
    await select("New item type").click();
    await shot("Item type dropdown", page.getByRole("option", { name: "Login" }));
    await page.keyboard.press("Escape");
    await button("Create custom vault").click();
    const title = page.getByRole("textbox", { name: "Vault name" });
    await title.fill("Release resources");
    await shot("New custom vault draft", title);
    await select("More vault actions").click();
    await shot("Vault actions menu", page.getByRole("option", { name: "Delete vault" }));
    await page.keyboard.press("Escape");
    await button("Add item").click();
    await fail("save_vault", "The example vault changed since it was opened.");
    await page.locator(".vault-main").getByRole("button", { name: "Save", exact: true }).click();
    await shot("Vault save conflict with draft preserved", page.getByText(/The example vault changed since it was opened/));
  },

  "Search and navigation": async ({ page, button, shot, openProject }) => {
    await openProject();
    await button("Search everywhere").click();
    const search = page.getByRole("combobox", { name: "Search all sections" });
    await search.fill("rooms");
    await shot("Search everywhere results", page.getByRole("option", { name: /rooms.ts/ }).first());
    await search.fill("no such fixture");
    await shot("Search everywhere empty results", page.getByText("No matching results.", { exact: true }));
    await page.keyboard.press("Escape");
    await page.keyboard.down("Control");
    await page.keyboard.press("Tab");
    await shot("Keyboard section switcher", page.getByRole("dialog", { name: "Switch section" }));
    await page.keyboard.press("Escape");
    await page.keyboard.up("Control");
    await page.keyboard.press("ControlOrMeta+Shift+p");
    await shot("Command palette", page.getByRole("dialog", { name: "Command palette" }));
    await page.keyboard.press("Escape");
    await button("Keyboard shortcuts").click();
    await shot("Keyboard shortcuts modal", page.getByRole("dialog", { name: "Keyboard shortcuts" }));
  },

  Settings: async ({ page, button, select, shot }) => {
    await button("Settings").click();
    const nav = page.getByRole("navigation", { name: "Settings sections" });
    await shot("Appearance", select("Theme"));
    await select("Theme").click();
    await shot("Appearance theme dropdown", page.getByRole("option", { name: /Light/i }));
    await page.keyboard.press("Escape");
    for (const [name, section] of [["Editor", "Editor preferences"], ["Terminal", "Terminal preferences"], ["Integrations", "Integration preferences"], ["App data", "App data preferences"]]) {
      await nav.getByRole("button", { name, exact: true }).click();
      await shot(name, page.getByRole("region", { name: section }));
      if (name === "Terminal") {
        await button("Add command").click();
        await page.getByLabel("Command 1 name").fill("Run tests");
        const command = page.getByLabel("Command 1 text");
        await command.fill("npm test");
        await shot("Editing a saved terminal command", command);
      }
    }
    const appDataFile = page.getByLabel("App data file");
    await appDataFile.setInputFiles({ name: "invalid.json", mimeType: "application/json", buffer: Buffer.from("{}") });
    await shot("Invalid backup error", page.getByText(/Choose a valid Octode app-data export/));
    await appDataFile.setInputFiles({
      name: "harbor-backup.json", mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ format: "octode-app-data", version: 1, projects: [], preferences: {} })),
    });
    await shot("Backup import review", page.getByRole("group", { name: "Review app data import" }));
    await select("Import mode").click();
    await shot("Backup import mode dropdown", page.getByRole("option", { name: "Replace current data" }));
  },

  "Empty states": async ({ page, button, shot, empty }) => {
    await empty();
    await shot("No projects", page.getByRole("textbox", { name: "Find a project" }));
    for (const [name, label] of [["Stickies", "Add sticky note"], ["Notes", "New note"], ["Vault", "New vault"]]) {
      await button(name).click();
      await shot("Empty " + name.toLowerCase(), button(label).last());
    }
    await page.goto(new URL("/", page.url()).href);
    await page.locator(".project-card").filter({ hasText: "Studio" }).click();
    for (const [tool, heading] of [
      ["Servers", "Your servers, close by"],
      ["Database", "A clear view of your data"],
      ["API", "Make your first request"],
    ]) {
      await button(tool).click();
      await shot("No saved " + tool.toLowerCase() + " entries", page.getByRole("heading", { name: heading }));
    }
  },
};
