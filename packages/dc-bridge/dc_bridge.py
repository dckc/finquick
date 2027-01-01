#!/usr/bin/env python3
"""Relay one Delta Chat conversation to and from a line-oriented agent.

Usage (STATE is a private directory for the account and spool):
  dc_bridge.py STATE run         configure the bot account if needed, then relay;
                           events go to stdout as JSON lines
  dc_bridge.py STATE send TEXT   queue TEXT as a reply in the bound chat

The first contact to complete the invite (securejoin) binds the chat;
messages from any other chat are reported without their content.
"""

import asyncio
import json
import logging
from pathlib import Path
from typing import Callable, Iterator, Optional, TextIO

from deltachat_rpc_client import Account, AttrDict, DeltaChat, EventType

RELAY_QR = "dcaccount:nine.testrun.org"
DISPLAY_NAME = "cloros1"
POLL_SECONDS = 1.0


class Outbox:
    """A spool directory of reply files, each a JSON object with `text`."""

    def __init__(self, path: Path, time_ns: Callable[[], int]):
        self.__path = path
        self.__time_ns = time_ns

    def put(self, text: str) -> None:
        self.__path.mkdir(parents=True, exist_ok=True)
        name = f"{self.__time_ns()}.json"
        tmp = self.__path / f".{name}"
        tmp.write_text(json.dumps({"text": text}), encoding="utf-8")
        tmp.rename(self.__path / name)

    def drain(self) -> Iterator[str]:
        if not self.__path.exists():
            return
        for item in sorted(self.__path.glob("[!.]*.json")):
            text = json.loads(item.read_text(encoding="utf-8"))["text"]
            item.unlink()
            yield text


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


def emit(stdout: TextIO, kind: str, **fields: object) -> None:
    stdout.write(json.dumps({"kind": kind, **fields}) + "\n")
    stdout.flush()


class Bridge:
    def __init__(self, account: Account, bound: BoundChat, stdout: TextIO):
        self.__account = account
        self.__bound = bound
        self.__stdout = stdout

    def announce(self) -> None:
        chat_id = self.__bound.get()
        if chat_id is None:
            emit(self.__stdout, "invite", url=self.__account.get_qr_code())
        else:
            emit(self.__stdout, "ready", chat_id=chat_id)

    def on_event(self, event: AttrDict) -> None:
        if event.kind == EventType.SECUREJOIN_INVITER_PROGRESS and event.progress == 1000:
            self.__on_joined(event.contact_id)
        elif event.kind == EventType.INCOMING_MSG:
            self.__on_incoming(event.msg_id)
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

    def __on_incoming(self, msg_id: int) -> None:
        msg = self.__account.get_message_by_id(msg_id)
        snap = msg.get_snapshot()
        if snap.chat_id != self.__bound.get():
            emit(self.__stdout, "ignored_msg", chat_id=snap.chat_id)
            return
        msg.mark_seen()
        emit(self.__stdout, "message", msg_id=msg_id, text=snap.text, file=snap.file)

    def send(self, text: str) -> None:
        chat_id = self.__bound.get()
        if chat_id is None:
            logging.error("no bound chat; dropping reply")
            return
        self.__account.get_chat_by_id(chat_id).send_text(text)


def ensure_account(dc: DeltaChat) -> Account:
    accounts = dc.get_all_accounts()
    account = accounts[0] if accounts else dc.add_account()
    if not account.is_configured():
        logging.info("creating account via %s", RELAY_QR)
        account.set_config_from_qr(RELAY_QR)
        account.update_config(displayname=DISPLAY_NAME, bot="1")
        account.configure()
    return account


async def relay(bridge: Bridge, account: Account, outbox: Outbox) -> None:
    loop = asyncio.get_running_loop()
    pending = loop.run_in_executor(None, account.wait_for_event)
    while True:
        done, _ = await asyncio.wait({pending}, timeout=POLL_SECONDS)
        if done:
            bridge.on_event(pending.result())
            pending = loop.run_in_executor(None, account.wait_for_event)
        for text in outbox.drain():
            bridge.send(text)


def main(argv: list[str], cwd: Path, Rpc: type, stdout: TextIO, time_ns: Callable[[], int]) -> int:
    if len(argv) < 3:
        stdout.write(__doc__ or "")
        return 2
    state = cwd / argv[1]
    outbox = Outbox(state / "outbox", time_ns)
    match argv[2:]:
        case ["send", text]:
            outbox.put(text)
            return 0
        case ["run"]:
            pass
        case _:
            stdout.write(__doc__ or "")
            return 2
    state.mkdir(parents=True, exist_ok=True)
    with Rpc(accounts_dir=str(state / "accounts")) as rpc:
        account = ensure_account(DeltaChat(rpc))
        bridge = Bridge(account, BoundChat(state / "chat_id"), stdout)
        account.start_io()
        bridge.announce()
        asyncio.run(relay(bridge, account, outbox))
    return 0


if __name__ == "__main__":

    def _script_io() -> int:
        from pathlib import Path
        from sys import argv, stdout
        from time import time_ns

        from deltachat_rpc_client import Rpc

        logging.basicConfig(level=logging.INFO)
        return main(argv=list(argv), cwd=Path.cwd(), Rpc=Rpc, stdout=stdout, time_ns=time_ns)

    raise SystemExit(_script_io())
