import csv
import unittest

import diets


def food(code, name, cholesterol="0", fat="0"):
    return {"code": code, "name_de": name, "cholesterol": cholesterol, "fat": fat}


class Diets(unittest.TestCase):
    def test_foods_are_sorted_by_what_is_in_them(self):
        for expected, foods in {
            diets.VEGAN: [
                food("F110100", "Apfel roh"),
                food("G582182", "Zucchini gebraten ohne Fett (Pfanne)"),
                food("H130100", "Haselnuss"),
                food("Q180000", "Rapsöl/Rüböl", "2.055", "100"),
                food("H911000", "Erdnussbutter/Erdnusscreme"),
                food("X0A4030", "Müsli ungesüßt, mit Sojadrink und Fruchtmischung"),
                food("Y9A0000", "Tofu-Burger vegan"),
            ],
            diets.VEGETARIAN: [
                food("M111300", "Vollmilch frisch, 3,5 % Fett, pasteurisiert", "13", "3.5"),
                food("E112100", "Hühnerei Eiklar, roh"),
                food("S110000", "Honig"),
                food("D712000", "Kokosmakronen"),
                food("X953000", "Zwiebelkuchen ohne Speck", "60", "10"),
                food("Y9A0000", "Döner vegetarisch, Fladenbrot gefüllt mit Rohkost, Schafskäse und Sauce", "10", "8"),
                food("Q998000", "Salatcreme (Fertigprodukt)", "33", "30"),
                food("Q4C5000", "Mischfett mit überwiegend Pflanzenfett, ungesalzen, angereichert mit Vitaminen", "23.82", "75"),
                food("B000000", "Haferbrötchen", "1.6", "4"),
            ],
            diets.PESCETARIAN: [
                food("T410072", "Lachs gegrillt", "60", "14"),
                food("Y612413", "Hering gegart, mit Meerrettichsauce von heller/weißer Grundsauce", "47", "10"),
                food("X915113", "Pizza siciliana (mit Tomatensauce, Mozzarella, Anchovis, Oliven)", "24", "9"),
            ],
            diets.OMNIVORE: [
                food("U010182", "Rind Hackfleisch, gebraten ohne Fett (Pfanne)", "80", "14"),
                food("S510000", "Fruchtgummi (Gummibonbon)"),
                food("Y856000", "Ananasgelee"),
                food("R810000", "Bouillon/Brühe/Suppe (Brühwürfel, Pulver)"),
                food("X331463", "Teufelssauce von dunkler/brauner Grundsauce", "0.076", "3"),
                food("K310000", "Kartoffel-Speck-Rösti tiefgefroren", "11", "8"),
                food("Y690000", "Aal mit Speck gebacken", "90", "20"),
            ],
        }.items():
            for each in foods:
                self.assertEqual(diets.diet(each), expected, each["name_de"])

    def test_the_file_is_up_to_date(self):
        with open(diets.DATA / "foods.csv", encoding="utf-8", newline="") as source:
            foods = list(csv.DictReader(source, delimiter=";"))
        with open(diets.DATA / "diets.csv", encoding="utf-8", newline="") as source:
            stored = [(row["code"], row["diet"]) for row in csv.DictReader(source, delimiter=";")]
        self.assertEqual(stored, [(each["code"], diets.diet(each)) for each in foods])


if __name__ == "__main__":
    unittest.main()
