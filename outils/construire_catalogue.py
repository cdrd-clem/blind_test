"""
Construit le catalogue de morceaux pour l'appli de blind test.

Commandes (à lancer depuis le dossier du projet) :
    python outils/construire_catalogue.py chercher "années 80"   -> trouve des playlists créées par Deezer et leur numéro
    python outils/construire_catalogue.py chercher "années 80" --tous  -> idem, avec aussi les playlists des utilisateurs
    python outils/construire_catalogue.py importer               -> importe toutes les SOURCES dans la base
    python outils/construire_catalogue.py stats                  -> nombre de morceaux par thème
    python outils/construire_catalogue.py exporter               -> écrit docs/catalogue.json pour le téléphone

La base SQLite (outils/catalogue.db) reste sur ton ordinateur (ignorée par Git).
Seul docs/catalogue.json est publié : il ne contient que des informations,
jamais de fichier audio. Les extraits sont demandés à Deezer au moment de jouer.
"""

import json
import sqlite3
import sys
import time
import urllib.parse
import urllib.request
from datetime import date
from pathlib import Path

# ---------------------------------------------------------------------------
# Les sources du catalogue : c'est ici que tu ajoutes tes thèmes.
#
# Trois types possibles :
#   - "playlist"   : une playlist Deezer, par son numéro
#                    (le nombre à la fin de l'adresse deezer.com/fr/playlist/1234567,
#                    ou trouvé avec la commande "chercher")
#   - "artiste"    : les titres les plus écoutés d'un artiste
#   - "classement" : les tubes du moment sur Deezer
#
# "themes" : les étiquettes attachées aux morceaux de cette source.
# Un morceau peut avoir plusieurs thèmes, et venir de plusieurs sources.
# ---------------------------------------------------------------------------
SOURCES = [
    {"type": "classement", "limite": 50, "themes": ["Tubes du moment"]},
    {"type": "playlist", "id": 1306931615, "themes": ["Rock"]},
    {"type": "playlist", "id": 752286631, "themes": ["Rock"]},
    {"type": "playlist", "id": 788022051, "themes": ["Rock"]},
    {"type": "playlist", "id": 878989033, "themes": ["Années 90"]},
    {"type": "playlist", "id": 4135981802, "themes": ["Années 90"]},
    {"type": "playlist", "id": 1560256341, "themes": ["Années 2000"]},
    {"type": "playlist", "id": 1977689462, "themes": ["Années 2000"]},
    {"type": "playlist", "id": 867825522, "themes": ["Années 80"]},
    {"type": "playlist", "id": 8877326262, "themes": ["Années 70"]},
    {"type": "playlist", "id": 1470022445, "themes": ["Années 70"]},
    {"type": "playlist", "id": 908622995, "themes": ["Années 60"]},
    {"type": "playlist", "id": 1743878062, "themes": ["Années 80"]},
    {"type": "playlist", "id": 788022051, "themes": ["Variété française"]},
    {"type": "playlist", "id": 15812400521, "themes": ["Variété française"]},
    {"type": "playlist", "id": 14531569663, "themes": ["Variété française"]},
    {"type": "playlist", "id": 1996494362, "themes": ["Rap"]},
    {"type": "playlist", "id": 1724212365, "themes": ["Rap"]},
    {"type": "playlist", "id": 2228601362, "themes": ["Pop"]},
    {"type": "playlist", "id": 8326097522, "themes": ["Pop"]},
    {"type": "playlist", "id": 1282483245, "themes": ["Pop"]},
    {"type": "playlist", "id": 1479458365, "themes": ["Pop"]},
    {"type": "playlist", "id": 8512471762 , "themes": ["Pop"]},
    {"type": "playlist", "id": 2015058202, "themes": ["Disco"]},
    {"type": "playlist", "id": 12566903723, "themes": ["Disco"]},
    {"type": "playlist", "id": 10153594502, "themes": ["Electro"]},
    {"type": "playlist", "id": 1902101402, "themes": ["Electro"]},
        # Variété française
    {"type": "artiste", "nom": "Johnny Hallyday", "limite": 10, "themes": ["Variété française"]},
    {"type": "artiste", "nom": "Jean-Jacques Goldman", "limite": 10, "themes": ["Variété française"]},
    {"type": "artiste", "nom": "France Gall", "limite": 10, "themes": ["Variété française"]},
    {"type": "artiste", "nom": "Claude François", "limite": 10, "themes": ["Variété française"]},
    {"type": "artiste", "nom": "Joe Dassin", "limite": 10, "themes": ["Variété française"]},
    {"type": "artiste", "nom": "Mylène Farmer", "limite": 10, "themes": ["Variété française"]},
    {"type": "artiste", "nom": "Indochine", "limite": 10, "themes": ["Rock français"]},
    {"type": "artiste", "nom": "Téléphone", "limite": 10, "themes": ["Rock français"]},
    # Rap français
    {"type": "artiste", "nom": "IAM", "limite": 10, "themes": ["Rap français"]},
    {"type": "artiste", "nom": "MC Solaar", "limite": 10, "themes": ["Rap français"]},
    {"type": "artiste", "nom": "Suprême NTM", "limite": 10, "themes": ["Rap français"]},
    {"type": "artiste", "nom": "Orelsan", "limite": 10, "themes": ["Rap français"]},
    {"type": "artiste", "nom": "Booba", "limite": 10, "themes": ["Rap français"]},
    # Pop internationale
    {"type": "artiste", "nom": "Michael Jackson", "limite": 10, "themes": ["Pop internationale"]},
    {"type": "artiste", "nom": "Madonna", "limite": 10, "themes": ["Pop internationale"]},
    {"type": "artiste", "nom": "ABBA", "limite": 10, "themes": ["Pop internationale"]},
    {"type": "artiste", "nom": "Britney Spears", "limite": 10, "themes": ["Pop internationale"]},
    {"type": "artiste", "nom": "Rihanna", "limite": 10, "themes": ["Pop internationale"]},
    # Rock
    {"type": "artiste", "nom": "AC/DC", "limite": 10, "themes": ["Rock"]},
    {"type": "artiste", "nom": "The Beatles", "limite": 10, "themes": ["Rock"]},
    {"type": "artiste", "nom": "Nirvana", "limite": 10, "themes": ["Rock"]},
    {"type": "artiste", "nom": "The Rolling Stones", "limite": 10, "themes": ["Rock"]},
    {"type": "artiste", "nom": "Oasis", "limite": 10, "themes": ["Rock"]},
    # Disco / funk
    {"type": "artiste", "nom": "Bee Gees", "limite": 10, "themes": ["Disco et funk"]},
    {"type": "artiste", "nom": "Earth, Wind & Fire", "limite": 10, "themes": ["Disco et funk"]},
    {"type": "artiste", "nom": "Kool & The Gang", "limite": 10, "themes": ["Disco et funk"]},
    {"type": "artiste", "nom": "Boney M.", "limite": 10, "themes": ["Disco et funk"]},
    # Électro
    {"type": "artiste", "nom": "David Guetta", "limite": 10, "themes": ["Électro"]},
    {"type": "artiste", "nom": "Bob Sinclar", "limite": 10, "themes": ["Électro"]},
    {"type": "artiste", "nom": "Avicii", "limite": 10, "themes": ["Électro"]},

]

