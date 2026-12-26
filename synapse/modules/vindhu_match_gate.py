"""Synapse module: chats exist only between two matched Vindhu users.

- Invites: only between matched, unblocked users (the Vindhu API decides, see
  /internal/may-invite), only into the match's own room, and only into a room nobody else has
  ever been a member of, so one room can never hold two different matches.
- Joins: only with a pending invite that the API still allows (the match may have ended since
  the invite was sent). Nobody can walk into a room by its ID.
- Encryption: set once at creation, Megolm only; it can't be changed or redacted afterwards.
  Messages must be encrypted: plaintext messages are refused, even from a modified app.
- Taking a message back: only whoever wrote it can. Both people have the same power level, so
  Matrix itself would let either of them remove the other's messages.
- Rooms: opened only with someone the API says may be invited, the trusted private preset only
  (both people get the same power level), no aliases, never published to a room directory.
- Room settings: only the few a private chat needs, each set once while the room is created
  (power levels, join rules, history visibility, guest access, encryption). Afterwards the only
  state anyone can send is their own join or leave, or an invite (checked above): no names,
  topics, bans or anything else stored in the clear.
- No 3pid (email) invites: they would make Synapse call a server the inviter chooses.
- New messages: the API hears that there is one, in which room and from whom, so it can send the
  other person a notification. It gets nothing of the message itself, not even the encrypted text.

Anything not explicitly allowed is refused. Message content never passes through here.
"""

import logging
from typing import Any, Dict, Mapping, Optional, Tuple, Union

from synapse.module_api import NOT_SPAM, ModuleApi
from synapse.module_api.errors import Codes

logger = logging.getLogger(__name__)

# Both people get the same power level, so neither can mute, kick or ban the other.
_PRESET = "trusted_private_chat"

# Events that aren't room state: everything a person writes goes out encrypted. Redactions are
# never encrypted (the server has to apply them), and only remove content.
_UNENCRYPTED_ALLOWED = {"m.room.encrypted", "m.room.redaction"}

# Room state a chat needs, each set exactly once while the room is created. Anything else
# (names, topics, avatars, aliases, upgrades, custom state) is refused.
_SET_ONCE = {"m.room.power_levels", "m.room.join_rules", "m.room.history_visibility", "m.room.guest_access", "m.room.encryption"}
_MEGOLM = "m.megolm.v1.aes-sha2"

# The apps send at most 2,000 characters in a message. What's inside can't be read here, only its size:
# this leaves room for that many in any script, and stops a modified app from sending far more.
_MAX_CIPHERTEXT = 24_000
# Everything around it: which phone and key it's from, and which message it answers. The server can read this.
_MAX_AROUND = 4_000

# What an encrypted event says about itself outside the encryption. These change or answer an
# earlier message (an edit, a reaction, a step of a verification), so they aren't news.
_NOT_NEWS = {"m.replace", "m.annotation", "m.reference"}


