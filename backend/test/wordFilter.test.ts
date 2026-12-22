import { describe, expect, it } from "vitest";
import { cleanAbout, createWordFilter, englishLetters, STAND_INS } from "../src/wordFilter.js";

const blocked = createWordFilter();

describe("word filter", () => {
  it.each([
    "fuck", "What the FUCK", "fuck!", "fuuuuck", "f u c k", "f.u.c.k you", "sh1t", "sh!t", "a$$hole", "ｆｕｃｋ", "fück", "fu\u200bck",
    "looking for nudes", "Send me a dick pic", "sugar daddy wanted", "kill   yourself", "you\nbitch", "(whore)", "madarchod",
  ])("refuses %j", (text) => expect(blocked(text)).toBe(true));

  it.each([
    "", "Hassan", "Assad", "Fathimath Shithma", "Shitha", "Dikshit", "Dick", "Fuk", "Semen", "Niger", "Scunthorpe", "Phuket",
    "Class teacher", "Senior analyst", "Assistant manager", "Cockpit crew", "Bachelor's, magna cum laude", "Sex education teacher",
    "Therapist", "Essex University", "Social worker, rape crisis centre", "Bass player", "Grade 10, 2015", "B.A. (Hons) 1st class",
    "5 kids, 100% honest!!!", "I a m s h y", "Shuttlecock maker", "Mishit a few shots", "Dog lover", "I don't smoke or drink",
    "އަހަރެންނަކީ މަޑުމައިތިރި މީހެއް", "ވިންދު", "محمد حسن", "😀🌸",
  ])("lets %j through", (text) => expect(blocked(text)).toBe(false));

  it("takes the operator's own words, in any script, as whole words", () => {
    const f = createWordFilter(["Zorble", "two words", "ވިންދު", "  ", "..."]);
    expect(f("you ZORBLE")).toBe(true);
    expect(f("some two, words here")).toBe(true);
    expect(f("މި ވިންދު އެއީ")).toBe(true);
    expect(f("zorbles")).toBe(false);
    // Same letters, another vowel sign: another word.
    expect(f("ވިންދަ")).toBe(false);
    expect(f("two other words")).toBe(false);
  });

  it("swaps only the rude sentences of a longer text", () => {
    const clean = (text: string) => cleanAbout(text, blocked);
    expect(clean("I pray, I read.\nQuiet person.")).toBe("I pray, I read.\nQuiet person.");
    expect(clean("Hi there.\nfuck off\nI like tea")).toBe("Hi there.\nI really love kittens.\nI like tea");
    expect(clean("Shit! Bitch! Cunt! Whore! Slut! Bye.")).toBe("I really love kittens. I cry at cartoons. Ask me about my sticker collection. I still sleep with a teddy bear.  Bye.");
    expect(clean("f. u. c. k. you")).toBe("I really love kittens.");
    expect(clean("kill\nyourself")).toBe("I really love kittens.");
    // Still short enough to be saved again.
    expect(clean(`${"a ".repeat(240)}. Shit! Shit! Shit!`).length).toBeLessThanOrEqual(500);
  });

  it.each([
    ["I like tea, 100%! 😀🌸👨‍👩‍👧 José Malé ½", "I like tea, 100%! 😀🌸👨‍👩‍👧 José Malé ½"],
    ["Hi  there\n\nyou", "Hi  there\n\nyou"],
    ["ވިންދު", ""], ["ވިންދު، 25.", ""], ["I like ވިންދު tea", "I like tea"], ["محمد", ""], ["fuсk", "fuk"], ["", ""],
  ])("keeps only English letters of %j", (text, kept) => expect(englishLetters(text)).toBe(kept));

  it("never writes a stand-in that it would swap itself", () => {
    const { name, job, education, about } = STAND_INS;
    for (const text of [...name, job, education, ...about]) expect(blocked(text)).toBe(false);
  });

  it("stays quick on the longest text a profile can hold", () => {
    const start = performance.now();
    for (const t of ["a".repeat(500), "a ".repeat(250), "!1$".repeat(166), "ވި".repeat(250)]) expect(blocked(t)).toBe(false);
    expect(performance.now() - start).toBeLessThan(200);
  });
});