DOSSIER_OUTILS = Path(__file__).resolve().parent
CHEMIN_BASE = DOSSIER_OUTILS / "catalogue.db"
CHEMIN_EXPORT = DOSSIER_OUTILS.parent / "docs" / "catalogue.json"

API = "https://api.deezer.com"
PAUSE = 0.12  # Deezer accepte environ 50 requêtes par 5 secondes : on reste en dessous


# ---------------------------------------------------------------------------
# Appels à l'API Deezer
# ---------------------------------------------------------------------------
def appeler_api(chemin, parametres=None):
    """Appelle l'API Deezer et renvoie la réponse JSON (un dictionnaire)."""
    if chemin.startswith("http"):
        url = chemin  # adresse complète, par exemple le lien "next" d'une page
    else:
        url = API + chemin
        if parametres:
            url += "?" + urllib.parse.urlencode(parametres)

    for tentative in range(3):
        time.sleep(PAUSE)
        with urllib.request.urlopen(url, timeout=15) as reponse:
            donnees = json.loads(reponse.read().decode("utf-8"))

        erreur = donnees.get("error") if isinstance(donnees, dict) else None
        if not erreur:
            return donnees
        if erreur.get("code") == 4:  # trop de requêtes : on attend et on réessaie
            print("  Deezer demande de ralentir, pause de 5 secondes...")
            time.sleep(5)
            continue
        raise RuntimeError(f"Erreur Deezer sur {url} : {erreur}")

    raise RuntimeError(f"Deezer refuse toujours après plusieurs essais : {url}")


def lire_toutes_les_pages(chemin, parametres=None, limite=None):
    """Lit une liste Deezer page par page (les playlists sont découpées en pages)."""
    resultats = []
    reponse = appeler_api(chemin, parametres)
    while True:
        resultats.extend(reponse.get("data", []))
        if limite and len(resultats) >= limite:
            return resultats[:limite]
        suivant = reponse.get("next")
        if not suivant:
            return resultats
        reponse = appeler_api(suivant)


