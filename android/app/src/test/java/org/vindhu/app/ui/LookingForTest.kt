package org.vindhu.app.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.vindhu.app.data.DemoData
import org.vindhu.app.data.friendshipUnanswered
import org.vindhu.app.data.toInput

class LookingForTest {
    private fun offered(gender: String, status: String) = lookingForOptions(gender, status).map { it.first }

    @Test
    fun `a married woman can only look for friends`() {
        assertEquals(listOf("friendship"), offered("female", "married"))
        for (status in listOf("", "never_married", "divorced", "widowed")) {
            assertEquals(listOf("marriage", "not_sure", "friendship"), offered("female", status))
        }
        // Nothing to ask her about it: the form says it already.
        assertNull(statusMismatch("female", "married", "friendship"))
    }

    @Test
    fun `a switch leaves married men out and brings them back`() {
        val offered = setOf("never_married", "divorced", "widowed", "married")
        assertFalse(leavesOut(MarriedAnswers, emptySet()))
        val hidden = leaveOut(MarriedAnswers, emptySet(), offered, true)
        assertEquals(setOf("never_married", "divorced", "widowed"), hidden)
        assertTrue(leavesOut(MarriedAnswers, hidden))
        // Off again shows everyone, as before.
        assertEquals(emptySet<String>(), leaveOut(MarriedAnswers, hidden, offered, false))
        // Her own choice stays, and choosing only married men can't end up as everyone.
        assertEquals(setOf("divorced"), leaveOut(MarriedAnswers, setOf("divorced", "married"), offered, true))
        assertEquals(setOf("divorced", "married"), leaveOut(MarriedAnswers, setOf("divorced"), offered, false))
        assertEquals(hidden, leaveOut(MarriedAnswers, setOf("married"), offered, true))
    }

    @Test
    fun `a switch leaves out men looking for another wife`() {
        val offered = offered("male", "").toSet() - "friendship"
        val hidden = leaveOut(AnotherWifeAnswers, emptySet(), offered, true)
        assertEquals(setOf("marriage", "not_sure"), hidden)
        assertFalse(leavesOut(AnotherWifeAnswers, setOf("marriage", "third_wife")))
        assertEquals(emptySet<String>(), leaveOut(AnotherWifeAnswers, hidden, offered, false))
    }

    @Test
    fun `a married man keeps every answer`() {
        assertEquals(listOf("marriage", "second_wife", "third_wife", "fourth_wife", "not_sure", "friendship"), offered("male", "married"))
        assertNotNull(statusMismatch("male", "married", "marriage"))
        assertNull(statusMismatch("male", "married", "friendship"))
    }

    @Test
    fun `friendship says who sees whom, and nothing else does`() {
        assertTrue(friendshipNote("male", "never_married", "friendship")!!.contains("other men"))
        assertTrue(friendshipNote("female", "married", "friendship")!!.startsWith("Married women"))
        assertFalse(friendshipNote("female", "divorced", "friendship")!!.contains("Married"))
        assertNull(friendshipNote("female", "never_married", "marriage"))
        assertNull(friendshipNote("", "", "friendship"))
    }

    @Test
    fun `only an answer moves someone who chose friendship before it changed`() {
        val before = DemoData.me.copy(lookingFor = "friendship", friends = false)
        assertTrue(before.friendshipUnanswered)
        assertFalse(before.copy(friends = true).friendshipUnanswered)
        assertFalse(before.copy(lookingFor = "marriage").friendshipUnanswered)
        // A server that doesn't know about it says nothing.
        assertFalse(before.copy(friends = null).friendshipUnanswered)
        // Saving the profile as it is doesn't answer for them.
        assertFalse(before.toInput().friendsOwnGender)
    }

    @Test
    fun `friends are never told about an interest or a match`() {
        val words = ContactWords(friends = true)
        val said = ContactWords::class.java.declaredMethods
            .filter { it.returnType == String::class.java && it.name != "say" }
            .map { m -> m.isAccessible = true; if (m.parameterCount == 0) m.invoke(words) as String else (m.invoke(words, if (m.name == "line") "matched" else "Sam") as String) }
        assertTrue(said.size > 25)
        for (text in said) assertFalse(text, Regex("interest|match|marr", RegexOption.IGNORE_CASE).containsMatchIn(text))
        assertEquals("Hello sent", words.line("sent"))
        assertNull(words.line(null))
        assertEquals("Accept Sam's interest?", ContactWords(friends = false).acceptTitle("Sam"))
    }
}
