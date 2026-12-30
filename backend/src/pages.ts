/** Public pages linked from the App Store and Google Play listings. */

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Our public pages: the same header, type and colours as the website. */
/** `siteUrl` is the website the header links to and the icon comes from (each server its own). */
export function page(title: string, description: string, body: string, siteUrl = "https://vindhu.date"): string {
  const site = escapeHtml(siteUrl.replace(/\/+$/, ""));
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(title)} · Vindhu</title>
<meta name="description" content="${escapeHtml(description)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Vindhu">
<meta property="og:title" content="${escapeHtml(title)} · Vindhu">
<meta property="og:description" content="${escapeHtml(description)}">
<meta property="og:image" content="${site}/img/share.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" type="image/png" href="${site}/img/favicon.png">
<link rel="apple-touch-icon" href="${site}/img/apple-touch-icon.png">
<style>
  /* Same look as the website (web/index.html): neutrals tinted toward plum, the brand purple as the one accent.
     web/child-safety/index.html carries a copy of these rules. */
  :root {
    --page: #F8F5F7; --text: #1F1724; --text-2: #5B5160; --muted: #74697A;
    --line: rgba(31, 23, 36, .08); --accent: #6E2FA6; --primary: #6E2FA6; --on-primary: #FFFFFF;
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --page: #141016; --text: #EFE9F1; --text-2: #AAA1AE; --muted: #8C8391;
      --line: rgba(239, 233, 241, .08); --accent: #CDA4F2; --primary: #EFE9F1; --on-primary: #1A141D;
    }
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--page); color: var(--text-2); font: 400 16px/1.6 system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", "Noto Sans Thaana", sans-serif; }
  .dv { font-family: "Noto Sans Thaana", "MV Boli", "Faruma", system-ui, sans-serif; font-weight: 400; }
  .wrap { max-width: 720px; margin: 0 auto; padding: 0 24px; }
  header { display: flex; align-items: center; height: 64px; margin-top: env(safe-area-inset-top); }
  .brand { display: inline-flex; align-items: center; gap: 8px; font-size: 17px; font-weight: 600; line-height: 1; color: var(--text); text-decoration: none; }
  .brand img { width: 28px; height: 28px; border-radius: 8px; }
  .brand .dv { color: var(--muted); font-size: 16px; margin-left: 4px; }
  main.wrap { padding-top: 40px; padding-bottom: 80px; }
  h1 { color: var(--text); font-size: 36px; line-height: 1.15; font-weight: 500; letter-spacing: -.02em; margin: 0 0 8px; }
  h2 { color: var(--text); font-size: 18px; line-height: 28px; font-weight: 500; margin: 40px 0 8px; }
  strong { color: var(--text); font-weight: 500; }
  p.meta { color: var(--muted); font-size: 14px; margin: 0 0 32px; }
  a { color: var(--accent); text-underline-offset: 3px; }
  ul, ol { padding-left: 20px; } li { margin: 4px 0; }
  table { border-collapse: collapse; width: 100%; margin: 16px 0; font-size: 15px; line-height: 1.5; }
  td, th { text-align: left; vertical-align: top; padding: 12px 16px 12px 0; border-bottom: 1px solid var(--line); }
  th { color: var(--muted); font-size: 13px; font-weight: 500; }
  td:first-child { color: var(--text); width: 40%; }
  /* On phones each row stacks: what it is, then why. */
  @media (max-width: 599px) {
    table, tbody, tr, td { display: block; }
    tr:has(th) { display: none; }
    tr { padding: 12px 0; border-bottom: 1px solid var(--line); }
    td, td:first-child { width: auto; padding: 0; border: 0; }
    td:first-child { margin-bottom: 4px; }
  }
  button.primary { height: 44px; margin-top: 8px; padding: 0 20px; border: 0; border-radius: 10px; cursor: pointer; font: 500 15px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: var(--on-primary); background: var(--primary); }
  button.primary:hover { opacity: .9; }
  button.primary:active { transform: scale(.98); }
  button.primary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  footer.wrap { border-top: 1px solid var(--line); padding-top: 32px; padding-bottom: calc(40px + env(safe-area-inset-bottom)); color: var(--muted); font-size: 14px; }
  @media (min-width: 880px) { main.wrap { padding-top: 64px; padding-bottom: 96px; } h1 { font-size: 44px; } }
