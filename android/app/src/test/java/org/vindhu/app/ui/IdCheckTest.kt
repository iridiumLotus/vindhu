package org.vindhu.app.ui

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.vindhu.app.data.ApiException
import org.vindhu.app.data.IdCheck
import org.vindhu.app.data.Me
import org.vindhu.app.ui.screens.idCheckMessage
import org.vindhu.app.ui.screens.idCheckNews

class IdCheckTest {
    private val json = Json { ignoreUnknownKeys = true }

    @Test fun aServerWithoutIdChecksOffersNone() {
        val me = json.decodeFromString<Me>("""{"userId":"u","matrixUserId":"@u:x","profile":{"id":"u","displayName":"A","gender":"male","age":30,"atoll":"","island":"","maritalStatus":"divorced"}}""")
        assertNull(me.idCheck)
        assertEquals(false, me.profile!!.idChecked)
        assertNull(me.profile.checkedOnly)
        assertNull(json.decodeFromString<Me>("""{"userId":"u","matrixUserId":"@u:x","profile":null,"idCheck":null}""").idCheck)
    }

    @Test fun eachReasonHasItsOwnWords() {
        val said = listOf(429 to "too_many_tries", 503 to "none_left", 503 to "try_later", 404 to "not_offered").map { (status, code) -> ApiException(status, code).idCheckMessage() }
        assertEquals(4, said.toSet().size)
        assertTrue(said.none { "code" in it || "minutes" in it })
        assertNull(idCheckNews(IdCheck("none")))
        assertNull(idCheckNews(null))
    }

    @Test fun aMismatchSaysWhichDetail() {
        fun text(vararg wrong: String) = idCheckNews(IdCheck("mismatch", wrong = wrong.toList()))!!.second
        assertEquals("The birth date on your card isn't the one on your profile. Correct your birth date under Edit profile and try again.", text("birth_date"))
        assertEquals("The sex on your card isn't the one on your profile. If the sex on your profile is wrong, write to feedback@vindhu.date.", text("sex"))
        assertTrue(text("name", "birth_date", "sex").startsWith("The name, birth date and sex on your card aren't the ones on your profile. Correct your name and birth date under"))
        assertTrue(text().startsWith("The name, birth date or sex on your card"))
    }
}
