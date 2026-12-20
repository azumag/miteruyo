# Miteruyo - Twitch Stream Monitoring Extension

A Chrome extension that monitors Twitch channels and automatically opens streams when they go live.

## Features

- **Real-time Stream Monitoring**: Checks channel status every minute via Twitch Helix API
- **Auto-open Streams**: Automatically opens new tabs when monitored channels go live
- **Tab Management**:
  - Auto-rotate between open streams at configurable intervals
  - Auto-mute inactive tabs
  - Auto-close tabs when streams go offline (only after a valid current status response; API failures or malformed responses do not close tabs)
  - Optionally close live Twitch channel tabs that are not registered when focused in the managed window (disabled by default; unknown IDs and unconfirmed streams stay open)
- **Multiple Window Support**: Open streams in specific windows or across multiple windows
- **Multi-Twitch Integration**: Support for watching multiple streams simultaneously
- **Desktop Notifications**: Get notified when monitored channels go live
- **Per-channel Volume Control**: Set custom volume for each channel
- **Category Filtering**: Only auto-open streams from specific categories
- **Auto-Open Toggle (Snooze / Pause)**: A single per-channel button cycles through Normal → Snoozed (suppress auto-open for the current stream only) → Paused (suppress auto-open until manually reset) → Normal
- **Close-to-Snooze**: Optionally, closing an automatically opened tab suppresses reopening for the rest of the current stream; the channel opens normally when its next stream starts
- **Priority Channels**: Mark a channel as priority (in its settings panel) to ensure it gets tab slots first when max tabs is enabled
- **Dynamic Tab Rotation**: Automatically adjust rotation interval based on tab count (e.g., 10min / 5 tabs = 2min per tab)
- **Development Support Notice**: Review the OFUSE submission terms from the expandable note in the About dialog

## Popup Channel Controls

Each channel row keeps status and actions compact for the Chrome popup:

- Long channel names are truncated with an ellipsis so status and action buttons stay visible in the narrow popup.
- `LIVE` / `OFFLINE` / `NOT FOUND`: stream status. `LIVE` can be clicked to open the channel in the managed Miteruyo window.
- Pause/play icon: toggles whether that channel should auto-open when it goes live. Pausing only suppresses auto-open; it does not close a tab you opened manually.
- Moon icon: snoozes a live channel until its next stream. Snoozing only suppresses auto-open; it does not close a tab you opened manually.
- Star icon: marks the channel as priority when max-tab limits are enabled.
- Gear icon: opens per-channel settings.
- Trash icon: removes the channel after confirmation.

Tabs opened by Miteruyo are explicitly unmuted when they open. If auto-mute is enabled, inactive managed Twitch tabs can still be muted until activation or tab rotation brings them forward. Non-Twitch tabs are excluded from rotation and auto-mute.

Twitch's in-player "Click to unmute" state is separate from Chrome's tab mute state, and Miteruyo does not attempt to clear it automatically. Chrome's autoplay policy blocks scripted attempts to unmute or raise the volume on a page that has never received a real user gesture, and forcing it anyway causes Chrome to pause the video outright ("Unmuting failed and the element was paused instead because the user didn't interact with the document before"). A manual click on Twitch's own unmute control is required once per stream; see [known issues](../../issues) for background on why this can't be automated from a content script.

## Improvements (v1.0.11+)

### Service Worker Reliability
- Robust alarm initialization that survives Service Worker restarts
- Fallback checks on Chrome startup and extension installation
- Persistent polling even if Chrome terminates the Service Worker

### Performance
- Concurrent channel checking with Twitch Helix stream lookups batched in groups of up to 100 logins
- Branded-content channel lookups are batched in groups of up to 100 broadcaster IDs
- Efficient batch storage updates
- 10-second timeout protection for API calls

### Code Quality
- Automated testing with Vitest
- ESLint code quality checks via GitHub Actions
- Comprehensive error handling and logging

## Installation

### From Source
1. Clone this repository
2. Open `chrome://extensions/`
3. Enable "Developer mode" (top-right)
4. Click "Load unpacked" and select this directory