</style>
</head>
<body>
<header class="wrap"><a class="brand" href="${site}/"><img src="${site}/img/favicon.png" alt="" width="28" height="28">Vindhu<span class="dv" lang="dv" dir="rtl">ވިންދު</span></a></header>
<main class="wrap">${body}</main>
<footer class="wrap">© Vindhu · <span class="dv" lang="dv" dir="rtl">ވިންދު</span> · Find a life partner, privately</footer>
</body>
</html>`;
}

/** `idChecksBy`: the company that checks IDs, on servers that offer the "Verified" badge. The same for the pages below. `idChecksNotice`: its own privacy notice. */
export function privacyPage(contactEmail: string, siteUrl?: string, idChecksBy?: string, idChecksNotice?: string): string {
  const email = escapeHtml(contactEmail);
  const by = idChecksBy && escapeHtml(idChecksBy);
  return page(
    "Privacy policy",
    "What Vindhu collects, why, and what we can't see. Your chats are end-to-end encrypted.",
    `<h1>Privacy policy</h1>
<p class="meta">Last updated 30 December 2026</p>

<p>Vindhu is an app for adults who are looking for a life partner, or for friends. This policy explains what we collect, why, and what we can't see. Vindhu is open source, so anyone can check that it does what this page says.</p>

<h2>Your chats are end-to-end encrypted</h2>
<p>Messages and photos are encrypted on your phone and can only be decrypted on your match's phone (using the Matrix protocol). Our servers store only encrypted data and <strong>cannot read your messages or see your photos</strong>. Before a photo is sent, the app makes a resized copy, which removes location, camera and other details stored in the photo. So a new phone can read your old chats, the app keeps an encrypted backup of your message keys on our server; only your recovery key can unlock it, and we never see that key.</p>

<h2>What we collect</h2>
<table>
<tr><th>Data</th><th>Why</th></tr>
<tr><td>Your email address</td><td>To sign you in with a one-time code. We also keep it in a simple form (without dots or +tags where the provider ignores them), so one inbox has one account. It is never shown to other users.</td></tr>
<tr><td>Which version of our <a href="/terms">terms of use</a> you agreed to, and when</td><td>To know that you agreed, and to ask again if they change.</td></tr>
<tr><td>Your profile: name, gender, date of birth (shown as age), marital status, what you are looking for, and, if you add them, atoll and island, job, education, height, the "about you" text, your short answers to profile questions, lifestyle answers (such as smoking or wanting children) and interests</td><td>To show your profile to possible matches and to filter who you see. Your exact birth date is never shown to others. You can hide your name: others then see "Anonymous" until you both choose to share names in a chat.</td></tr>
<tr><td>Whether you're taking a break</td><td>To leave you out of Discover, and of other people's favourites, until you come back. We don't tell anyone that you're on a break.</td></tr>
<tr><td>The day you last used the app</td><td>To leave you out of Discover, and of other people's favourites, if you haven't used Vindhu for 60 days, until you come back. Your matches and interests that are waiting stay. We keep only the date, not the time, and never show it to other people.</td></tr>
<tr><td>Interests and the question you choose to send with one, favourites, matches, blocks and people you chose not to see, with timestamps</td><td>To run matching, and so blocked people can't contact you.</td></tr>
<tr><td>Chat metadata: that a chat exists between two matches, when encrypted messages are sent, and the size of encrypted photo files</td><td>Needed to deliver messages and photos. We can't see what they say or show.</td></tr>
<tr><td>Reports you send, including any messages you choose to attach</td><td>To keep people safe. Messages are only included if you pick them. Photos are never attached: we only see that a photo was sent.</td></tr>
<tr><td>Only if you send feedback in the app: what you write, your email address if you'd like an answer, the version of the app, and your phone's model and system version</td><td>To read it, find out what went wrong and answer you. We can see which account it came from. We delete it with your account, or 90 days after we've dealt with it. If we answer you by email, those emails stay in our mailbox until you ask us to delete them.</td></tr>
<tr><td>Only if you turn on notifications: an address that lets Apple or Google reach the app on your phone</td><td>To tell you when there's a new interest, match or message. The notification only says there's something new, never who or what. Notifications are off until you turn them on, and we delete the address when you turn them off, sign out or delete your account. If your phone has no connection when you turn them off or sign out, we delete it the next time you open the app. In any case we delete it 30 days after you signed in.</td></tr>
${by ? `<tr><td>Only if you ask for the "Verified" badge: your full name as you type it for the check, that your ID was checked and when, and a scrambled code made from your ID number</td><td>To show the badge, to make sure the name others see is part of your full name, and so that one ID can't be used for several accounts. The app shows your full name only to you. If the check doesn't end with the badge, we delete it. We don't keep the ID number itself, or your ID or selfie. We also remember each try and how it ended for about 40 days, to limit how many checks one person can start. That includes a scrambled code made from your email address, so it still counts if you delete your account and sign up again.</td></tr>
` : ""}<tr><td>Technical data: your IP address and the requests your app makes (in server logs), and the IP address, device type and app version of each phone signed in to chat</td><td>To keep the service working and secure and to stop abuse such as spam and repeated sign-in attempts. Server logs are rotated automatically and are not used for anything else.</td></tr>
</table>

