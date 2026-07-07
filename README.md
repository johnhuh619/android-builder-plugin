# Build Android Apps Plugin

Build Android Apps is a personal Codex plugin for Native Android development.

Phase 1 focuses on debugger workflows:

- detect Android Gradle projects
- run Gradle tasks
- build debug APKs
- list Android devices
- install and launch apps
- capture logcat
- capture screenshots
- inspect UIAutomator hierarchy
- tap, type, swipe, and press key events through ADB

## Development

Install and build the MCP server:

```powershell
npm --prefix mcp-server install
npm --prefix mcp-server run build
npm --prefix mcp-server test
```

Validate the plugin:

```powershell
python C:\Users\Jaewon\.codex\skills\.system\plugin-creator\scripts\validate_plugin.py C:\Users\Jaewon\plugins\build-android-apps
```

Phase 1 requires Android SDK platform-tools for live device workflows.
