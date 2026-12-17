# <img src="images/icon128.png" width="36" height="36" alt=""> Undiscord

Preview and delete your own messages in the Discord web app. Start with one channel, a DM or a group chat. You can also search a whole server or queue several targets.

**[Install Undiscord](https://raw.githubusercontent.com/purr/undiscord/main/purgecord.user.js)** · [Releases](https://github.com/purr/undiscord/releases) · [Report a bug](https://github.com/purr/undiscord/issues/new/choose)

> [!WARNING]
> [Discord prohibits automation of user accounts](https://support.discord.com/hc/en-us/articles/115002192352-Automated-User-Accounts-Self-Bots). Using this script can cost you your account. Deletion is permanent. Consider requesting a [Discord data package](https://support.discord.com/hc/en-us/articles/360004027692) first.

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/) in your browser.
2. Disable other copies of Undiscord, Undiscord Local and Purgecord to avoid duplicate controls.
3. Open the [userscript](https://raw.githubusercontent.com/purr/undiscord/main/purgecord.user.js), review it and confirm installation in your manager. The file retains its upstream name, `purgecord.user.js`.
4. Reload [Discord Web](https://discord.com/channels/@me) and open a conversation. Select the trash icon in the channel toolbar.

The manager can check this repository's main branch for updates. To review a specific build, download the script and checksum from [Releases](https://github.com/purr/undiscord/releases). Your manager controls automatic updates.

## Preview one conversation

1. Click **me** next to **Author ID**. Click **current** next to **Channel ID** to fill both the channel and server fields.
2. Choose filters and click **Preview**. This sends read requests only. Turn off **Streamer mode** in private to inspect the text and IDs. The log trims older entries after 5,000 lines.
3. Review the targets and filters. **Delete** runs a new search and asks for confirmation on the first matching page. Results can change between runs. The preview does not freeze a list of IDs.
4. Cancel to leave all messages intact. If you confirm, **one confirmation covers the rest of the batch**, including later pages and targets. **Stop** prevents further deletions after the current request. It cannot undo completed requests.

The server's search index can lag. Preview counts candidates, including messages that Discord may refuse to delete. Archived threads stay archived. If Discord reports an archived or locked thread, the script skips the message.

## Choose a target

### Author ID

Use **me**. The account ID must match the signed-in session. The script checks each message's author during selection and again before deletion, even if you have moderation permissions.

### Server ID

Use **current** for one server. Leave **Channel ID** empty to search the whole server. Enter several server IDs separated by spaces or commas to queue whole servers. **All** loads your servers and clears the channel selection. Check the list before continuing.

### Channel ID

Choose **current** in the conversation you want to scan. For private chats the server field must be `@me`. A channel list can belong to one server or a set of private chats. Private chats are scanned from newest to oldest, which can take time.

### Wipe a Discord data archive

**Wipe Archive** imports channel IDs from `messages/index.json` in an extracted Discord data package. It sets the server field to `@me`. The script checks that each target is a private chat before reading its history. Preview the list first. A confirmed deletion affects live messages on Discord. The local archive stays unchanged.

## Narrow the results

### Filter

Search for a text fragment, require a link or file, or include pinned messages. Pinned messages are excluded by default. Server search can omit results. The script also checks each returned message locally.

### Pattern

Enter a case-insensitive JavaScript regular expression without surrounding slashes. For example, `^draft` matches text beginning with “draft”. An invalid expression stops the run before the first request.

### Messages interval

Use **Pick** or enter message IDs. The lower and upper boundary messages are both excluded.

### Date interval

Enter local dates and times. A message ID takes precedence over the date on the same side of the interval.

### Delays

The search and delete sliders set the base delays in milliseconds. Discord can require longer waits. Stop the run if you see repeated errors.

### Authorization token

The script uses the signed-in session to contact Discord. Leave the field empty for automatic detection. **Auto** clears a manual entry. If verification fails, reload Discord and check the active account. Never share a token, network capture or private message log. Streamer mode masks selected fields and message details on screen. It does not remove data from the page.

## Build and test

Use Node.js 20 or later and npm. Run these commands in the repository root.

```sh
npm ci
npm test
node --check purgecord.user.js
```

The test command runs ESLint, simulated API tests and Rollup. The tests use synthetic messages. They do not verify a live Discord session. See [Contributing](CONTRIBUTING.md) for the development workflow.

## Credits and license

This fork builds on [Purgecord by feelmypain](https://github.com/feelmypain/purgecord) and the original [Undiscord by victornpb](https://github.com/victornpb/undiscord). The [MIT license](LICENSE) includes the original attribution requirements. This project is independent of Discord.