def morceaux_de_la_source(source):
    """Renvoie la liste des identifiants Deezer des morceaux d'une source."""
    type_source = source["type"]
    limite = source.get("limite")

    if type_source == "playlist":
        morceaux = lire_toutes_les_pages(f"/playlist/{source['id']}/tracks", limite=limite)
    elif type_source == "classement":
        morceaux = appeler_api("/chart/0/tracks", {"limit": limite or 50}).get("data", [])
    elif type_source == "artiste":
        trouves = appeler_api("/search/artist", {"q": source["nom"]}).get("data", [])
        if not trouves:
            print(f"  Artiste introuvable : {source['nom']}")
            return []
        artiste = trouves[0]
        print(f"  Artiste trouvé : {artiste['name']}")
        morceaux = appeler_api(f"/artist/{artiste['id']}/top", {"limit": limite or 15}).get("data", [])
    else:
        raise ValueError(f"Type de source inconnu : {type_source}")

    return [m["id"] for m in morceaux if m.get("id")]


# ---------------------------------------------------------------------------
# Base de données
# ---------------------------------------------------------------------------
def ouvrir_base():
    base = sqlite3.connect(CHEMIN_BASE)
    base.execute("PRAGMA foreign_keys = ON")
    base.executescript(
        """
        CREATE TABLE IF NOT EXISTS morceaux (
            id       INTEGER PRIMARY KEY,   -- identifiant Deezer
            titre    TEXT NOT NULL,
            artiste  TEXT NOT NULL,
            album    TEXT,
            annee    INTEGER,
            genre    TEXT,
            rang     INTEGER,               -- popularité Deezer (plus c'est haut, plus c'est connu)
            pochette TEXT
        );

        CREATE TABLE IF NOT EXISTS themes (
            id  INTEGER PRIMARY KEY AUTOINCREMENT,
            nom TEXT NOT NULL UNIQUE
        );

        CREATE TABLE IF NOT EXISTS morceaux_themes (
            morceau_id INTEGER NOT NULL REFERENCES morceaux(id),
            theme_id   INTEGER NOT NULL REFERENCES themes(id),
            PRIMARY KEY (morceau_id, theme_id)
        );

        CREATE TABLE IF NOT EXISTS genres_albums (   -- cache pour ne pas redemander un album
            album_id INTEGER PRIMARY KEY,
            genre    TEXT
        );
        """
    )
    return base


def genre_de_l_album(base, album_id):
    ligne = base.execute("SELECT genre FROM genres_albums WHERE album_id = ?", (album_id,)).fetchone()
    if ligne:
        return ligne[0]
    album = appeler_api(f"/album/{album_id}")
    genres = album.get("genres", {}).get("data", [])
    genre = genres[0]["name"] if genres else None
    base.execute("INSERT OR REPLACE INTO genres_albums VALUES (?, ?)", (album_id, genre))
    return genre


def ajouter_morceau(base, morceau_id):
    """Ajoute un morceau s'il n'est pas déjà dans la base. Renvoie False s'il n'est pas jouable."""
    if base.execute("SELECT 1 FROM morceaux WHERE id = ?", (morceau_id,)).fetchone():
        return True  # déjà connu : pas besoin de redemander à Deezer

    m = appeler_api(f"/track/{morceau_id}")
    if not m.get("readable", True) or not m.get("preview"):
        return False  # pas d'extrait disponible : inutile pour un blind test

    album = m.get("album", {})
    date_sortie = m.get("release_date") or album.get("release_date") or ""
    annee = int(date_sortie[:4]) if date_sortie[:4].isdigit() and date_sortie[:4] != "0000" else None
    genre = genre_de_l_album(base, album["id"]) if album.get("id") else None

    base.execute(
        "INSERT INTO morceaux (id, titre, artiste, album, annee, genre, rang, pochette) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (
            m["id"],
            m["title"],
            m["artist"]["name"],
            album.get("title"),
            annee,
            genre,
            m.get("rank"),
            album.get("cover_medium"),
        ),
    )
    return True


def lier_au_theme(base, morceau_id, nom_theme):
    base.execute("INSERT OR IGNORE INTO themes (nom) VALUES (?)", (nom_theme,))
    theme_id = base.execute("SELECT id FROM themes WHERE nom = ?", (nom_theme,)).fetchone()[0]
    base.execute("INSERT OR IGNORE INTO morceaux_themes VALUES (?, ?)", (morceau_id, theme_id))


