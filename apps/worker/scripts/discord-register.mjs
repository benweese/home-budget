// Tells Discord which slash commands Budget Bob has, for the household's ONE server (guild commands: they appear at once and
// only there). Run it once after setting the bot up (docs/discord-bot.md), and again whenever a command is added or changed.
// The three values come from the environment, never from an argument; nothing is printed but what happened:
//   read -rs DISCORD_BOT_TOKEN && export DISCORD_BOT_TOKEN
//   export DISCORD_APP_ID=<Application ID> DISCORD_GUILD_ID=<Server ID>
//   npm run discord:register -w @home-budget/worker
// The bot token is used only here, only to register: the Worker never has it. Unset it afterward.
// Node 22.18 or newer (the repo asks for 24) runs the TypeScript sources directly.
import { COMMAND_DEFINITIONS } from "../src/discord/definitions.ts";
import { registerCommands } from "./discord-register-lib.ts";

const result = await registerCommands(process.env, COMMAND_DEFINITIONS, (input, init) => fetch(input, init));
console.log(result.message);
process.exitCode = result.exitCode;