### Configuration
Configure via the extension popup:
- **Enable/Disable**: Toggle the extension on/off
- **Channels**: Add channels to monitor
- **Auto-open**: Enable auto-opening when streams go live
- **Tab Rotation**: Enable and set rotation interval (1+ minutes)
- **Tab Muting**: Auto-mute inactive tabs
- **Auto-close**: Close tabs when streams go offline (channel pages only)
- **Close unregistered IDs**: Optionally close an unregistered live Twitch channel tab when it is focused in the managed window. Disabled by default; non-channel tabs, offline/unknown channels, and API failures remain open.
- **New Window**: Open streams in new windows instead of current window
- **Skip Sponsored**: Don't auto-open sponsored/branded content streams
- **Category Filters**:
  - **Allowed-Only Categories**: Only open streams in these specific categories (overrides all other filters)
  - **Blocked Categories**: Search and select categories to not auto-open (uses Twitch API for category search)
- **Per-channel Settings**:
  - **Allowed-Only Categories**: Only open this channel when streaming specific categories (overrides all other filters)
  - Allow specific categories (override global blocked list)
  - Block additional categories for specific channels
- **Priority System**: Allowed-only > Blocked/Allowed lists. When allowed-only is set, blocked/allowed lists are grayed out

### Context Menu
Right-click on any Twitch channel link to "Open with Miteruyo" - the tab will be managed (rotation, mute, auto-close).

## Preview test artifacts

Pushing to the `preview` branch runs lint and unit tests, then creates a GitHub Actions artifact named `miteruyo-preview-<full commit SHA>`. The artifact contains `miteruyo-preview-<full commit SHA>.zip` and is retained for 14 days. Pull requests targeting `preview` run validation only; they do not create artifacts. Production `v*` tag releases remain separate.

The preview ZIP uses the development Client ID already present in the checked-in source. Its manifest name includes `Preview` and the source commit prefix. It is for unpacked testing only and must not be submitted to the Chrome Web Store.