# ---------------------------------------------------------------------------
# Commandes
# ---------------------------------------------------------------------------
def est_playlist_deezer(playlist):
    """Les playlists éditoriales sont créées par des comptes Deezer (ex. "Deezer Pop Editor")."""
    createur = playlist.get("user", {}).get("name", "").lower()
    return "deezer" in createur or "editor" in createur


def commande_chercher(texte, tous=False):
    # On lit plusieurs pages de résultats, pour en garder assez après le filtre
    resultats = lire_toutes_les_pages("/search/playlist", {"q": texte}, limite=150)
    if not tous:
        resultats = [p for p in resultats if est_playlist_deezer(p)]
    if not resultats:
        print("Aucune playlist Deezer trouvée. Essaie un autre mot-clé, ou ajoute --tous à la fin.")
        return
    print(f"{'Numéro':>12}  {'Titres':>6}  Playlist (créateur)")
    for p in resultats[:25]:
        createur = p.get("user", {}).get("name", "?")
        print(f"{p['id']:>12}  {p.get('nb_tracks', '?'):>6}  {p['title']} ({createur})")
    print("\nCopie le numéro qui t'intéresse dans SOURCES, avec le type \"playlist\".")


def commande_importer():
    base = ouvrir_base()
    for source in SOURCES:
        nom = source.get("nom") or source.get("id") or source["type"]
        print(f"\nSource : {source['type']} {nom} -> thèmes {source['themes']}")
        ids = morceaux_de_la_source(source)
        ajoutes, ignores = 0, 0
        for i, morceau_id in enumerate(ids, start=1):
            if ajouter_morceau(base, morceau_id):
                for theme in source["themes"]:
                    lier_au_theme(base, morceau_id, theme)
                ajoutes += 1
            else:
                ignores += 1
            print(f"  {i}/{len(ids)}", end="\r")
        base.commit()  # on enregistre après chaque source : rien n'est perdu en cas de coupure
        print(f"  {ajoutes} morceaux, {ignores} ignorés (sans extrait)")
    total = base.execute("SELECT COUNT(*) FROM morceaux").fetchone()[0]
    print(f"\nTerminé : {total} morceaux dans le catalogue.")
    base.close()


def commande_stats():
    base = ouvrir_base()
    print(f"{'Morceaux':>8}  Thème")
    for nom, nombre in base.execute(
        """
        SELECT t.nom, COUNT(mt.morceau_id)
        FROM themes t
        LEFT JOIN morceaux_themes mt ON mt.theme_id = t.id
        GROUP BY t.id
        ORDER BY t.nom
        """
    ):
        print(f"{nombre:>8}  {nom}")
    total = base.execute("SELECT COUNT(*) FROM morceaux").fetchone()[0]
    print(f"\nTotal : {total} morceaux différents")
    base.close()


def commande_exporter():
    base = ouvrir_base()
    base.row_factory = sqlite3.Row

    themes_par_morceau = {}
    for ligne in base.execute(
        "SELECT mt.morceau_id, t.nom FROM morceaux_themes mt JOIN themes t ON t.id = mt.theme_id"
    ):
        themes_par_morceau.setdefault(ligne["morceau_id"], []).append(ligne["nom"])

    morceaux = []
    for ligne in base.execute("SELECT * FROM morceaux ORDER BY artiste, titre"):
        morceau = dict(ligne)
        morceau["themes"] = sorted(themes_par_morceau.get(morceau["id"], []))
        morceaux.append(morceau)

    themes = [ligne["nom"] for ligne in base.execute("SELECT nom FROM themes ORDER BY nom")]
    base.close()

    catalogue = {"genere_le": date.today().isoformat(), "themes": themes, "morceaux": morceaux}
    CHEMIN_EXPORT.parent.mkdir(exist_ok=True)
    CHEMIN_EXPORT.write_text(json.dumps(catalogue, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"{len(morceaux)} morceaux et {len(themes)} thèmes exportés dans {CHEMIN_EXPORT}")


def main():
    if len(sys.argv) < 2:
        print(__doc__)
        return
    commande = sys.argv[1]
    if commande == "chercher" and len(sys.argv) >= 3:
        mots = [m for m in sys.argv[2:] if m != "--tous"]
        commande_chercher(" ".join(mots), tous="--tous" in sys.argv)
    elif commande == "importer":
        commande_importer()
    elif commande == "stats":
        commande_stats()
    elif commande == "exporter":
        commande_exporter()
    else:
        print(__doc__)


if __name__ == "__main__":
    main()