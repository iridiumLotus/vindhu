package org.vindhu.app.data

import java.time.LocalDate
import java.time.Period
import java.time.ZoneId

/**
 * Sample people for demo mode, screenshots and store review. All fictional.
 * By default the demo user is a man seeing women; [asWoman] flips it (launch extra `-e as woman`).
 */
object DemoData {
    val idCheck = IdCheckOffer("Didit", "Didit, a company that checks IDs, looks at your national ID card and a selfie. You send them to Didit, not to us. " +
        "We get the result and compare the card with the full name you type here, and with the birth date and sex on your profile. Then we ask Didit to delete everything.", card = "national ID card")

    fun ageFrom(birthDate: String): Int =
        runCatching { Period.between(LocalDate.parse(birthDate), LocalDate.now()).years }.getOrDefault(0)

    /** Set before entering demo mode. */
    var asWoman = false

    /** Looking for friends: true with their own gender, false from before that. Null: not looking for friends. */
    var friends: Boolean? = null

    val me get() = (if (asWoman) Women.me else Men.me).let { if (friends == null) it else it.copy(lookingFor = "friendship", friends = friends) }
    /** The others looking for friends: those the other demo is shown. */
    val friendProfiles get() = (if (asWoman) Men.profiles else Women.profiles).take(3).map { it.copy(id = "f" + it.id, lookingFor = "friendship") }
    val profiles get() = if (asWoman) Women.profiles else Men.profiles
    /** One of them asked already. */
    val receivedAsFriend get() = Interest(friendProfiles.last(), "pending", "2026-11-29T07:40:00Z")
    val received get() = if (asWoman) Women.received else Men.received
    val matches get() = if (asWoman) Women.matches else Men.matches
    val conversations: Map<String, List<ChatMessage>>
        get() = if (asWoman) Men.conversations.mapValues { (_, list) -> list.map { it.copy(isOwn = !it.isOwn) } }
        else Men.conversations
}

/** This morning, so the sample chat never looks old. */
private fun today(minutes: Long): Long =
    LocalDate.now().atTime(8, 0).plusMinutes(minutes).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()

/** The demo as a man: profiles of women. */
private object Men {
    val me = Profile(
        id = "demo-me", displayName = "Ahmed", gender = "male", age = 30, atoll = "Kaafu", island = "Malé",
        job = "Software engineer", education = "Degree", heightCm = 175, maritalStatus = "never_married",
        about = "Quiet weekends, early fishing trips and good books. Looking for someone kind to build a home with.",
        birthDate = "1996-02-14", art = 1,
    )

    val profiles = listOf(
        Profile(
            "p1", "Aishath", "female", 28, "Gnaviyani", "Fuvahmulah", "Teacher", "Degree", 160, "never_married",
            "Happiest by the sea with a good book. Teaching is my calling, and family comes first.",
            art = 0,
            details = mapOf("smoking" to "no", "children" to "none", "wantsChildren" to "yes", "moveIsland" to "maybe", "livesWith" to "family", "schedule" to "early"),
            interests = listOf("reading", "snorkelling", "baking", "travel"),
            answers = listOf(
                Answer("matters_most", "Kindness when things are hard, not only when they're easy."),
                Answer("free_day", "Baking for my nieces, then a swim before sunset."),
            ),
            idChecked = true,
        ),
        Profile(
            "p2", "Mariyam", "female", 27, "Seenu", "Hithadhoo", "Nurse", "Diploma", 158, "never_married",
            "Night shifts taught me patience. Family means everything to me. I make the best mas huni on Addu.",
            art = 9,
        ),
        Profile(
            "p3", "Fathimath", "female", 31, "Kaafu", "Malé", "Civil servant", "Master's", 163, "divorced",
            "Calm, organised and a big believer in second chances. Weekend snorkeler.",
            art = 2, idChecked = true,
        ),
        Profile(
            "p4", "Hawwa", "female", 26, "Haa Dhaalu", "Kulhudhuffushi", "Accountant", "Degree", 155, "never_married",
            "Numbers by day, baking by night. Looking for someone ready to settle down.",
            art = 3,
        ),
        Profile(
            "p5", "Aminath", "female", 29, "Gaafu Dhaalu", "Thinadhoo", "Doctor", "MBBS", 165, "never_married",
            "Working at the regional hospital. I want a partner who supports each other's goals.",
            art = 4,
        ),
        Profile(
            "p6", "Shifa", "female", 25, "Kaafu", "Hulhumalé", "Designer", "Degree", 157, "never_married",
            "Sketchbook always in my bag. Sunsets at the beach, long talks and kindness.",
            art = 14,
        ),
    )

