import { expect, it } from "vitest";
import { proseOf } from "./prose";

const GERMAN = "Die Bohnen kommen erst nach den letzten kalten Nächten in die Erde und werden danach nicht mehr umgesetzt. ";
const ENGLISH = "The beans go into the ground after the last cold nights and should not be moved to another bed after that. ";

it("finds long paragraphs and their language", () => {
  expect(proseOf(GERMAN.repeat(3))).toEqual({ lang: "de" });
  expect(proseOf(`**Note:** ${ENGLISH.repeat(3)}`)).toEqual({ lang: "en" });
  expect(proseOf(GERMAN)).toBeNull();
  expect(proseOf(`a ${"$x + y$ ".repeat(60)}`)).toBeNull();
  expect(proseOf(`${GERMAN.repeat(3)}$$a + b$$`)).toBeNull();
  expect(proseOf("12 | 34 | 56 | ".repeat(30))).toBeNull();
});