<h2>What we don't do</h2>
<ul>
<li>No ads and no ad tracking.</li>
<li>We don't sell or rent your data, and we don't share it with data brokers.</li>
<li>We don't access your contacts or location, or your photo library. The app only gets a photo you pick to send in a chat, using your phone's own photo picker.</li>
</ul>

<h2>Who processes data for us</h2>
<p>We run our own servers, so the data above is stored by us. Two providers help us deliver the service, and may use the data only for that:</p>
<ul>
<li><strong>Cloudflare</strong> carries all connections between the app and our servers and protects them from attacks. Your connection is encrypted up to Cloudflare, which passes it on to us; it sees the same data our servers receive, except your messages, which stay end-to-end encrypted. It also passes our notifications on to Apple and Google.</li>
<li><strong>Proton Mail</strong> sends our emails (such as sign-in codes), so it receives your email address and what the email says.</li>
</ul>
<p>Two more are involved only if you turn on notifications:</p>
<ul>
<li><strong>Apple</strong> (on iOS) or <strong>Google</strong> (on Android, through Firebase Cloud Messaging) brings the notification to your phone. They can see that Vindhu sent your phone a notification, and when. We don't tell them your name, your email address, who it's about, or whether it's an interest, a match or a message. On Android, Google also gives the app on your phone a number of its own and gets basic details such as the app version and phone model.</li>
</ul>
${by ? `<p>One more is involved only if you ask for the "Verified" badge:</p>
<ul>
<li><strong>${by}</strong> checks your ID and a selfie for us. You send them to ${by}, not to our servers. We don't tell ${by} your name, your email address or anything else from your profile. The result shows us what's on your card. We compare it with the full name you typed and with the birth date and sex on your profile, make the scrambled code from the ID number, and store nothing else from the card. As soon as we have the result, we ask ${by} to delete everything about your check. Our questions to ${by} go through Cloudflare.${idChecksNotice ? ` How ${by} handles your ID and selfie is explained in its <a href="${escapeHtml(idChecksNotice)}">privacy notice for people who verify</a>.` : ""}</li>
</ul>
<p>The badge is optional. It doesn't show that someone is single or honest.</p>
` : ""}
<p>If someone is in danger or the law requires it, we may give the police or other authorities the data we have. That can include messages attached to a report, but we can't read your other messages or your photos.</p>

<h2>Keeping and deleting your data</h2>
<p>Profiles are written in English letters: other letters are left out when you save. Offensive words in a profile are swapped for something harmless before anyone sees them. This check runs on our server and never touches your chats, which we cannot read.</p>
<p>We keep your data while your account exists. You can delete your account at any time in the app (<strong>Me → Delete account</strong>). That permanently deletes your profile, interests, favourites, matches, the blocks you made and feedback you sent in the app, your chats on our server, the encrypted photo files you sent, and erases your chat account. See <a href="/delete-account">how to delete your account</a>. Reports you sent about others may be kept to protect other users, without your name attached.</p>
<p>When a match ends, we remember for 7 days that the two of you were matched, and when it ended. This record doesn't say who ended it. We use it for one thing: messages attached to a report in those days are still kept, even if the other person ended the match first. When an interest is taken back before it was answered, we remember for 7 days who had sent it to whom, and when it was taken back, only for what the next paragraph says. If either of you deletes your account, both records are deleted sooner, apart from what the next paragraph says.</p>
<p>After you delete your account, we keep a short record for 7 days about each person you had matched with or sent an interest to (in the last 7 days, if the match had ended or the interest was taken back): a scrambled code made from your email address${by ? " (and the one made from your ID number, if your ID was checked)" : ""}, a random number that stood for your account, whether you were matched, and whether they said no to you. We use it for two things: those you had matched with or sent an interest to can still report or block you in those days, and a no still counts if you sign up again with the same address.${by ? " If you do, the code made from your ID number goes back to your new account." : ""} It's deleted after 7 days, or sooner if they delete their own account.</p>
<p>If you unsend a message or photo, it's removed from the chat for both of you, which shows "Message removed" in its place (older versions of the app just leave it out). The other person may have seen it already. The encrypted message is erased from our chat server about a week later. The encrypted file of a photo stays there until you delete your account, but the key that opens it is removed with the message.</p>
<p>If someone has blocked or reported you, that block or report stays, with a scrambled code made from your email address in place of your account. The code can't be turned back into your address, and we use it for one thing: if you sign up again with the same address, the block and the report still count.${by ? " If your ID was checked, the scrambled code made from your ID number stays with them too, and they also count again if you have the same ID checked on a new account." : ""} The block is deleted when the person who made it deletes their own account.</p>
<p>Copies in our server backups are overwritten within 30 days.</p>

