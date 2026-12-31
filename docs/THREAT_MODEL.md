# Threat model

This document is honest about what Vindhu protects and what it doesn't, so users and reviewers can judge it.

## What is end-to-end encrypted

**Chat messages** between two matched people. The apps use the Matrix Rust SDK (Olm/Megolm, the same code Element X uses). Messages are encrypted on the sender's phone and decrypted on the recipient's phone. Synapse stores only ciphertext.

Every room is created encrypted, and Synapse also enforces `encryption_enabled_by_default_for_room_type: all`.

## What the server can see

| Data | Why |
|---|---|
| Email address | Sign-in. Also kept in a simple form (without the dots or +tags its provider ignores), so the same address can't be used for a second account. The same name at another domain of that provider counts as another address. New accounts need an address from a big mail provider, which keeps throwaway addresses out but not someone with several real ones. Never shown to other users. |
| Profile (name, age, atoll, island, job, education, height, marital status, about, short answers to profile questions, optional lifestyle answers and interests) | The server shows it to possible matches and filters on it. |
| Interests and the ready-made question sent with one, favourites, matches, blocks and people someone chose not to see, with timestamps | It has to, to run matching. The question at the top of a chat comes from the server too, not from the encrypted chat: a dishonest server could show another one from the app's own list, but no words of its own. The answer is an ordinary encrypted message. |
| The day someone last used the app | To leave them out of Discover after 60 days without it, until they come back. Only the date, written at most once a day, and never sent to an app. Others can guess a little from it: someone who disappears from Discover may be away, on a break or gone. Who looks every day and sees someone disappear as the date changes can guess that they last used the app 61 days before, and sees when they're back. |
| That two people were matched, and when it ended, for 7 days after | So that ending the match first doesn't keep messages out of a report. This record doesn't say who ended it. |
| That someone took back an interest before it was answered, and when, for 7 days after | So that they can still be reported or blocked if they then delete their account. |
| What someone is looking for, after a match too | The apps leave it out on a match's profile, so that changing between marriage and friendship isn't announced to matches. The server still sends it (older apps need it), so a changed app can see it. |
| That two people have a chat room, and when messages are sent and how big they are | Matrix metadata. Which message a reply answers isn't part of it: that travels inside the encrypted message, with a hash of the message it answers, so the server can't read it or make one up. |
| Where to reach a phone, if its owner turned on notifications | To send them. Deleted when they're turned off, at sign-out, with the account, and when the sign-in runs out after 30 days. A phone without a connection at that moment tells the server the next time the app is opened. |
| That someone's ID was checked and when, and a keyed hash of the card's number | The badge, that one card is only used for one account, and that blocks and reports still count when someone has the same card checked on a new account. The card's number, name and photos are never stored. |
| The full name of someone with the badge, as they typed it for the check | The name others see has to be part of it. The API only gives it to its owner. Whoever runs the server can read it in the database, like the rest of a profile. |
| Feedback sent in the app: the text, an email address if they gave one, app version, phone model and system version | To read and answer it. Linked to the account. Deleted with it, or 90 days after a moderator marked it as done. |
| Report evidence | Only the messages a reporter chooses to share. Their own app decrypts them. |

## Notifications

Off until someone turns them on in the app. They come through Apple (iOS) or Google's Firebase Cloud Messaging (Android), which is the only way to reach an app that isn't open.

- **Nothing in them.** A new interest, a new match and a new message all send the same thing: that there's something new. No name, no text, no chat, no count. The words "You have something new in Vindhu" are fixed (on Android the app writes them itself).
- **What Apple or Google learns:** that this phone has Vindhu with notifications on, and when it gets one. That shows roughly when someone's account is active, though not why. A phone gets at most one a minute.
- **What a relay sees:** the server can send notifications through a small relay at Cloudflare, so Apple and Google never learn the server's address. Cloudflare then sees what they see. The relay keeps no logs and no keys.
- **What the chat server says:** when an encrypted message is sent, the Synapse module tells the API which room and who sent it, both of which the API's server already knows. Matrix's own push system stays off.
- On Android nothing of Firebase runs before notifications are turned on, and its statistics are switched off.
- Someone holding the phone can see that there's something new in Vindhu, so the name of the app shows on the lock screen if the phone is set to show notifications there.

## The "Verified" badge

