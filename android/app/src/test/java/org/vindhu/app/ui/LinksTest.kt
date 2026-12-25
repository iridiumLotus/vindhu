package org.vindhu.app.ui

import org.junit.Assert.assertEquals
import org.junit.Test

class LinksTest {
    @Test
    fun `says the address when no app can open a link`() {
        assertEquals("No email app found. Our address is feedback@vindhu.date", cannotOpen("mailto:feedback@vindhu.date"))
        assertEquals("No browser found. The page is vindhu.date/#about", cannotOpen("https://vindhu.date/#about"))
    }
}