<h2>Age</h2>
<p>Vindhu is only for adults aged 18 and over. We don't knowingly collect data from anyone younger, and accounts found to belong to minors are removed.${by ? " If an ID check shows that someone is under 18, their account is closed automatically and we keep a note of why. If that's wrong, email us and a person will look at it." : ""}</p>

<h2>Security</h2>
<p>Connections use HTTPS. Sign-in codes are stored hashed, expire after 5 minutes, are deleted soon after, and are limited to a few attempts. Chat encryption keys are kept in your phone's secure storage (Keychain on iOS, Keystore on Android).</p>

<h2>Changes</h2>
<p>If we change this policy, we'll update this page and the date above, and tell you in the app if the change is significant.</p>

<h2>Contact</h2>
<p>Questions or requests about your data: <a href="mailto:${email}">${email}</a></p>`,

    siteUrl,
  );
}

/**
 * The terms people agree to in the apps. Changing this asks everyone again, so change it only when
 * the terms change in a way that matters, together with the date on the page.
 */
export const TERMS_VERSION = "2026-12-22";

export function termsPage(contactEmail: string, siteUrl?: string, idChecksBy?: string): string {
  const email = escapeHtml(contactEmail);
  const site = escapeHtml((siteUrl ?? "https://vindhu.date").replace(/\/+$/, ""));
  return page(
    "Terms of use",
    "The rules for using Vindhu, a free, private marriage app for adults.",
    `<h1>Terms of use</h1>
<p class="meta">Last updated 29 December 2026</p>

<p>These are the rules for using Vindhu. You agree to them in the app before you make a profile. If you don't agree, please don't use Vindhu. How we handle your data is in our separate <a href="/privacy">privacy policy</a>.</p>

<h2>Who can use Vindhu</h2>
<ul>
<li>You must be 18 or older.</li>
<li>Vindhu is for finding a life partner or friends. Use it for yourself, with one account.</li>
<li>You can't come back with a new account after we've removed you.</li>
</ul>

<h2>Your profile</h2>
<ul>
<li>Be honest about who you are, your age and whether you're married. Don't pretend to be someone else.</li>
<li>Write in English letters. Other letters are left out when you save.</li>
<li>If your profile has offensive words, the app doesn't refuse it: our server swaps that part for something harmless and a bit silly before anyone sees it. Check your profile after saving, and edit it if something was swapped by mistake.</li>
<li>What you write stays yours. You let us store it and show it to other people on Vindhu so the app can work.</li>
</ul>

<h2>What isn't allowed</h2>
<p>These rules cover your profile, your chats, your photos and anything else you do on Vindhu:</p>
<ul>
<li>Insults, threats, bullying, harassment or stalking.</li>
<li>Hate against people for their race, nationality, religion, gender, disability or anything like that.</li>
<li>Sexual content, nudity, or asking for it, and sharing anyone's private photos or messages without their permission.</li>
<li>Anything that sexualises or harms children. See our <a href="${site}/child-safety/">child safety standards</a>.</li>
<li>Scams, asking matches for money, selling things, advertising, and offering or asking for paid sex.</li>
<li>Encouraging violence, self-harm or anything illegal.</li>
<li>Fake accounts, spam, bots, copying other people's profiles, and trying to break or get around the app's security.</li>
</ul>

<h2>Reporting and blocking</h2>
<p>You can report or block anyone from their profile or from a chat. Someone you've blocked can't contact you. Chats are end-to-end encrypted, so we can't read them: we only see the messages you choose to attach to a report.</p>

<h2>If someone breaks these rules</h2>
<p>We look at reports and can remove content or accounts, without warning if it's serious. We may tell the police or other authorities when someone is in danger or the law requires it. If you think we got it wrong, email us.</p>