    val received = listOf(
        Interest(
            Profile("r1", "Nashwa", "female", 27, "Laamu", "Gan", "Pharmacist", "Degree", 159, "never_married",
                "Simple, honest and close to my family.", art = 6),
            "pending", "2026-11-29T07:40:00Z", "happy_home",
        ),
        Interest(
            Profile("r2", "Raheema", "female", 30, "Raa", "Ungoofaaru", "Island council officer", "Diploma", 161, "widowed",
                "Strong faith, warm heart. Looking for a respectful, patient partner.", art = 10),
            "pending", "2026-11-28T18:05:00Z",
        ),
        Interest(
            Profile("r3", "Zahura", "female", 29, "Baa", "Eydhafushi", "Primary teacher", "Degree", 158, "never_married",
                "Patient, cheerful and happiest around children and good food.", art = 1),
            "pending", "2026-11-28T09:20:00Z",
        ),
        Interest(
            Profile("r4", "Nahula", "female", 32, "Seenu", "Hithadhoo", "Bank officer", "Degree", 164, "divorced",
                "Steady, honest and ready for a fresh start.", art = 8),
            "pending", "2026-11-27T16:45:00Z",
        ),
        Interest(
            Profile("r5", "Ziyana", "female", 26, "Kaafu", "Hulhumalé", "Dental nurse", "Diploma", 157, "never_married",
                "Morning walks, strong tea and long phone calls with my mother.", art = 7),
            "pending", "2026-11-27T06:10:00Z",
        ),
    )

    val matches = listOf(
        Match(
            "m1",
            Profile("q1", "Shaha", "female", 28, "Alifu Alifu", "Rasdhoo", "Resort HR manager", "Degree", 162, "never_married",
                "Island girl working on resorts. Love diving and family dinners.", art = 12),
            "@demo-q1:vindhu.local", "!demo1:vindhu.local", "2026-11-27T12:00:00Z",
        ),
        Match(
            "m2",
            Profile("q2", "Liusha", "female", 26, "Kaafu", "Malé", "Lawyer", "LLB", 156, "never_married",
                "Coffee, books and debates I usually win.", art = 13),
            "@demo-q2:vindhu.local", null, "2026-11-28T15:30:00Z",
        ),
    )

    val conversations: Map<String, List<ChatMessage>> = mapOf(
        "m1" to listOf(
            ChatMessage("1", "Assalaamu alaikum! Thank you for accepting 🙂", true, today(0)),
            ChatMessage("2", "Wa alaikumussalaam! Nice to meet you, Ahmed.", false, today(5)),
            ChatMessage("3", "Your profile says you dive. Where's your favourite spot?", true, today(10)),
            ChatMessage("4", "Rasdhoo Madivaru, hammerheads in the early morning. You should try it!", false, today(15)),
            ChatMessage("5", "That sounds amazing. Maybe our families could meet first 😄", true, today(20)),
            ChatMessage("6", "I'd like that. Let's plan it for Friday.", false, today(25)),
        ),
        "m2" to listOf(
            ChatMessage("1", "Assalaamu alaikum! How was the trip?", true, today(0)),
            ChatMessage("2", "Wa alaikumussalaam! Calm sea the whole way. Look:", false, today(4)),
            ChatMessage("3", "Photo", false, today(5), photo = ChatPhoto("demo-theirs", null, 1200, 900)),
            ChatMessage("4", "Beautiful. This was my evening:", true, today(9)),
            ChatMessage("5", "Photo", true, today(10), photo = ChatPhoto("demo-mine", null, 900, 1200)),
        ),
    )
}

/** The demo as a woman: profiles of men. Match m1 is the same couple seen from her side. */
private object Women {
    val me = Men.matches[0].profile.copy(id = "demo-me", birthDate = "1998-05-03")

