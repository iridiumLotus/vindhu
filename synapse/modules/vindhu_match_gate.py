"""Synapse module: chats exist only between two matched Vindhu users.

- Invites: only between matched, unblocked users (the Vindhu API decides, see
  /internal/may-invite), and only into a room where the inviter is alone, so one room can
  never hold two different matches.
- Joins: only with a pending invite. Nobody can walk into a room by its ID.
- Rooms: private presets only, no aliases, never published to a room directory.
- Room settings: after creation nobody can open a room up (join rules, power levels,
  history visibility, aliases, upgrades).
- No 3pid (email) invites: they would make Synapse call a server the inviter chooses.

Anything not explicitly allowed is refused. Message content never passes through here.
"""

import logging
from typing import Any, Dict, Optional, Tuple, Union

from synapse.module_api import NOT_SPAM, ModuleApi
from synapse.module_api.errors import Codes

logger = logging.getLogger(__name__)

_PRIVATE_PRESETS = {"private_chat", "trusted_private_chat"}

# State that would open a room up or change who controls it. Allowed only while the room is
# being created (before the first m.room.power_levels exists).
_LOCKED_AFTER_CREATION = {"m.room.power_levels"}
_NEVER_ALLOWED = {"m.room.canonical_alias", "m.room.aliases", "m.room.tombstone", "m.room.third_party_invite"}


class VindhuMatchGate:
    def __init__(self, config: Dict[str, Any], api: ModuleApi):
        self._api = api
        self._url = config["api_url"].rstrip("/") + "/internal/may-invite"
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
        api.register_third_party_rules_callbacks(check_event_allowed=self.check_event_allowed)

    @staticmethod
    def parse_config(config: Dict[str, Any]) -> Dict[str, Any]:
        for key in ("api_url", "internal_token"):
            if not config.get(key):
                raise Exception(f"vindhu_match_gate: '{key}' is required")
        return config

    # ---- Invites and joins ---------------------------------------------------

    async def user_may_invite(self, inviter: str, invitee: str, room_id: str) -> Union["NOT_SPAM", Codes]:
        if inviter in self._admins:
            return NOT_SPAM
        # One room per match: the inviter must be alone in the room (nobody else joined or invited).
        try:
            state = await self._api.get_room_state(room_id, [("m.room.member", None)])
        except Exception:
            logger.exception("vindhu_match_gate: reading room state failed")
            return Codes.FORBIDDEN
        for (_, member), event in state.items():
            if member != inviter and event.content.get("membership") in ("join", "invite", "knock"):
                return Codes.FORBIDDEN
        try:
            result = await self._api.http_client.get_json(
                self._url,
                args={"inviter": inviter, "invitee": invitee},
                headers={"Authorization": [f"Bearer {self._token}"]},
            )
        except Exception:
            # Fail closed: if the API is down, nobody can start new chats.
            logger.exception("vindhu_match_gate: API call failed")
            return Codes.FORBIDDEN
        return NOT_SPAM if result.get("allowed") is True else Codes.FORBIDDEN

    async def user_may_join_room(self, user: str, room: str, is_invited: bool) -> Union["NOT_SPAM", Codes]:
        # Not called for the creator's own join during room creation.
        if user in self._admins or is_invited:
            return NOT_SPAM
        return Codes.FORBIDDEN

    async def user_may_send_3pid_invite(self, inviter: str, medium: str, address: str, room_id: str) -> Union["NOT_SPAM", Codes]:
        return Codes.FORBIDDEN

    # ---- Rooms ---------------------------------------------------------------

    async def user_may_create_room(self, user_id: str, room_config: Optional[Dict[str, Any]] = None) -> Union["NOT_SPAM", Codes]:
        if user_id in self._admins:
            return NOT_SPAM
        if room_config is None:
            # Older Synapse without the room config: can't check, so refuse rather than guess.
            return Codes.FORBIDDEN
        if room_config.get("preset") not in _PRIVATE_PRESETS:
            return Codes.FORBIDDEN
        if room_config.get("visibility", "private") != "private" or room_config.get("room_alias_name"):
            return Codes.FORBIDDEN
        if room_config.get("invite_3pid") or len(room_config.get("invite") or []) > 1:
            return Codes.FORBIDDEN
        if (room_config.get("creation_content") or {}).get("type"):
            return Codes.FORBIDDEN  # spaces and other special room types
        for ev in room_config.get("initial_state") or []:
            if not self._state_allowed(ev.get("type"), ev.get("content") or {}, creating=True):
                return Codes.FORBIDDEN
        return NOT_SPAM

    async def user_may_create_room_alias(self, user_id: str, room_alias: Any) -> Union["NOT_SPAM", Codes]:
        return NOT_SPAM if user_id in self._admins else Codes.FORBIDDEN

    async def user_may_publish_room(self, user_id: str, room_id: str) -> Union["NOT_SPAM", Codes]:
        return NOT_SPAM if user_id in self._admins else Codes.FORBIDDEN

    # ---- Room settings -------------------------------------------------------

    @staticmethod
    def _state_allowed(event_type: Optional[str], content: Dict[str, Any], creating: bool) -> bool:
        if event_type in _NEVER_ALLOWED:
            return False
        if event_type in _LOCKED_AFTER_CREATION and not creating:
            return False
        if event_type == "m.room.join_rules" and content.get("join_rule") != "invite":
            return False
        if event_type == "m.room.history_visibility" and content.get("history_visibility") == "world_readable":
            return False
        # m.room.guest_access is left alone: the private presets set "can_join", and guest
        # accounts are disabled on this server anyway.
        return True

    async def check_event_allowed(self, event: Any, state_events: Any) -> Tuple[bool, Optional[dict]]:
        if not event.is_state() or event.sender in self._admins:
            return True, None
        creating = ("m.room.power_levels", "") not in state_events
        return self._state_allowed(event.type, event.content, creating), None