<h2>Stay safe</h2>
<p>${idChecksBy
  ? `We don't check people's background or whether what they say is true. Some people have a "Verified" badge: ${escapeHtml(idChecksBy)}, a company that checks IDs, checked their ID card, and the name, birth date and sex on their profile match it. Nothing else on the profile is checked, and the badge doesn't show that someone is single or honest. Anyone without it hasn't been checked.`
  : "We don't check who people are, their background or whether what they say is true."} Take your time, compare the emoji in the chat to check nobody is listening in (this doesn't confirm who someone is), meet in a public place, tell someone you trust, and never send money to a match.</p>

<h2>The app</h2>
<p>Vindhu is free. We work to keep it running and safe, but we provide it as it is and can't promise that it will always work, that you'll find a match, or how other people behave. As far as the law allows, we aren't responsible for losses caused by other users or by the app being unavailable. Nothing here takes away rights the law gives you.</p>
<p>The app's source code is open, under its own licence (AGPL-3.0). These terms are about using our service.</p>

<h2>Leaving</h2>
<p>You can stop at any time. <a href="/delete-account">Deleting your account</a> removes your profile and matches.</p>

<h2>Changes</h2>
<p>If we change these terms in a way that matters, we'll update the date above and ask you to agree again in the app.</p>

<h2>Contact</h2>
<p>Questions about these terms: <a href="mailto:${email}">${email}</a></p>`,

    siteUrl,
  );
}

export function deleteAccountPage(contactEmail: string, siteUrl?: string, idChecksBy?: string): string {
  const email = escapeHtml(contactEmail);
  return page(
    "Delete your account",
    "How to delete your Vindhu account, and what gets deleted.",
    `<h1>Delete your Vindhu account</h1>

<h2>In the app</h2>
<ol>
<li>Open Vindhu and go to the <strong>Me</strong> tab.</li>
<li>Tap <strong>Delete account</strong> and confirm.</li>
</ol>

<h2>Without the app</h2>
<p>Email <a href="mailto:${email}?subject=Delete%20my%20Vindhu%20account">${email}</a> with the subject "Delete my Vindhu account" from the email address you signed up with. We'll confirm it's you with a one-time code, then delete the account within 7 days.</p>

<h2>What gets deleted</h2>
<ul>
<li>Your email address and your profile</li>
<li>Your interests, favourites and matches, and the blocks you made</li>
<li>Feedback you sent in the app</li>
<li>Your chat account and your chats, which are erased from the chat server, and the encrypted photo files you sent. Messages and photos were end-to-end encrypted and only ever readable on the phones in the chat.</li>
${idChecksBy ? `<li>If you have the "Verified" badge: your full name, that you were checked, and the scrambled code made from your ID number (except as below)</li>
` : ""}</ul>
<h2>What stays</h2>
<ul>
${idChecksBy ? `<li>If you had your ID checked: when, how it ended, and which of your name, birth date and sex didn't match your card, for about 40 days. It's kept with a scrambled code made from your email address, to limit how many checks one person can start.</li>
` : ""}<li>For 7 days, a short record about each person you had matched with or sent an interest to (in the last 7 days, if the match had ended or the interest was taken back): a scrambled code made from your email address${idChecksBy ? " (and the one made from your ID number, if your ID was checked)" : ""}, a random number that stood for your account, whether you were matched, and whether they said no to you. We use it so that they can still report or block you in those days, and so that their no still counts if you sign up again with the same address.</li>
<li>Reports you sent about others may be kept to protect other users, without your name attached.</li>
<li>If someone has blocked or reported you, that block or report stays, with a scrambled code made from your email address in place of your account. The code can't be turned back into your address, and we use it for one thing: if you sign up again with the same address, the block and the report still count.${idChecksBy ? " If your ID was checked, the scrambled code made from your ID number stays with them too, and they also count again if you have the same ID checked on a new account." : ""} The block is deleted when the person who made it deletes their own account.</li>
</ul>
<p>Server backups are overwritten within 30 days.</p>`,

    siteUrl,
  );
}

/** Where the ID check's page sends people afterwards. Says nothing about the result: the app does. */
export function idCheckDonePage(siteUrl?: string): string {
  return page(
    "Back to Vindhu",
    "You can go back to the app now.",
    `<h1>Go back to the app</h1>
<p>Close this page to go back to Vindhu. The app shows the result.</p>`,
    siteUrl,
  );
}
