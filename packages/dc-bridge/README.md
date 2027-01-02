# dc-bridge: talk with a Claude Code session over Delta Chat

`dc_bridge.py` makes a Claude Code session reachable from [Delta Chat](https://delta.chat/): text and voice notes in, text and voice notes out. The session watches the bridge's stdout for messages and queues replies with a second command.

## How it fits together

1. **Tools from nix.** `shell.nix` supplies [deltachat-rpc-server](https://github.com/chatmail/core/tree/main/deltachat-rpc-server) and its Python client, ffmpeg, [whisper.cpp](https://github.com/ggml-org/whisper.cpp) (speech to text) and [Piper](https://github.com/rhasspy/piper) (text to speech). Nothing is installed globally.
2. **A bot account on a chatmail relay.** On first run the bridge creates an account from `dcaccount:nine.testrun.org`, the default [chatmail](https://chatmail.at/) relay, and marks it as a bot.
3. **The invite is the capability.** The bridge prints an invite link (a securejoin QR URL). The first contact to complete that invite binds the chat; messages from any other chat are reported without their content. Whoever can see the link can claim the chat, so send it privately and confirm who joined out of band.
4. **Messages out as JSON lines.** Each event goes to stdout: `invite`, `bound`, `ready`, `message`, `ignored_msg`. The session follows the stream with Claude Code's Monitor tool, so each message arrives as a notification.
5. **Voice in.** Incoming voice and audio messages are converted by ffmpeg to 16 kHz WAV and transcribed by whisper.cpp (`ggml-base.en`); the `message` event carries a `transcript`.
6. **Replies through a spool.** The RPC server holds a lock on the account, so replies can't come from a second client. `send TEXT` and `say TEXT` drop a JSON file in `STATE/outbox`; the running bridge drains it every second. `say` runs Piper (`en_US-lessac-medium`), encodes Opus, and sends a voice message with the text as its caption.

The script follows [DisciplinedPython](https://codeberg.org/dckc/awesome-ocap/src/branch/master/style-guide/ocap-py-style-guide.md): only `_script_io()` touches ambient authority; `Speech`, `Outbox`, `BoundChat`, and `Bridge` each get just what they use.

## Run it

`STATE` is a private directory (mode 700) outside any repository: it holds the account's keys, the outbox, and the models. Each workspace that wants its own bot gets its own `STATE`; they can share one `models` directory by symlink.

```sh
STATE=~/.local/state/dc-bridge
mkdir -p -m 700 $STATE/models && cd $STATE/models
nix-shell $OLDPWD/shell.nix --run 'whisper-cpp-download-ggml-model base.en .'
v=https://huggingface.co/rhasspy/piper-voices/resolve/main/en/en_US/lessac/medium/en_US-lessac-medium.onnx
curl -sSfLO "$v" && curl -sSfLO "$v.json"
cd -
nix-shell --run "./dc_bridge.py $STATE run mybot" >> $STATE/events.jsonl
```

`mybot` is the bot's display name, set when the account is created; it defaults to `cloros1`.

In another shell:

```sh
nix-shell --run "./dc_bridge.py $STATE send 'hello'"
nix-shell --run "./dc_bridge.py $STATE say 'hello, in voice'"
```

Live calls aren't supported yet; voice is by voice note.
