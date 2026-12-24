import csv
import re
from pathlib import Path

DATA = Path(__file__).resolve().parent.parent / "src-tauri" / "data"

VEGAN = "vegan"
VEGETARIAN = "vegetarian"
PESCETARIAN = "pescetarian"
OMNIVORE = "omnivore"

PLANT_STEROLS = 0.03
TRACE = 0.5

HAM = r"[Ss]chinken|[Ss]peck|[Ss]alami|[Ff]leischfüllung"
MEAT = (
    r"[Ff]leisch(?!tomate)|[Hh]ack(?!fr)|[Ss]chinken|[Ss]peck|[Ww]urst|[Ww]ürst|[Ss]alami|[Hh]ähnchen|[Hh]uhn|[Hh]ühner(?!ei)|[Cc]hicken|[Pp]ute|[Tt]ruthahn|\bEnten?|\bGans\b|\bGänse(?!ei)"
    r"|\bRind|\bKalb|[Ss]chwein|\bLamm|[Hh]ammel|\bHirsch|\bReh|\bHasen?\b|\bHasen(?!elnu)|[Kk]aninchen|\bWild(?!pilz|reis|kräuter|lachs)|[Oo]chsen|[Ll]eber|\bNieren?|\bHerz(?!og)|\bBries|[Kk]utteln|\bHirn"
    r"|[Gg]ulasch|[Gg]ulyas|[Ff]rikadelle|[Bb]ulette|[Kk]asseler|[Ee]isbein|[Gg]eflügel|[Mm]arkklö|[Bb]olognese|[Ss]chaschlik|[Dd]öner|[Gg]yros|(?<!Salz)[Bb]urger|Hot Dog|[Cc]evapcici|(?<!ge)[Bb]raten\b|[Ss]teak"
    r"|[Ss]chnitzel|[Kk]otelett|[Rr]oulade|[Kk]nacker|[Kk]nochen|[Gg]elatine|[Aa]spik|[Ss]ülze|[Ss]chmalz(?!geb|kr)|[Kk]raftbrühe|[Kk]önigsberger|[Ss]chnecken (?:im|geb)"
    r"|[Cc]arbonara|[Cc]on [Cc]arne|[Mm]oussaka|[Pp]ichelsteiner|[Ll]abskaus|Cordon|[Ss]aumagen|\b[Mm]aultaschen(?! mit Spinat)|[Rr]agout fin|Lahmacun"
    r"|[Gg]elee|[Ss]ulze|[Ww]ackelpudding|[Gg]ötterspeise|Bayerischer? Creme|[Pp]annacotta|[Bb]acon|[Bb]eef|[Pp]oularde|[Bb]rät|[Pp]ökel|Budapester|[Kk]önigin|[Hh]aschee|Elsässer|Borscht|Terlaner"
)
FISH = (
    r"[Ff]isch|[Ll]achs|[Hh]ering|[Mm]atjes|[Mm]akrele|[Ss]ardelle|[Ss]ardine|[Aa]nchovis|[Kk]rabbe|[Gg]arnele|[Ss]hrimp|[Ss]campi|\bHummer|[Mm]uschel|\bAuster(?!n?pilz|n?seitl)|[Kk]rebs|[Kk]aviar"
    r"|[Ff]orelle|[Kk]abeljau|[Dd]orsch|\bAal\b|[Kk]arpfen|[Ss]cholle|[Ss]eezunge|[Hh]echt|\bZander|[Bb]arsch|[Hh]eilbutt|[Ss]teinbutt|\bRenke|[Ff]elchen|\bSchleie|[Mm]eeresfr|[Ss]urimi|[Pp]aella|[Bb]ouillabaisse|[Rr]ollmops|Caesar"
)
PLANT = (
    r"[Vv]egan|pflanzlich\b|Pflanzliches Streichfett|[Pp]flanzencreme|Käsealternative|Kokosmilch|Erdnussbutter|Sheabutter|Kakaobutter|Butterpilz|Butterbohne|Butternu|milchsauer|Milchsäure|Sahnestandmittel"
    r"|^Soja-Joghurt|^Honigmelone|^Leinöl|^Champignon gegrillt|^(Soja|Hafer|Reis|Mandel)drink"
)
ANIMAL = (
    r"[Mm]ilch|[Bb]utter|[Ss]ahne|[Rr]ahm|[Kk]äse|[Qq]uark|[Jj]oghurt|\bEi(er)?\b|\bEier|[Hh]ühnerei|[Ee]igelb|[Ee]iklar|[Hh]onig|[Ss]pätzle|[Bb]aiser|[Mm]akrone|(?<!Kartoffel)[Ss]chnee|[Rr]umkugel|[Cc]appuccino"
    r"|[Mm]ozzarella|[Pp]armesan|\bFeta|[Gg]ouda|[Mm]ayonnaise|[Rr]emoulade|[Mm]olke|[Rr]oquefort|[Gg]orgonzola|[Rr]icotta|[Mm]ascarpone|[Bb]iskuit|[Ss]chmand|[Kk]efir|[Ff]raîche|[Oo]melett|[Pp]esto|Hollandaise|Salatcreme|Mischfett|^Gemüsecremesuppe Instant"
)
PLANT_DRINKS = r"mit (Soja|Hafer|Mandel|Reis)drink|Pulver und Sojadrink|Kokosmilch"
PLANT_PASTRY = r"eifrei|^Pizzateig|[Zz]wieback|^Erdnussflips|^Salzbrezeln|^Backoblaten|\(Blätterteig\)|^Feines Früchtebrot"
GUMMY = r"[Ff]ruchtgummi|[Mm]arshmallow"
STOCK_SAUCE = r"Grundsauce|Grundsuppe"
ANIMAL_FAT = r"^(Enten|Gänse|Hühner|Schweine|Hammel|Rinder)fett"
MEAT_STOCK = r"^((Fleisch|Hühner) )?Bouillon|^Bratensoße|[Gg]elatine"

