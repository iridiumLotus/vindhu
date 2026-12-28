package org.vindhu.app.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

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
}
