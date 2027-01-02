#!/usr/bin/env python3
"""Relay one Delta Chat conversation to and from a line-oriented agent.

Usage (STATE is a private directory for the account, spool, and models):
  dc_bridge.py STATE run [NAME]  configure the bot account if needed (display name
                                 NAME, default cloros1), then relay;
                                 events go to stdout as JSON lines
  dc_bridge.py STATE send TEXT   queue TEXT as a text reply in the bound chat
  dc_bridge.py STATE say TEXT    queue TEXT as a voice reply (with TEXT as caption)

The first contact to complete the invite (securejoin) binds the chat;
messages from any other chat are reported without their content.
Incoming voice and audio messages carry a whisper.cpp `transcript`;
voice replies are spoken by Piper. STATE/models holds
ggml-base.en.bin and en_US-lessac-medium.onnx (+ .json).
"""

import asyncio
import json
import logging
from asyncio.subprocess import DEVNULL, PIPE
from pathlib import Path
from typing import Any, Callable, Coroutine, Iterator, Optional, TextIO, TypedDict

from deltachat_rpc_client import Account, AttrDict, DeltaChat, EventType
from deltachat_rpc_client.const import ViewType

RELAY_QR = "dcaccount:nine.testrun.org"
DISPLAY_NAME = "cloros1"
POLL_SECONDS = 1.0
WHISPER_MODEL = "ggml-base.en.bin"
PIPER_VOICE = "en_US-lessac-medium.onnx"

Exec = Callable[..., Coroutine[Any, Any, asyncio.subprocess.Process]]


class Reply(TypedDict):
    text: str
    voice: bool


class Outbox:
    """A spool directory of reply files, each a JSON `Reply`."""

    def __init__(self, path: Path, time_ns: Callable[[], int]):
        self.__path = path
        self.__time_ns = time_ns

    def put(self, reply: Reply) -> None:
        self.__path.mkdir(parents=True, exist_ok=True)
        name = f"{self.__time_ns()}.json"
        tmp = self.__path / f".{name}"
        tmp.write_text(json.dumps(reply), encoding="utf-8")
        tmp.rename(self.__path / name)

    def drain(self) -> Iterator[Reply]:
        if not self.__path.exists():
            return
        for item in sorted(self.__path.glob("[!.]*.json")):
            data = json.loads(item.read_text(encoding="utf-8"))
            item.unlink()
            yield Reply(text=str(data["text"]), voice=bool(data.get("voice", False)))


class BoundChat:
    """The id of the one chat this bridge relays, kept in a file."""

    def __init__(self, path: Path):
        self.__path = path

    def get(self) -> Optional[int]:
        if not self.__path.exists():
            return None
        return int(self.__path.read_text(encoding="utf-8"))

    def bind(self, chat_id: int) -> None:
        self.__path.write_text(str(chat_id), encoding="utf-8")


class Speech:
    """Speech to text and back, by ffmpeg, whisper-cli, and piper."""

    def __init__(self, exec: Exec, models: Path, scratch: Path, time_ns: Callable[[], int]):
        self.__exec = exec
        self.__models = models
        self.__scratch = scratch
        self.__time_ns = time_ns

    async def __run(self, *args: str, stdin: Optional[bytes] = None) -> bytes:
        proc = await self.__exec(*args, stdin=PIPE if stdin is not None else DEVNULL, stdout=PIPE, stderr=PIPE)
        out, err = await proc.communicate(stdin)
        if proc.returncode != 0:
            raise RuntimeError(f"{args[0]} exited {proc.returncode}: {err.decode(errors='replace')[-500:]}")
        return out

    def __fresh(self, suffix: str) -> Path:
        self.__scratch.mkdir(parents=True, exist_ok=True)
        return self.__scratch / f"{self.__time_ns()}{suffix}"

    async def transcribe(self, audio: str) -> str:
        wav = self.__fresh(".wav")
        try:
            await self.__run("ffmpeg", "-loglevel", "error", "-y", "-i", audio, "-ar", "16000", "-ac", "1", str(wav))
            out = await self.__run("whisper-cli", "-m", str(self.__models / WHISPER_MODEL), "-nt", "-np", "-f", str(wav))
        finally:
            wav.unlink(missing_ok=True)
        return out.decode().strip()

    async def synthesize(self, text: str) -> Path:
        wav = self.__fresh(".wav")
        ogg = wav.with_suffix(".ogg")
        try:
            await self.__run("piper", "-m", str(self.__models / PIPER_VOICE), "-f", str(wav), stdin=text.encode())
            await self.__run("ffmpeg", "-loglevel", "error", "-y", "-i", str(wav), "-c:a", "libopus", "-b:a", "32k", str(ogg))
        finally:
            wav.unlink(missing_ok=True)
        return ogg


def emit(stdout: TextIO, kind: str, **fields: object) -> None:
    stdout.write(json.dumps({"kind": kind, **fields}) + "\n")
    stdout.flush()