GROUPS = {
    "B": HAM,
    "D": HAM,
    "E": HAM,
    "K": HAM,
    "M": HAM,
    "Q": ANIMAL_FAT,
    "R": MEAT_STOCK,
    "S": GUMMY,
    "X": MEAT,
    "Y": MEAT,
}


def number(text):
    return float(text) if text else 0.0


def diet(food):
    code, name = food["code"], food["name_de"].replace("ohne Speck", "")
    group = code[0]

    def has(rule):
        return re.search(rule, name)

    if name.startswith("Sauce Hollandaise"):
        return VEGETARIAN
    if group in "UVW":
        return OMNIVORE
    if group == "T" or name.startswith("Fischleberöl"):
        return PESCETARIAN
    if has(PLANT):
        return VEGAN
    if has(r"[Vv]egetarisch"):
        return VEGETARIAN
    if group in "XY" and name.startswith("Fisch"):
        return PESCETARIAN
    if code.startswith("Y6"):
        return OMNIVORE if has(HAM) else PESCETARIAN
    if group in GROUPS and has(GROUPS[group]):
        return OMNIVORE
    if group in "XY" and has(FISH):
        return PESCETARIAN
    if group in "XY" and has(STOCK_SAUCE):
        return OMNIVORE
    if group == "M" or (group == "D" and not has(PLANT_PASTRY)):
        return VEGETARIAN
    if has(ANIMAL) and not has(PLANT_DRINKS):
        return VEGETARIAN
    if group in "FGHQ":
        return VEGAN
    if number(food["cholesterol"]) > TRACE + PLANT_STEROLS * number(food["fat"]):
        return VEGETARIAN
    return VEGAN


def main():
    with open(DATA / "foods.csv", encoding="utf-8", newline="") as source:
        foods = list(csv.DictReader(source, delimiter=";"))
    with open(DATA / "diets.csv", "w", encoding="utf-8", newline="") as target:
        target.write("code;diet\n")
        for food in foods:
            target.write(f"{food['code']};{diet(food)}\n")
    print(f"{len(foods)} foods")


if __name__ == "__main__":
    main()
