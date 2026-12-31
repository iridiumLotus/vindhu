package org.vindhu.app.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.vindhu.app.data.Match
import org.vindhu.app.data.Profile

class ChatPinsTest {
    private val me = "@u_00000000000040008000000000000001:chat.example:8448"
    private val bob = "11111111-2222-4333-8444-5555555555AA"
    private val eve = "99999999-2222-4333-8444-555555555555"
    private fun account(id: String, server: String = "chat.example:8448") = "@u_" + id.replace("-", "").lowercase() + ":" + server
    private fun match(profile: String = bob, user: String = account(bob), room: String? = "!r1:chat.example", id: String = "m1") = Match(
        id = id, matrixUserId = user, roomId = room, matchedAt = "",
        profile = Profile(id = profile, displayName = "Bob", gender = "male", age = 30, atoll = "", island = "", maritalStatus = ""),
    )

    @Test fun acceptsTheProfilesOwnAccountOnly() {
        val pins = ChatPins(me)
        assertTrue(pins.allow(match(), "!r1:chat.example"))
        assertFalse(pins.allow(match(user = account(eve)), "!r1:chat.example"))
        assertFalse(pins.allow(match(user = "@eve:chat.example:8448"), null))
        assertFalse(pins.allow(match(user = account(bob, "elsewhere.example")), null))
        // My own account in a match's place.
        assertFalse(pins.allow(match(profile = "00000000-0000-4000-8000-000000000001", user = me), null))
    }

    @Test fun refusesAnotherAccountOrRoomForAKnownMatch() {
        val pins = ChatPins(me).remember(match(), "!r1:chat.example")
        assertTrue(pins.allow(match(), "!r1:chat.example"))
        assertTrue(pins.allow(match(room = null), null))
        assertFalse(pins.allow(match(), "!r2:chat.example"))
        // Bob's profile text with someone else's id and account.
        assertFalse(pins.allow(match(profile = eve, user = account(eve)), "!r1:chat.example"))
        // Another match isn't affected.
        assertTrue(pins.allow(match(profile = eve, user = account(eve), id = "m2"), "!r2:chat.example"))
    }

    @Test fun keepsTheFirstRoom() {
        val pins = ChatPins(me).remember(match(), "!r1:chat.example")
        assertEquals(pins, pins.remember(match(), "!r2:chat.example"))
    }

    @Test fun remembersTheKeyOfAKnownChatOnly() {
        val pins = ChatPins(me).remember(match(), "!r1:chat.example")
        assertEquals("key1", pins.rememberKey(match(), "key1").chats["m1"]?.key)
        // Accepted later: the new one counts, and account and room stay.
        val second = pins.rememberKey(match(), "key1").rememberKey(match(), "key2")
        assertEquals(ChatPin(account(bob), "!r1:chat.example", "key2"), second.chats["m1"])
        assertEquals(second, second.remember(match(), "!r1:chat.example"))
        assertEquals(pins, pins.rememberKey(match(id = "m2"), "key1"))
    }

    @Test fun readsPinsSavedBeforeKeysWereKept() {
        val old = kotlinx.serialization.json.Json.decodeFromString<ChatPins>(
            """{"owner":"$me","chats":{"m1":{"userId":"${account(bob)}","roomId":"!r1:chat.example"}}}""",
        )
        assertEquals(ChatPins(me).remember(match(), "!r1:chat.example"), old)
    }
}