Optional, and only on servers that set it up. Someone sends their ID card and a selfie to Didit, a company that checks IDs, on Didit's own page. The server then asks Didit for the result.

- **What it means:** a real person showed a real card that fits the birth date and gender on their profile and the full name they typed, none of which can be changed afterwards. The name others see is any part of that full name, and can be changed to another part of it. Not that they're single, honest, or the one typing today.
- **What Didit learns:** the card and the selfie, and that they were for Vindhu. It gets a random code instead of an account, and nothing from the profile. The server asks it to delete everything as soon as there's a result, asks again after the check has run out, and keeps asking until Didit confirms. Whether Didit does is a matter of trust.
- **What this server learns:** the card's number, name, birth date, gender and expiry date, for a moment. It keeps when the check was, and a hash of the number made with two of the server's secrets. One of them is a file of its own, to be kept out of the backups. The full name it keeps is the one the person typed, not the one it read, and only once they have the badge: a check that ends any other way deletes it. There are few enough card numbers that someone with the database and both secrets could try them all, so whoever controls the running server can; a stolen database or backup isn't enough. The hash goes with the account, unless someone blocked or reported them (or still may, for 7 days: see limit 5): then it stays with that, and an account made with the same address gets it back. If the card is used on a new account and the old address signs up again as well, a block holds for both, and a report goes to the one with the card.
- **One card, one account, both ways:** an account that has had a card can't take another one. Someone whose card already has an account hears "no" instead of "it doesn't match", but only when everything on the card fits the profile: so whoever holds the card can tell that it has one.
- **Tries:** when each check was, how it ended and which of name, birth date and sex didn't match (never what the card says) is kept for about 40 days with a keyed hash of the address, also after the account is deleted. Otherwise signing up again would give new tries, and one person could use up everyone's.
- **What the relay sees:** requests to Didit go through the relay too, so Cloudflare could see what the server can, and Didit's API key. The relay keeps neither.
- **What the page says afterwards is ignored.** Only the server's own question to Didit counts, and no answer is never taken for a no.
- **Under 18 on the card** closes the account until a moderator has looked at it. Whoever has the link of an open check can finish it with their own card, for up to an hour. It ends when the account moves to another phone.
- **Verified people only:** someone with the badge can choose to see, and be seen by, only others with it. People who already have an interest or a match with them stay.

## Keys on the device

- **Android:** the Matrix SDK's SQLite store is encrypted with a random passphrase. That passphrase, the API token and the Matrix session are encrypted with an AES-256-GCM key held in the Android Keystore. App backup and device transfer are disabled for this data.
- **iOS:** the same three secrets are kept in the Keychain with `AfterFirstUnlockThisDeviceOnly`, so they don't sync to iCloud or restore to another device.
- Both apps also keep their own **Matrix password** (see below) in the same protected storage.

## Who can log in to your chat account

1. When chat is first set up, the API creates the Matrix account with a **random, single-use password** and hands it to the app once. The API keeps no copy; Synapse stores only its hash.
2. The app logs in, then immediately **replaces that password with a new random one that only the phone knows**, and tells the API the account is claimed. From then on the API refuses to issue chat credentials (`409 chat_already_set_up`). If a setup never finishes, only the sign-in that started it can try again.
3. **Moving to a new phone** is the one way back in. It needs a fresh sign-in (an emailed code) from the last 10 minutes, and it resets the password and **signs out every existing chat device**. Whenever a sign-in sets up or moves chat, sign-ins from before it stop working, so a lost phone can no longer open the account. The new phone then claims the account again.

Chat is set up the first time the app is open and the user has a match, not only when they open a chat, so the other person can already write to them. This never moves chat from another phone: only *Move here* does that. While the app is open it also joins chats a match has started, after the same checks as opening them, and notes which have something new. Which messages have been seen is kept only on the phone, encrypted; the server gets no read receipts.

## Chat backup

So a new phone can read old chats, each account keeps an **encrypted backup** on the server (Matrix secure backup and secret storage): the message keys, plus the account's own cross-signing keys. Everything in it is encrypted with a **recovery key** that the app creates on the phone. The server never sees that key.

