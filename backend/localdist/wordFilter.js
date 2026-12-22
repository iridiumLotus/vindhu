/**
 * Swaps offensive or sexual text on a profile for something silly before it is saved, so nobody else
 * ever sees it. Chats are end-to-end encrypted, so there blocking and reporting do this job.
 *
 * Whole words only, never parts of words: "Hassan", "class" and "Scunthorpe" must pass. Words with
 * an ordinary meaning in a profile are left out on purpose ("cum laude", "sex education", the name
 * Dick). It won't catch everything; reports are for the rest.
 */
const WORDS = `
  fuck fucks fucked fucker fuckers fuckin fucking fck fcking fuking phuck motherfucker motherfuckers motherfucking
  shit shits shitty bullshit bitch bitches bastard bastards asshole assholes arsehole arseholes dickhead dickheads
  cunt cunts twat twats wank wanker wankers whore whores slut sluts slutty prick pricks
  pussy pussies penis vagina tits titties boobs blowjob blowjobs handjob handjobs cumshot cumshots dildo dildos
  porn porno pornhub pornography onlyfans nudes sexting horny milf gangbang threesome prostitute prostitutes
  nigger niggers nigga niggas faggot faggots fag fags kike kikes chink chinks spic spics paki pakis raghead ragheads
  towelhead towelheads tranny trannies retard retards retarded kys
  chutiya chutiye bhenchod behenchod madarchod bhosdike bhosdi gandu sharmuta sharmouta
`;
const PHRASES = [
    "blow job", "hand job", "my dick", "your dick", "big dick", "dick pic", "dick pics", "my cock", "your cock", "big cock",
    "anal sex", "oral sex", "sex chat", "sex for money", "paid sex", "escort service", "escort services", "sugar daddy", "sugar baby",
    "fuk you", "fuk off", "kill yourself", "rape you", "heil hitler", "white power", "child porn",
];
/** Digits and signs people swap in for letters. */
const LOOKALIKES = { "0": "o", "1": "i", "3": "e", "4": "a", "5": "s", "7": "t", "@": "a", $: "s", "!": "i" };
/** Lower case, full-width and accented Latin letters made plain, invisible characters gone. */
function plain(text) {
    return text
        .normalize("NFKD")
        .replace(/\p{Cf}/gu, "")
        .replace(/(\p{Script=Latin})\p{Script=Inherited}+/gu, "$1")
        .toLowerCase();
}
// \p{M} keeps the vowel signs of scripts such as Thaana with their letters (\w and \b know only ASCII).
const tokens = (text) => text.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
/** "fuuuuck" as "fuck" and "fuuck". Doubles stay: Niger isn't a stretched word. */
const unstretch = (word) => [word, word.replace(/(.)\1{2,}/gu, "$1"), word.replace(/(.)\1{2,}/gu, "$1$1")];
/** Joins letters written apart ("f u c k", "f.u.c.k") into one word. */
function spelledOut(words) {
    const found = [];
    let run = "";
    for (const w of [...words, ""]) {
        if ([...w].length === 1)
            run += w;
        else {
            if ([...run].length >= 3)
                found.push(run);
            run = "";
        }
    }
    return found;
}
/**
 * Builds the check. `extra` adds the operator's own words or phrases (BLOCKED_WORDS), for example
 * in the local language.
 */
export function createWordFilter(extra = []) {
    const words = new Set(WORDS.trim().split(/\s+/));
    const phrases = new Set(PHRASES);
    for (const entry of extra) {
        const parts = tokens(plain(entry));
        if (parts.length === 1)
            words.add(parts[0]);
        else if (parts.length > 1)
            phrases.add(parts.join(" "));
    }
    const blockedWords = (list) => list.some((w) => unstretch(w).some((v) => words.has(v))) || [...phrases].some((p) => ` ${list.join(" ")} `.includes(` ${p} `));
    /** True when the text may not be shown. */
    return (text) => {
        const clean = plain(text);
        const list = tokens(clean);
        if (blockedWords(list) || blockedWords(spelledOut(list)))
            return true;
        // Again with look-alikes read as letters, in words that have a letter ("sh1t", "a$$hole"; not "2015").
        const swapped = clean
            .split(/\s+/)
            .map((w) => w.replace(/^[!]+|[!]+$/g, ""))
            .filter((w) => /\p{L}/u.test(w))
            .map((w) => w.replace(/[013457@$!]/g, (c) => LOOKALIKES[c]));
        return blockedWords(tokens(swapped.join(" ")));
    };
}
/**
 * Profiles are written in English letters: the word list can't cover every script. Drops letters of
 * other scripts and keeps digits, punctuation and emoji. The apps do the same while you type.
 */
export function englishLetters(text) {
    const kept = text.replace(/(?![\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}])[\p{L}\p{M}]/gu, "");
    if (kept === text)
        return text;
    // Only stray spaces and punctuation left: nothing was written in English letters.
    return /\p{L}/u.test(kept) ? kept.replace(/[ \t]{2,}/g, " ").trim() : "";
}
/** What stands in for rude text. Silly, never insulting: an innocent word can be caught too. */
export const STAND_INS = {
    name: ["World's Politest Person", "Captain Good Manners", "Certified Teddy Bear Hugger", "Professional Cartoon Crier"],
    job: "Professional kitten cuddler",
    education: "School of Good Manners",
    about: ["I really love kittens.", "I cry at cartoons.", "Ask me about my sticker collection.", "I still sleep with a teddy bear."],
};
const MAX_ABOUT = 500;
/** Swaps only the sentences with rude words, so one word doesn't cost someone their whole text. */
export function cleanAbout(text, isRude) {
    if (!isRude(text))
        return text;
    let n = 0;
    const cleaned = text
        .split(/((?<=[.!?\u2026\u061F])\s+|\n+)/u)
        .map((part) => (isRude(part) ? (STAND_INS.about[n++] ?? "") : part))
        .join("")
        .trim();
    // Rude only across sentences ("f. u. c. k."), or now too long to save again: swap all of it.
    return isRude(cleaned) || cleaned.length > MAX_ABOUT ? STAND_INS.about[0] : cleaned;
}
//# sourceMappingURL=wordFilter.js.map