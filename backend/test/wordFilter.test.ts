import { describe, expect, it } from "vitest";
import { createWordFilter } from "../src/wordFilter.js";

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

  it("stays quick on the longest text a profile can hold", () => {
    const start = performance.now();
    for (const t of ["a".repeat(500), "a ".repeat(250), "!1$".repeat(166), "ވި".repeat(250)]) expect(blocked(t)).toBe(false);
    expect(performance.now() - start).toBeLessThan(200);
  });
});