- The app keeps the recovery key in the phone's protected storage and shows it under *Privacy & security*.
- It offers to save the key to **Google Password Manager** (Android) or **iCloud Keychain** (iOS), so a new phone can find it. That's optional. Whoever can get into that Google or Apple account *and* the server's backup could read the backed-up chats, which is the trade-off for not having to write the key down.
- On a new phone, the key unlocks the backup and lets the phone sign itself with the user's existing identity, so matches see **no** security-key warning.
- Without the key, the user can *Start over*: a new identity and a new backup. Old messages stay unreadable, and matches see the security-key warning described below.
- If the first phone is gone before its first backup was made, the account's cross-signing keys are lost. A new phone can't be signed then, so it gets no message keys and can't read new messages. The app says so and offers *Start over*; it never starts over by itself, because matches have to check a changed key. If the phone still has the security keys and only the backup is one nobody can open, the app replaces the backup by itself: matches see no change.

## Why a reset can't quietly read your chats

Even someone who controls the server can force a reset like the one above. Here is what they would get:

- **No past messages.** The keys for earlier messages exist only on the phones in the chat, and in backups the server can't decrypt without each user's recovery key.
- **No new messages either, without being noticed.** The apps share message keys only with devices their owner has **cross-signed** (`IdentityBasedStrategy` in the Matrix SDK). A device added through a reset isn't signed by the user's existing identity. To get messages, the attacker would have to create a **new identity**.
- **No messages that pass as theirs.** The other direction: a device added through a reset could *send* encrypted messages that claim to be from the victim. The apps don't show any message the server could have written (sent unencrypted, or encrypted by someone other than the account it claims to be from). A message from a device its owner's current identity never signed (or, for a match you verified, one whose identity changed since) is shown with a warning under it: "Couldn't confirm this came from their phone. Check with them before you trust it." The same goes for messages written as you by another device on your own account: "Couldn't confirm this came from your phone. If you didn't write it, tell them." A device signed by a brand-new identity passes this check: that case is the security-key warning below.
- **Restored messages can't prove who wrote them.** The chat backup is encrypted, but anyone who has its public key, including the server, can add message keys to it. After a move, messages read with keys from the backup are marked "Restored from your chat backup, so the sender can't be confirmed." A new reply to one of them says "Restored from backup" above it. If that note appears under a *new* message, don't trust it.
- **No swapping a match for another account.** A new account has no identity to compare with, so the apps check the account itself: it must be the one named after the match's profile, and it must stay the same, in the same room, as when the chat was first opened on that phone. Otherwise the chat is refused ("Something is wrong with this chat"). A phone that opens a chat for the first time has nothing to compare with yet; that is the trust on first use described below.
- **A new identity is visible.** Each app remembers ("pins") the identity of everyone it chats with, also when chats are moved to that phone again. If a match's identity changes, sending to them **stops**. The app shows "*Name*'s security key changed. Check with them by call or in person", and messages are held until the user confirms. Nothing goes out from a chat until this check has run and the room was seen to hold only the two of you. That includes messages still waiting to be sent: when the connection drops, sending stops until the phone has caught up with the server and checked the room again, and after the app restarts they wait until the chat is opened. This applies to every match, verified or not. One gap: a message already on its way out is encrypted for whoever the phone hears about just before it goes. A server that times it to that moment can get such a message, either with a new identity for a match you never verified, or by adding an account of its own to the room or swapping the match's for one. The warning appears, or the chat closes, right after. A chat that anyone else was ever in stays closed, even once they're gone.

So a forced reset either gets nothing, or makes the victim's matches see a security-key warning they're told to verify in person. That's the same model WhatsApp and Signal use for "safety number changed".

## Known weaknesses (MVP)

