# 0.9.0

**Back up the database before you upgrade.** 0.8 cannot open it after 0.9 did. To go back, restore the backup.

- **What agents did is listed in Agent Access**: the tool, whether it worked and the ID of what it was about. Never
  the content. `KIT_OUTCOME_URL` and `KIT_OUTCOME_KEY` are gone, and Agent Kit no longer collects outcomes from here.
- **The panel that shows a base in a chat comes with Tables.** `read_base` names it, and any app that shows MCP Apps
  can open it. It lets people read and change only what they may.
- **Fixed: a file could not be imported** when a cell among numbers or dates held only a space. It is blank now.
- **Fixed: a change could be answered with an error although it was saved.** It happened when another base filled a
  table from this one and its last update was slow.
- When something breaks inside the server, agents hear "Something went wrong here. Try again" and no internal text.
- An input that does not fit is refused as `Refused (invalid): …` on MCP, as it was over HTTP.
- It needs Node 26. The Docker image has it.
- Each release has `agent-tables-<version>.tgz`: unpack it, then `pnpm install --prod && pnpm start`.

What came before is in the [releases](https://github.com/levanify/agent-tables-sdk/releases).
