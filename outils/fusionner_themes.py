"""
Fusionne un thème dans un autre, directement dans la base du catalogue.

Utilisation (depuis le dossier du projet) :
    python outils/fusionner_themes.py "Ancien thème" "Thème cible"

Tous les morceaux de "Ancien thème" passent dans "Thème cible"
(créé s'il n'existe pas encore), puis "Ancien thème" est supprimé.
Pense ensuite à renommer le thème dans SOURCES, sinon le prochain
import le recréera.
"""

import sqlite3
import sys
from pathlib import Path

CHEMIN_BASE = Path(__file__).resolve().parent / "catalogue.db"


def fusionner(base, ancien, cible):
    ligne = base.execute("SELECT id FROM themes WHERE nom = ?", (ancien,)).fetchone()
    if not ligne:
        print(f"Thème introuvable : « {ancien} ». Vérifie l'orthographe avec la commande stats.")
        return
    id_ancien = ligne[0]

    # Le thème cible est créé s'il n'existe pas
    base.execute("INSERT OR IGNORE INTO themes (nom) VALUES (?)", (cible,))
    id_cible = base.execute("SELECT id FROM themes WHERE nom = ?", (cible,)).fetchone()[0]

    # 1. Les morceaux de l'ancien thème rejoignent la cible
    #    (OR IGNORE : un morceau déjà dans les deux thèmes n'est pas compté deux fois)
    deplaces = base.execute(
        """
        INSERT OR IGNORE INTO morceaux_themes (morceau_id, theme_id)
        SELECT morceau_id, ? FROM morceaux_themes WHERE theme_id = ?
        """,
        (id_cible, id_ancien),
    ).rowcount

    # 2. On supprime les anciens liens, puis l'ancien thème
    base.execute("DELETE FROM morceaux_themes WHERE theme_id = ?", (id_ancien,))
    base.execute("DELETE FROM themes WHERE id = ?", (id_ancien,))

    total = base.execute(
        "SELECT COUNT(*) FROM morceaux_themes WHERE theme_id = ?", (id_cible,)
    ).fetchone()[0]
    print(f"« {ancien} » fusionné dans « {cible} » : {deplaces} morceaux ajoutés, {total} au total.")


def main():
    if len(sys.argv) != 3:
        print(__doc__)
        return
    base = sqlite3.connect(CHEMIN_BASE)
    with base:  # tout est enregistré d'un coup, ou rien en cas d'erreur
        fusionner(base, sys.argv[1], sys.argv[2])
    base.close()


if __name__ == "__main__":
    main()