1. **Trust on first use, unless you verify.** The first time two people chat, their apps accept each other's identity without a check. An attacker who controls the server *before* the first message could slip in their own identity. A new phone remembers nobody's identity yet (nor does an Android phone where the app was installed again), so moving chats there is such a first time as well. The same goes for the first move after updating from a version before 1.0.7, if the chats were already on another phone by then. **Emoji verification closes this:** from the chat menu, *Check chat security* shows both people the same 7 emoji (Matrix SAS, the same idea as Telegram's key emoji). If they compare them on a call or in person and they match, nobody is in the middle, and the chat shows **Chat checked**. That says nothing about who the person is, and the app says so. If someone taps *They don't match*, the app warns them not to share anything sensitive and to report it. Verification is optional; the app encourages it before people meet. QR-code verification for in-person meetings is a possible later addition.
2. **The recovery key is only as safe as where it's kept.** If someone gets a user's recovery key (for example through their Google or Apple account) and the server's copy of their backup, they can read that user's backed-up chats.
3. **Metadata.** The server knows who matched with whom and when chats are active. Hiding that would need a very different design. Two more things any signed-in account can do through the chat server, because Synapse has no hook to restrict them:
   - **Look up another account's chat devices.** This shows whether someone has set up chat and when they reinstall or move phones, and that someone who seems gone still has an account (they may be taking a break). Device names say only "Vindhu".
   - **Send device-to-device messages to any account.** The apps ignore these unless they come from a match.
4. **The other person.** Encryption can't stop a match from screenshotting or photographing a chat. The Android app blocks screenshots on chat and recovery-key screens. iOS can't block screenshots, but the app hides chats and photos in the app-switcher preview. Neither stops a second phone photographing the screen.
5. **Moderation of chats is report-based.** Offensive text on a profile is swapped for something silly before it is saved, but nobody can scan encrypted chats, photos included. The apps keep a received photo covered, and don't download it, until it's tapped; it can be reported without being opened. The same goes for a photo of your own that was restored from the backup or came from a device that isn't confirmed, because the server could have put it there. A report never includes the photo itself. Abuse handling relies on reports, blocking, rate limits, a size limit for messages and the match gate. Someone can unsend a message before it's reported: the chat keeps "Message removed" with who sent it and when, and they can still be reported, but the text can't be added to the report any more. The apps never change a sent message, but a modified one can: the new text then says **Edited**, in the chat and in a report, and the old text is gone. Changed into something the apps don't show, it says **Message removed**. Taking such a change back would show the old text again without **Edited**. The server refuses that when it can see that the message was a change, but a modified app can hide that inside the encryption, and a server someone controls could leave a change out. Deleting the account doesn't get someone out of a report or a block: for 7 days the server remembers, under a keyed hash of their address, who they had matched with or sent an interest to, also one they took back. Those people can still report or block them, and signing up again with the same address doesn't take back a no from them. Someone who does that once they're back could notice who disappears from Discover, and so guess which account is theirs now. Another address does, until the same ID card is checked on it.
6. **Names are whatever people type.** A hidden name is revealed only once both people have shared, but nothing checks that a shared name is real, except with the "Verified" badge, where it's part of the name on their card. Someone can share a made-up name, see their match's real one, then unmatch. Hidden names stop strangers from seeing your name; they can't prove who the other person is. Meet safely and verify in person.

7. **Unsending is a request, not a guarantee.** The other person may have seen the message, and a modified app could keep it. The server erases the encrypted message about a week after it was unsent. The encrypted file of a photo stays until the sender deletes their account, but its key was in the message. "Message removed" itself isn't proof either: with nothing left to check, the server could make it appear under either name, or remove messages. It can't put words in anyone's mouth that way.
8. **Gender is whatever people say.** It can't be changed within an account, but nothing checks it, except with the "Verified" badge, where it has to match the card. Someone can sign up as another gender with a second address, or delete their account and start again, and then sees and can contact the people that gender may meet. That includes people looking for friends, who otherwise only meet their own gender. "Verified people only" keeps such an account away.

## Server-side guarantees

- People who haven't matched can't invite each other into a room. The Synapse match gate asks the API and **fails closed** if the API is down.
- Only whoever wrote a message can unsend it. Both people in a chat have the same rights in Matrix, which would let either of them remove the other's messages, so the match gate checks it.
- Someone taking a break isn't in Discover, and to anyone without a match or an open interest with them the API answers as if they weren't there.
- Blocking removes the match and stops new invites in either direction. A block also counts when the blocked person deletes their account and has the same card checked on a new one. Someone with two accounts could tell from that that the new account is the same person. Unblocking doesn't bring the match or its chat back, and an interest that was declined stays declined.
- Federation is off. The homeserver only talks to its own users.
- Deleting an account erases the profile, interests, matches and blocks, and deactivates the Matrix account with `erase: true`.

## Verifying a build

The code is public under the AGPL. CI builds the Android APK and the iOS simulator app from source on every push. Reproducible Android builds (for F-Droid) are on the roadmap.