class VindhuMatchGate:
    def __init__(self, config: Dict[str, Any], api: ModuleApi):
        self._api = api
        self._url = config["api_url"].rstrip("/") + "/internal/may-invite"
        self._new_message_url = config["api_url"].rstrip("/") + "/internal/new-message"
        self._token = config["internal_token"]
        self._admins = set(config.get("admin_users", []))
        api.register_spam_checker_callbacks(
            user_may_invite=self.user_may_invite,
            user_may_join_room=self.user_may_join_room,
            user_may_create_room=self.user_may_create_room,
            user_may_create_room_alias=self.user_may_create_room_alias,
            user_may_publish_room=self.user_may_publish_room,
            user_may_send_3pid_invite=self.user_may_send_3pid_invite,
        )
        api.register_third_party_rules_callbacks(
            check_event_allowed=self.check_event_allowed,
            on_new_event=self.on_new_event,
        )

    @staticmethod
    def parse_config(config: Dict[str, Any]) -> Dict[str, Any]:
        for key in ("api_url", "internal_token"):
            if not config.get(key):
                raise Exception(f"vindhu_match_gate: '{key}' is required")
        return config

    # ---- Invites and joins ---------------------------------------------------

    async def _api_allows(self, inviter: str, invitee: str, room_id: Optional[str]) -> bool:
        args = {"inviter": inviter, "invitee": invitee}
        if room_id is not None:
            args["room"] = room_id
        try:
            result = await self._api.http_client.get_json(
                self._url,
                args=args,
                headers={"Authorization": [f"Bearer {self._token}"]},
            )
        except Exception:
            # Fail closed: if the API is down, nobody can start or join chats.
            logger.exception("vindhu_match_gate: API call failed")
            return False
        return result.get("allowed") is True

    async def user_may_invite(self, inviter: str, invitee: str, room_id: str) -> Union["NOT_SPAM", Codes]:
        if inviter in self._admins:
            return NOT_SPAM
        # One room per match: nobody but these two may ever have been in the room. Members who
        # left count too, so a room can't be emptied and reused for someone else.
        try:
            state = await self._api.get_room_state(room_id, [("m.room.member", None)])
        except Exception:
            logger.exception("vindhu_match_gate: reading room state failed")
            return Codes.FORBIDDEN
        for (_, member), _event in state.items():
            if member not in (inviter, invitee):
                return Codes.FORBIDDEN
        return NOT_SPAM if await self._api_allows(inviter, invitee, room_id) else Codes.FORBIDDEN

    async def user_may_join_room(self, user: str, room: str, is_invited: bool) -> Union["NOT_SPAM", Codes]:
        # Not called for the creator's own join during room creation.
        if user in self._admins:
            return NOT_SPAM
        if not is_invited:
            return Codes.FORBIDDEN
        # The invite may be older than an unmatch or block: ask again, as the person who invited.
        try:
            state = await self._api.get_room_state(room, [("m.room.member", user)])
        except Exception:
            logger.exception("vindhu_match_gate: reading room state failed")
            return Codes.FORBIDDEN
        invite = state.get(("m.room.member", user))
        if invite is None or invite.content.get("membership") != "invite":
            return Codes.FORBIDDEN
        if invite.sender in self._admins:
            return NOT_SPAM
        return NOT_SPAM if await self._api_allows(invite.sender, user, room) else Codes.FORBIDDEN

    async def user_may_send_3pid_invite(self, inviter: str, medium: str, address: str, room_id: str) -> Union["NOT_SPAM", Codes]:
        return Codes.FORBIDDEN

    # ---- New messages --------------------------------------------------------

    async def on_new_event(self, event: Any, state_events: Any) -> None:
        if event.type != "m.room.encrypted" or event.is_state() or event.sender in self._admins:
            return
        relation = event.content.get("m.relates_to")
        kind = relation.get("rel_type") if isinstance(relation, Mapping) else None
        # It comes from the sender's app, so it can be anything, also something a set can't look up.
        if isinstance(kind, str) and kind in _NOT_NEWS:
            return
        # In the background: the message is on its way already and never waits for this.
        self._api.run_as_background_process(
            "vindhu_new_message", self._tell_new_message, room_id=event.room_id, sender=event.sender
        )

    async def _tell_new_message(self, room_id: str, sender: str) -> None:
        try:
            await self._api.http_client.post_json_get_json(
                self._new_message_url,
                {"room": room_id, "sender": sender},
                headers={"Authorization": [f"Bearer {self._token}"]},
            )
        except Exception as e:
            # Only a notification is lost (an older API doesn't know this address at all).
            logger.warning("vindhu_match_gate: telling the API of a new message failed: %s", type(e).__name__)

    # ---- Rooms ---------------------------------------------------------------

    async def user_may_create_room(self, user_id: str, room_config: Optional[Dict[str, Any]] = None) -> Union["NOT_SPAM", Codes]:
        if user_id in self._admins:
            return NOT_SPAM
        if room_config is None:
            # Older Synapse without the room config: can't check, so refuse rather than guess.
            return Codes.FORBIDDEN
        if room_config.get("preset") != _PRESET:
            return Codes.FORBIDDEN
        # Power levels come only from the preset: an override could leave the other person unable
        # to write, or let the creator kick them.
        if room_config.get("power_level_content_override") is not None:
            return Codes.FORBIDDEN
        if room_config.get("visibility", "private") != "private" or room_config.get("room_alias_name"):
            return Codes.FORBIDDEN
        # Exactly one invite: a chat is always opened with the match in it (the invite itself goes
        # through user_may_invite). Rooms with nobody else in them would only pile up.
        invites = room_config.get("invite") or []
        if room_config.get("invite_3pid") or len(invites) != 1 or invites[0] == user_id:
            return Codes.FORBIDDEN
        # The server's default room version and creation content: a custom one could add room
        # creators (who outrank everyone) or make a special room type such as a space.
        if room_config.get("room_version") is not None or room_config.get("creation_content"):
            return Codes.FORBIDDEN
        if room_config.get("name") or room_config.get("topic"):
            return Codes.FORBIDDEN  # would be stored in the clear
        for ev in room_config.get("initial_state") or []:
            if ev.get("type") == "m.room.power_levels" or ev.get("state_key", "") != "":
                return Codes.FORBIDDEN
            if ev.get("type") not in _SET_ONCE or not self._value_allowed(ev.get("type"), ev.get("content") or {}):
                return Codes.FORBIDDEN
        # Synapse creates the room before it sends the invite, so a refused invite would still
        # leave an empty room behind: ask the API first (no room yet, so no room ID).
        if not isinstance(invites[0], str) or not await self._api_allows(user_id, invites[0], None):
            return Codes.FORBIDDEN
        return NOT_SPAM

    async def user_may_create_room_alias(self, user_id: str, room_alias: Any) -> Union["NOT_SPAM", Codes]:
        return NOT_SPAM if user_id in self._admins else Codes.FORBIDDEN

    async def user_may_publish_room(self, user_id: str, room_id: str) -> Union["NOT_SPAM", Codes]:
        return NOT_SPAM if user_id in self._admins else Codes.FORBIDDEN

    # ---- Room settings -------------------------------------------------------

    @staticmethod
    def _value_allowed(event_type: Optional[str], content: Dict[str, Any]) -> bool:
        if event_type == "m.room.join_rules" and content.get("join_rule") != "invite":
            return False
        if event_type == "m.room.history_visibility" and content.get("history_visibility") == "world_readable":
            return False
        if event_type == "m.room.encryption" and content.get("algorithm") != _MEGOLM:
            return False
        # m.room.guest_access is left alone: the private presets set "can_join", and guest
        # accounts are disabled on this server anyway.
        return True

    async def check_event_allowed(self, event: Any, state_events: Any) -> Tuple[bool, Optional[dict]]:
        if event.sender in self._admins:
            return True, None
        if event.type == "m.room.redaction" and not event.is_state():
            return await self._redaction_allowed(event), None
        if not event.is_state():
            # Plaintext would be readable by the server, and the other app couldn't tell it apart
            # from a real message: only encrypted events (and redactions) are let through.
            if event.type not in _UNENCRYPTED_ALLOWED:
                return False, None
            return self._message_allowed(event.content), None
        if event.type == "m.room.create":
            return True, None  # only ever the room's first event
        if event.type == "m.room.member":
            return self._membership_allowed(event, state_events), None
        if event.type in _SET_ONCE:
            # Set while the room is created, then never changed.
            if event.get_state_key() != "" or (event.type, "") in state_events:
                return False, None
            return self._value_allowed(event.type, event.content), None
        return False, None

    @staticmethod
    def _message_allowed(content: Any) -> bool:
        ciphertext = content.get("ciphertext")
        if content.get("algorithm") != _MEGOLM or not isinstance(ciphertext, str) or len(ciphertext) > _MAX_CIPHERTEXT:
            return False
        return len(str({key: value for key, value in content.items() if key != "ciphertext"})) <= _MAX_AROUND

    async def _redaction_allowed(self, event: Any) -> bool:
        """Only your own message, in the same chat. Never a room setting: redacting one would strip it."""
        # Anything else in there (a reason) would be readable by the server.
        if set(event.content) - {"redacts"}:
            return False
        target_id = getattr(event, "redacts", None) or event.content.get("redacts")
        if not isinstance(target_id, str):
            return False
        try:
            # The module API has no call for reading one event.
            target = await self._api._store.get_event(target_id, allow_none=True)
        except Exception:
            logger.exception("vindhu_match_gate: reading the message to remove failed")
            return False
        if target is None:
            return False
        # Taking back an edit would bring the old text back without "Edited". The apps never send edits.
        # One that hides what it is inside the encryption can't be told apart.
        relation = target.content.get("m.relates_to")
        if isinstance(relation, Mapping) and relation.get("rel_type") == "m.replace":
            return False
        return (
            target.type == "m.room.encrypted"
            and not target.is_state()
            and target.room_id == event.room_id
            and target.sender == event.sender
        )

    @staticmethod
    def _membership_allowed(event: Any, state_events: Any) -> bool:
        membership = event.content.get("membership")
        target = event.get_state_key()
        # The creator's own join, before the room has power levels.
        if ("m.room.power_levels", "") not in state_events:
            return membership == "join" and target == event.sender
        # Invites are checked by user_may_invite (and joins by user_may_join_room).
        if membership == "invite":
            return target != event.sender
        # Otherwise only your own join or leave (a profile change is a join too). No bans, kicks
        # or knocks: they would only add other people's names to the room.
        return target == event.sender and membership in ("join", "leave")