    val profiles = listOf(
        Profile(
            "w1", "Ibrahim", "male", 31, "Seenu", "Hithadhoo", "Marine engineer", "Degree", 178, "never_married",
            "Home port is Addu, heart is with family. I cook a mean garudhiya and fix anything with an engine.",
            art = 5,
            details = mapOf("smoking" to "no", "children" to "none", "wantsChildren" to "yes", "moveIsland" to "yes", "exercise" to "often"),
            interests = listOf("fishing", "diving", "football", "cooking"),
            answers = listOf(
                Answer("family_says", "The one who fixes everything, and burns the rice."),
                Answer("home_feels_right", "There's garudhiya on the table and everyone's back from work."),
            ),
        ),
        Profile(
            "w2", "Hassan", "male", 29, "Kaafu", "Malé", "Architect", "Master's", 175, "never_married",
            "Drawing houses all week, hoping to build our own one day. Football on Fridays.",
            art = 8,
        ),
        Profile(
            "w3", "Mohamed", "male", 33, "Lhaviyani", "Naifaru", "Fisheries officer", "Degree", 172, "divorced",
            "Early riser, calm, honest. Out on the reef whenever I can. Ready to start again with the right person.",
            art = 7,
        ),
        Profile(
            "w4", "Ali", "male", 28, "Gnaviyani", "Fuvahmulah", "Pilot", "Diploma", 180, "never_married",
            "Seaplane pilot. Island hopping for work, but I always come home to family dinners.",
            art = 11,
        ),
        Profile(
            "w5", "Yoosuf", "male", 30, "Seenu", "Feydhoo", "Pharmacist", "Degree", 170, "never_married",
            "Quiet, kind and a good listener. Looking for a partner to grow with in faith and life.",
            art = 0,
        ),
        Profile(
            "w6", "Hussain", "male", 32, "Kaafu", "Hulhumalé", "Police officer", "Degree", 176, "never_married",
            "Serious at work, silly at home. Beach runs at sunrise and long talks with good tea.",
            art = 4,
        ),
    )

    val received = listOf(
        Interest(
            Profile("wr1", "Ismail", "male", 29, "Baa", "Eydhafushi", "Teacher", "Degree", 174, "never_married",
                "Teaching maths and learning patience every day. Close to my family.", art = 6),
            "pending", "2026-11-29T07:40:00Z",
        ),
        Interest(
            Profile("wr2", "Zayan", "male", 31, "Kaafu", "Malé", "Bank officer", "Master's", 177, "never_married",
                "Respectful, steady and ready to settle down. Weekend fishing trips.", art = 10),
            "pending", "2026-11-28T18:05:00Z",
        ),
        Interest(
            Profile("wr3", "Shaheem", "male", 28, "Laamu", "Fonadhoo", "Electrician", "Diploma", 173, "never_married",
                "Good with my hands and better with my word. Family first.", art = 1),
            "pending", "2026-11-28T09:20:00Z",
        ),
        Interest(
            Profile("wr4", "Nazim", "male", 34, "Haa Dhaalu", "Kulhudhuffushi", "Carpenter", "Diploma", 176, "widowed",
                "Calm seas, calm mind. Hoping to share both again.", art = 8),
            "pending", "2026-11-27T16:45:00Z",
        ),
        Interest(
            Profile("wr5", "Naail", "male", 27, "Kaafu", "Malé", "Nurse", "Degree", 171, "never_married",
                "Patient at work and at home. I make good roshi.", art = 3),
            "pending", "2026-11-27T06:10:00Z",
        ),
    )

    val matches = listOf(
        Match("m1", Men.me.copy(id = "wq1"), "@demo-wq1:vindhu.local", "!demo1:vindhu.local", "2026-11-27T12:00:00Z"),
        Match(
            "m2",
            Profile("wq2", "Ayaan", "male", 30, "Raa", "Ungoofaaru", "Doctor", "MBBS", 179, "never_married",
                "Island doctor. Coffee, cricket and long walks by the harbour.", art = 13),
            "@demo-wq2:vindhu.local", null, "2026-11-28T15:30:00Z",
        ),
    )
}
