package org.vindhu.app.ui

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.vindhu.app.data.ApiException
import org.vindhu.app.data.IdCheck
import org.vindhu.app.data.IdCheckOffer
import org.vindhu.app.data.Me
import org.vindhu.app.ui.screens.idCheckMessage
import org.vindhu.app.ui.screens.idCheckNews

class IdCheckTest {
    private val json = Json { ignoreUnknownKeys = true }

    @Test fun anOlderServersOfferStillCounts() {
        val offer = json.decodeFromString<IdCheckOffer>("""{"by":"A","about":"B"}""")
        assertEquals(true to "", offer.left to offer.card)
    }

    @Test fun theBadgeIsOfferedOnceAndOnlyWhenACheckCanStart() {
        val offer = json.decodeFromString<IdCheckOffer>("""{"by":"A","about":"B","card":"C","left":true}""")
        val usedUp = json.decodeFromString<IdCheckOffer>("""{"by":"A","about":"B","card":"C","left":false}""")
        assertEquals(true, offersBadge(firstProfile = true, offer, checked = false))
        assertEquals(false, offersBadge(firstProfile = false, offer, checked = false))
        assertEquals(false, offersBadge(firstProfile = true, offer, checked = true))
        assertEquals(false, offersBadge(firstProfile = true, usedUp, checked = false))
        assertEquals(false, offersBadge(firstProfile = true, null, checked = false))
    }

    @Test fun aServerWithoutIdChecksOffersNone() {
        val me = json.decodeFromString<Me>("""{"userId":"u","matrixUserId":"@u:x","profile":{"id":"u","displayName":"A","gender":"male","age":30,"atoll":"","island":"","maritalStatus":"divorced"}}""")
        assertNull(me.idCheck)
        assertEquals(false, me.profile!!.idChecked)
        assertNull(me.profile.checkedOnly)
        assertNull(json.decodeFromString<Me>("""{"userId":"u","matrixUserId":"@u:x","profile":null,"idCheck":null}""").idCheck)
    }

    @Test fun eachReasonHasItsOwnWords() {
        val said = listOf(429 to "too_many_tries", 503 to "none_left", 503 to "try_later", 404 to "not_offered", 400 to "full_name_invalid", 400 to "name_not_in_full_name").map { (status, code) -> ApiException(status, code).idCheckMessage() }
        assertEquals(6, said.toSet().size)
        assertTrue(said.none { "code" in it || "minutes" in it })
        assertNull(idCheckNews(IdCheck("none")))
        assertNull(idCheckNews(null))
    }

    @Test fun aMismatchSaysWhichDetail() {
        fun text(vararg wrong: String) = idCheckNews(IdCheck("mismatch", wrong = wrong.toList()))!!.second
        assertEquals("The birth date on your card isn't the one you gave. Correct your birth date under Me, Edit profile.", text("birth_date"))
        assertEquals("The sex on your card isn't the one you gave. If the sex on your profile is wrong, write to feedback@vindhu.date.", text("sex"))
        assertTrue(text("name", "birth_date", "sex").startsWith("The full name, birth date and sex on your card aren't the ones you gave. Write your full name below exactly as it is on the card. Correct your birth date under"))
        assertTrue(text().startsWith("The full name, birth date or sex on your card"))
    }
}