class Bridge:
    def __init__(self, account: Account, bound: BoundChat, speech: Speech, stdout: TextIO):
        self.__account = account
        self.__bound = bound
        self.__speech = speech
        self.__stdout = stdout

    def announce(self) -> None:
        chat_id = self.__bound.get()
        if chat_id is None:
            emit(self.__stdout, "invite", url=self.__account.get_qr_code())
        else:
            emit(self.__stdout, "ready", chat_id=chat_id)

    async def on_event(self, event: AttrDict) -> None:
        if event.kind == EventType.SECUREJOIN_INVITER_PROGRESS and event.progress == 1000:
            self.__on_joined(event.contact_id)
        elif event.kind == EventType.INCOMING_MSG:
            await self.__on_incoming(event.msg_id)
        elif event.kind == EventType.ERROR:
            logging.error("%s", event.msg)

    def __on_joined(self, contact_id: int) -> None:
        contact = self.__account.get_contact_by_id(contact_id)
        if self.__bound.get() is not None:
            emit(self.__stdout, "ignored_join", contact_id=contact_id)
            return
        chat = contact.create_chat()
        self.__bound.bind(chat.id)
        snap = contact.get_snapshot()
        emit(self.__stdout, "bound", chat_id=chat.id, name=snap.display_name, addr=snap.address)

    async def __on_incoming(self, msg_id: int) -> None:
        msg = self.__account.get_message_by_id(msg_id)
        snap = msg.get_snapshot()
        if snap.chat_id != self.__bound.get():
            emit(self.__stdout, "ignored_msg", chat_id=snap.chat_id)
            return
        msg.mark_seen()
        transcript = None
        if snap.file and snap.view_type in (ViewType.VOICE, ViewType.AUDIO):
            try:
                transcript = await self.__speech.transcribe(snap.file)
            except RuntimeError as err:
                logging.error("transcription failed: %s", err)
        emit(self.__stdout, "message", msg_id=msg_id, text=snap.text, file=snap.file, transcript=transcript)

    async def send(self, reply: Reply) -> None:
        chat_id = self.__bound.get()
        if chat_id is None:
            logging.error("no bound chat; dropping reply")
            return
        chat = self.__account.get_chat_by_id(chat_id)
        if not reply["voice"]:
            chat.send_text(reply["text"])
            return
        try:
            ogg = await self.__speech.synthesize(reply["text"])
        except RuntimeError as err:
            logging.error("speech synthesis failed; sending text: %s", err)
            chat.send_text(reply["text"])
            return
        chat.send_message(text=reply["text"], viewtype=ViewType.VOICE, file=str(ogg))


def ensure_account(dc: DeltaChat, name: str) -> Account:
    accounts = dc.get_all_accounts()
    account = accounts[0] if accounts else dc.add_account()
    if not account.is_configured():
        logging.info("creating account via %s", RELAY_QR)
        account.set_config_from_qr(RELAY_QR)
        account.update_config(displayname=name, bot="1")
        account.configure()
    return account


async def relay(bridge: Bridge, account: Account, outbox: Outbox) -> None:
    loop = asyncio.get_running_loop()
    pending = loop.run_in_executor(None, account.wait_for_event)
    while True:
        done, _ = await asyncio.wait({pending}, timeout=POLL_SECONDS)
        if done:
            await bridge.on_event(pending.result())
            pending = loop.run_in_executor(None, account.wait_for_event)
        for reply in outbox.drain():
            await bridge.send(reply)


def main(argv: list[str], cwd: Path, Rpc: type, exec: Exec, stdout: TextIO, time_ns: Callable[[], int]) -> int:
    if len(argv) < 3:
        stdout.write(__doc__ or "")
        return 2
    state = cwd / argv[1]
    outbox = Outbox(state / "outbox", time_ns)
    match argv[2:]:
        case ["send", text]:
            outbox.put(Reply(text=text, voice=False))
            return 0
        case ["say", text]:
            outbox.put(Reply(text=text, voice=True))
            return 0
        case ["run"]:
            name = DISPLAY_NAME
        case ["run", name]:
            pass
        case _:
            stdout.write(__doc__ or "")
            return 2
    state.mkdir(parents=True, exist_ok=True)
    speech = Speech(exec, state / "models", state / "scratch", time_ns)
    with Rpc(accounts_dir=str(state / "accounts")) as rpc:
        account = ensure_account(DeltaChat(rpc), name)
        bridge = Bridge(account, BoundChat(state / "chat_id"), speech, stdout)
        account.start_io()
        bridge.announce()
        asyncio.run(relay(bridge, account, outbox))
    return 0


if __name__ == "__main__":

    def _script_io() -> int:
        from asyncio import create_subprocess_exec
        from pathlib import Path
        from sys import argv, stdout
        from time import time_ns

        from deltachat_rpc_client import Rpc

        logging.basicConfig(level=logging.INFO)
        return main(
            argv=list(argv), cwd=Path.cwd(), Rpc=Rpc, exec=create_subprocess_exec, stdout=stdout, time_ns=time_ns
        )

    raise SystemExit(_script_io())