The current manifest has no public `key`, so the preview does not promise a shared, fixed extension ID. After loading the extracted folder from `chrome://extensions`, copy its displayed extension ID and open its service worker inspector. Run `chrome.identity.getRedirectURL()` in that console and compare the result exactly with the redirect URI already registered in the existing Twitch development application. Until that match is confirmed, Twitch OAuth is unverified; successful ZIP generation does not confirm login works. Chrome documents the redirect format in its [identity API](https://developer.chrome.com/docs/extensions/reference/api/identity), and Twitch requires the app's registered redirect URI in its [OAuth flow](https://dev.twitch.tv/docs/authentication/getting-tokens-oauth/). No key is generated and no Twitch app settings are changed by this workflow.

Download the artifact from the successful preview push's Actions run, extract it, and choose **Load unpacked** in Chrome's extensions page. Use the preview ZIP only for testing; use a tagged GitHub Release for production distribution.

## Development

### Setup

Use the Node.js version pinned in `.nvmrc` (currently 22.23.4, with npm 10.9.9). The test, preview, and release workflows use the same file. With nvm installed:

```bash
nvm install
nvm use
npm ci --ignore-scripts
```

Unit tests, lint, and ZIP packaging do not need dependency lifecycle scripts or a downloaded browser. CI installs with `--ignore-scripts` and fails on moderate-or-higher npm audit findings, including development dependencies. After changing dependencies, run `npm audit`, `npm test`, `npm run test:coverage`, and `npm run lint` before committing the lockfile.

For the optional popup screenshot tool, install Puppeteer's matching test browser explicitly before running it:

```bash
npm exec -- puppeteer browsers install chrome
npm run screenshot
```

Use `npm run screenshot -- --headless` on a machine without a display server. The screenshot helper loads the extension with Puppeteer's `enableExtensions` API in a temporary browser profile and uses dummy data, not a real Twitch login.

The extension itself runs in Chrome, not Node.js. Keep the browser updated separately; updating CI does not update installed Chrome or verify Twitch OAuth. Use an isolated test profile for extension checks and retain the [preview OAuth verification steps](#preview-test-artifacts).

### Testing
```bash
# Run tests once
npm test

# Watch mode for development
npm run test:watch

# Generate coverage report
npm run test:coverage
```

### Linting
```bash
# Check code quality
npm run lint

# Auto-fix linting issues
npm run lint:fix
```

### Project Structure
```
├── manifest.json          # Extension configuration
├── background.js          # Service Worker (core logic)
├── helix-batch-fetch.js   # Coalesces concurrent Helix lookups into <=100-item requests
├── popup.js               # Popup UI logic
├── popup.html             # Popup UI layout
├── _locales/              # i18n translations
├── tests/                 # Unit tests
│   ├── setup.js           # Test utilities and mocks
│   ├── background.test.js # Background service tests
│   └── helix-batch-fetch.test.js # Helix batching tests
├── .github/
│   └── workflows/
│       └── test.yml       # GitHub Actions CI/CD
└── package.json           # Dependencies and scripts
```

## How It Works

### Polling Mechanism
- Uses Chrome Alarms API (not `setInterval`) for reliability
- Checks monitored channels every 1 minute
- Survives Service Worker restarts and Chrome termination

When the maximum tab count is enabled and reached, automatic status checks are skipped if their only purpose is opening ordinary stream tabs. The limit counts Twitch channel tabs across all windows, using the same rules as tab creation. The alarm stays active and checks capacity again at the next scheduled interval, so polling resumes after a slot becomes available.

Checks continue when needed for desktop notifications (including per-channel notification overrides), auto-close, priority channels with auto-open enabled, or MultiTwitch. Manual refresh and context-menu channel additions still update status even at the limit. Skipped checks leave the last known channel status unchanged, and tab creation retains its own capacity check in case tabs were opened while API requests were in flight.

### Channel Checking
1. Starts channel checks concurrently while a small fetch layer coalesces same-tick Helix requests.
2. Requests `/helix/streams` with up to 100 repeated `user_login` values per request and `first=100`, then fans the response back out to each channel check.
3. For live streams, requests `/helix/channels` with up to 100 repeated `broadcaster_id` values to obtain branded-content state.
4. Updates storage with current status (online/offline/error) and triggers auto-open logic if configured.

### Auto-open Logic
- Opens new tab/window when `onLive=true` and `onLiveOpen=true`
- Prevents duplicate tabs (checks existing tabs before opening)
- Supports both individual tabs and multi-twitch mode

### Tab Management
- **Rotation**: Cycles through open stream tabs at set interval
- **Muting**: Automatically mutes inactive Twitch channel tabs
- **Auto-close**: Closes tabs when their streams go offline
- **URL Safety**: Treats only `twitch.tv` and `www.twitch.tv` channel URLs as managed Twitch tabs

## API Integration

Uses Twitch Helix API with OAuth 2.0 authentication:
- `GET /helix/streams?first=100&user_login={name}&user_login={name}...` - Check up to 100 monitored channel logins per request
- `GET /helix/channels?broadcaster_id={id}&broadcaster_id={id}...` - Fetch branded-content metadata for up to 100 live broadcasters per request
- `GET /helix/users?login={name}` - Get a user ID for tab-specific stream queries

Requires valid OAuth token in extension storage.

## Troubleshooting

### Polling Stops
**Before (v1.0.10)**: Chrome could terminate Service Worker, stopping polling
**Now (v1.0.11+)**: Multiple initialization points ensure alarms persist

Check Chrome DevTools:
1. `chrome://extensions/` → Inspect background service worker
2. Console for: `ensureAlarmsExist called` and `checkStreams started`

### API Errors
If your Twitch token expires or is revoked (HTTP 401 from Twitch), Miteruyo shows a red `!` badge on the toolbar icon and sends a one-time desktop notification asking you to log in again — open the popup and click the "Please login to Twitch" button. The badge and notification only fire once per expiration (they don't repeat every polling cycle) and clear automatically once you reconnect.

For other, non-auth API errors, check the service worker console for:
- `Error checking channel {name}:` - API call failed
- `Timeout for {channel}:` - Request exceeded 10 seconds

### Twitch Login Callback Errors
If the Twitch OAuth redirect is canceled, denied, malformed, or missing `access_token`, Miteruyo leaves any stored token unchanged and asks you to log in again from the popup.

If the authorization page itself fails to open (e.g. a network blip or Twitch being unreachable), Chrome reports `Authorization page could not be loaded`. Miteruyo surfaces this as `Twitch authorization failed: <reason>` in the popup console and asks you to log in again. Retry once your connection is back.

The Twitch application must also allow the exact Chrome Identity redirect URL shown by `chrome.identity.getRedirectURL()` (`https://<extension-id>.chromiumapp.org/`) in the Twitch Developer Console. Unpacked development installs can have a different extension ID from the published extension, so register the URL for the extension you are actually running, including the trailing slash.

### Storage Issues
- Clear extension storage: `chrome.storage.local.clear()`
- Re-authenticate via extension popup

## Testing

### Running Tests
```bash
npm test
```

### Test Coverage
- Alarm initialization logic
- Channel status checking (online/offline)
- Helix stream/channel request batching and 100-item chunking
- Parallel processing error handling
- Extension disabled/configuration checks

### CI/CD
GitHub Actions automatically runs on:
- Every push to `main` branch
- Pull requests to `main` branch

Checks run:
- ESLint (code quality)
- Vitest (unit tests)

### Preview test package
`preview` ブランチへの push で、手動導入用のテスト ZIP が GitHub Actions artifact として生成されます（Issue #160）。本番の `v*` タグ Release とは別物で、開発用 Client ID のままです。

- 取得: Actions の `Preview Package` 実行結果 → Artifacts の `miteruyo-preview-<short SHA>.zip`
- 導入: 解凍して `chrome://extensions` → デベロッパーモード → 「パッケージ化されていない拡張機能を読み込む」
- `manifest.json` の `version_name` に `preview.<SHA>` が付き、本番 ZIP と区別できます
- 秘密情報は同梱されません（許可ファイル集合のみ、秘密マーカー検査で失敗化）
- Twitch OAuth の実ログインは別の受入確認です。手動導入では拡張 ID が変わる可能性があり、`chrome.identity.getRedirectURL()` の値と Twitch アプリ登録の redirect URI 照合が必要です

## Contributing

Pull requests welcome! Please:
1. Ensure `npm test` and `npm run lint` pass
2. Add tests for new functionality
3. Update README if adding features

## License

See LICENSE file (if present)

## Version History

### v1.9.4
- **Chrome Web Store Optimization**: Removed unnecessary `web_accessible_resources` declaration

### v1.9.3
- Updated version numbering and UI polish

### v1.9.0
- **About Page**: Added extenstion information with localization support
- OFUSE donation link integration

### v1.6.0 - v1.8.3
- **Desktop Notifications**:
  - Show notifications when monitored channels go live
  - Display stream title and category in notification
  - Click notification to open channel
  - macOS display improvements

### v1.4.0
- **Category Search UI**: Blocked categories now use incremental search with Twitch API
  - Search categories by name and select from dropdown
  - Display selected categories as tags with delete buttons
  - Works for both global settings and per-channel settings
- **Allowed-Only Category Filter**: Priority system for category filtering
  - Allowed-only list overrides blocked/allowed lists
  - Works for both global and per-channel settings
- **Storage Migration**: Automatic migration from comma-separated format to array format
- **UI Improvements**: Help icons with tooltips for all settings

### v1.2.0
- **Per-channel Volume Control**: Set custom volume for each monitored channel
- **Category Filtering**: Block specific categories from auto-opening
- Default volume set to 100%

### v1.1.0
- **New Features**:
  - Skip sponsored/branded content streams (is_branded_content filter)
  - Block specific categories (comma-separated list, e.g., "Just Chatting, ASMR")
  - Context menu "Open with Miteruyo" for Twitch channel links
  - Tabs opened from popup button are now managed (rotation, mute, auto-close)
- **Bug Fixes**:
  - Tab rotation interval now has a minimum of 1 minute
  - Auto-close only works for actual channel pages (not directory, settings, etc.)

### v1.0.12
- Fix Service Worker polling reliability with proper alarm initialization
- Parallelize channel checking to avoid 30s timeout limit
- Add error handling and 10s timeout for API calls
- Add GitHub Actions CI/CD with automated testing
- Add Vitest unit tests and ESLint configuration
- Fix multiple windows opening when no existing window exists
  - Now first channel creates window, subsequent channels open as tabs
- Fix Invalid URL errors when filtering tabs
  - Handle non-http URLs (chrome://, about:blank, etc.)
  - Add try-catch protection in URL parsing
- Fix auto-close not working with single tab
  - Check for offline channels during every polling cycle
  - No longer depends on tab activation event

### v1.0.10 and earlier
- Initial features and functionality
