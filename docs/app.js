"use strict";

// ---------------------------------------------------------------------------
// État de la partie
// ---------------------------------------------------------------------------
const etat = {
    catalogue: null,     // contenu de catalogue.json
    nombre: 10,          // nombre de morceaux par partie
    partie: [],          // morceaux tirés pour cette partie
    index: 0,            // morceau en cours
    resultats: [],       // { morceau, okArtiste, okTitre }
    etape: "artiste",    // "artiste" puis, si trouvé, "titre" (bonus)
    repArtiste: "",      // réponse donnée pour l'artiste
    jeton: 0,            // évite qu'une réponse Deezer en retard arrive sur le mauvais morceau
};

const $ = (id) => document.getElementById(id);
const lecteur = $("lecteur");

function afficherEcran(id) {
    document.querySelectorAll(".ecran").forEach((ecran) => {
        ecran.classList.toggle("cache", ecran.id !== id);
    });
    window.scrollTo(0, 0);
}

// ---------------------------------------------------------------------------
// Écran d'accueil : chargement du catalogue et choix des thèmes
// ---------------------------------------------------------------------------
async function chargerCatalogue() {
    try {
        const reponse = await fetch("catalogue.json", { cache: "no-cache" });
        etat.catalogue = await reponse.json();
    } catch (erreur) {
        $("resume-catalogue").textContent = "Impossible de charger le catalogue.";
        return;
    }

    const { morceaux, themes } = etat.catalogue;
    $("resume-catalogue").textContent = `${morceaux.length} morceaux dans ta discothèque`;

    const liste = $("liste-themes");
    for (const theme of themes) {
        const nombre = morceaux.filter((m) => m.themes.includes(theme)).length;

        const etiquette = document.createElement("label");
        etiquette.className = "theme";

        const caseACocher = document.createElement("input");
        caseACocher.type = "checkbox";
        caseACocher.value = theme;

        const texte = document.createElement("span");
        texte.textContent = `${theme} · ${nombre}`;

        etiquette.append(caseACocher, texte);
        liste.append(etiquette);
    }

    $("btn-commencer").disabled = false;
}

$("choix-nombre").addEventListener("click", (evenement) => {
    const bouton = evenement.target.closest("button");
    if (!bouton) return;
    etat.nombre = Number(bouton.dataset.nombre);
    document.querySelectorAll("#choix-nombre button").forEach((b) => {
        b.classList.toggle("actif", b === bouton);
    });
});

function melanger(tableau) {
    // Mélange de Fisher-Yates : chaque ordre a la même probabilité
    const copie = [...tableau];
    for (let i = copie.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copie[i], copie[j]] = [copie[j], copie[i]];
    }
    return copie;
}

$("btn-commencer").addEventListener("click", () => {
    const themesChoisis = [...document.querySelectorAll("#liste-themes input:checked")].map((c) => c.value);
    const morceaux = etat.catalogue.morceaux;
    const candidats = themesChoisis.length
        ? morceaux.filter((m) => m.themes.some((t) => themesChoisis.includes(t)))
        : morceaux;

    etat.partie = melanger(candidats).slice(0, etat.nombre);
    etat.index = 0;
    etat.resultats = [];
    poserQuestion();
});

// ---------------------------------------------------------------------------
// Récupération de l'extrait chez Deezer (JSONP, comme dans le test)
// Chaque demande a son propre nom de fonction, pour ne jamais les mélanger.
// ---------------------------------------------------------------------------
let compteurDemandes = 0;

function demanderExtrait(idMorceau) {
    return new Promise((resoudre, rejeter) => {
        const nomFonction = "reponseDeezer" + ++compteurDemandes;
        const script = document.createElement("script");

        const nettoyer = () => {
            clearTimeout(minuteur);
            window[nomFonction] = () => {}; // si Deezer répond trop tard, on ignore
            script.remove();
        };

        const minuteur = setTimeout(() => {
            nettoyer();
            rejeter(new Error("Deezer ne répond pas"));
        }, 10000);

        window[nomFonction] = (morceau) => {
            nettoyer();
            if (morceau && morceau.preview) {
                resoudre(morceau.preview);
            } else {
                rejeter(new Error("Pas d'extrait pour ce morceau"));
            }
        };

        script.onerror = () => {
            nettoyer();
            rejeter(new Error("Erreur réseau"));
        };

        script.src = `https://api.deezer.com/track/${idMorceau}?output=jsonp&callback=${nomFonction}`;
        document.body.appendChild(script);
    });
}

// ---------------------------------------------------------------------------
// Écran question
// ---------------------------------------------------------------------------
function poserQuestion() {
    const morceau = etat.partie[etat.index];
    const jeton = ++etat.jeton;

    afficherNumero($("progression"));
    const trouves = etat.resultats.filter((r) => r.okArtiste).length;
    $("compteur-artistes").textContent = `${trouves} artiste${trouves > 1 ? "s" : ""} trouvé${trouves > 1 ? "s" : ""}`;
    $("barre-remplie").style.width = `${(etat.index / etat.partie.length) * 100}%`;
    // On repart de l'étape 1 : l'artiste
    etat.etape = "artiste";
    etat.repArtiste = "";
    $("saisie-artiste").value = "";
    $("saisie-titre").value = "";
    $("bloc-artiste").classList.remove("cache");
    $("artiste-trouve").classList.add("cache");
    $("bloc-titre").classList.add("cache");
    $("btn-passer").textContent = "Je ne sais pas";

    lecteur.pause();
    lecteur.removeAttribute("src");
    const boutonEcouter = $("btn-ecouter");
    boutonEcouter.disabled = true;
    mettreAJourBoutonEcouter();
    $("etat-ecoute").textContent = "Chargement de l'extrait…";

    afficherEcran("ecran-question");

    demanderExtrait(morceau.id)
        .then((adresse) => {
            if (jeton !== etat.jeton) return; // l'utilisateur est déjà passé à autre chose
            lecteur.src = adresse;
            lecteur.load();
            boutonEcouter.disabled = false;
            $("etat-ecoute").textContent = "Pose le diamant · 30 s d'extrait";
        })
        .catch(() => {
            if (jeton !== etat.jeton) return;
            // Extrait indisponible : on retire ce morceau de la partie et on passe au suivant
            etat.partie.splice(etat.index, 1);
            if (etat.index < etat.partie.length) {
                poserQuestion();
            } else {
                afficherFin();
            }
        });
}

// Le son démarre directement dans le clic : c'est ce que Safari exige sur iPhone
$("btn-ecouter").addEventListener("click", () => {
    if (lecteur.paused) {
        lecteur.play().catch(() => {});
    } else {
        lecteur.pause();
    }
});

function mettreAJourBoutonEcouter() {
    const enLecture = !lecteur.paused && !lecteur.ended;
    $("btn-ecouter").classList.toggle("tourne", enLecture);
    $("icone-lecture").classList.toggle("cache", enLecture);
    $("icone-pause").classList.toggle("cache", !enLecture);
    $("btn-ecouter").setAttribute("aria-label", enLecture ? "Mettre en pause" : "Écouter l'extrait");
    if (!lecteur.getAttribute("src")) return;
    if (enLecture) $("etat-ecoute").textContent = "Écoute en cours…";
    else if (lecteur.ended) $("etat-ecoute").textContent = "Extrait terminé · touche pour réécouter";
    else if (lecteur.currentTime > 0) $("etat-ecoute").textContent = "En pause";
}
lecteur.addEventListener("play", mettreAJourBoutonEcouter);
lecteur.addEventListener("pause", mettreAJourBoutonEcouter);
lecteur.addEventListener("ended", mettreAJourBoutonEcouter);

// La touche Entrée valide l'étape en cours
$("saisie-artiste").addEventListener("keydown", (e) => {
    if (e.key === "Enter") valider();
});
$("saisie-titre").addEventListener("keydown", (e) => {
    if (e.key === "Enter") valider();
});

$("btn-valider").addEventListener("click", valider);
$("btn-passer").addEventListener("click", passer);

function valider() {
    const morceau = etat.partie[etat.index];

    if (etat.etape === "artiste") {
        etat.repArtiste = $("saisie-artiste").value;
        if (estCorrect(etat.repArtiste, morceau.artiste)) {
            // Artiste trouvé : on propose le titre en bonus
            etat.etape = "titre";
            $("bloc-artiste").classList.add("cache");
            afficherResultat($("artiste-trouve"), "Artiste trouvé", morceau.artiste, "", true, true);
            $("artiste-trouve").classList.remove("cache");
            $("bloc-titre").classList.remove("cache");
            $("btn-passer").textContent = "Passer le bonus";
            $("saisie-titre").focus();
        } else {
            // Artiste raté : correction directe, sans étape titre
            terminerMorceau(etat.repArtiste, false, "", null);
        }
        return;
    }

    // Étape bonus : le titre
    const repTitre = $("saisie-titre").value;
    terminerMorceau(etat.repArtiste, true, repTitre, estCorrect(repTitre, morceau.titre));
}

function passer() {
    if (etat.etape === "artiste") {
        terminerMorceau("", false, "", null);
    } else {
        terminerMorceau(etat.repArtiste, true, "", false);
    }
}

// ---------------------------------------------------------------------------
// Correction tolérante
// ---------------------------------------------------------------------------
function normaliserSimple(texte) {
    return texte
        .toLowerCase()
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")   // enlève les accents : é -> e
        .replace(/&/g, " ")
        .replace(/[^a-z0-9]+/g, " ")        // ponctuation et apostrophes -> espaces
        .replace(/\b(and|et)\b/g, " ")      // "Simon & Garfunkel" = "Simon and Garfunkel"
        .replace(/^(the|le|la|les|l) /, "") // article au début
        .replace(/\s+/g, " ")
        .trim();
}

function normaliser(texte) {
    // Enlève en plus ce qui suit souvent le vrai titre :
    // "(Remastered 2011)", "[Live]", "- Radio Edit", "feat. X"
    const sansAjouts = texte
        .replace(/\(.*?\)|\[.*?\]/g, " ")
        .replace(/\s-\s.*$/, " ")
        .replace(/\b(feat|ft)\b.*$/i, " ");
    return normaliserSimple(sansAjouts) || normaliserSimple(texte);
}

function distance(a, b) {
    // Distance de Levenshtein : nombre minimal de lettres à ajouter, enlever ou changer
    let precedente = Array.from({ length: b.length + 1 }, (_, j) => j);
    for (let i = 1; i <= a.length; i++) {
        const courante = [i];
        for (let j = 1; j <= b.length; j++) {
            const cout = a[i - 1] === b[j - 1] ? 0 : 1;
            courante[j] = Math.min(precedente[j] + 1, courante[j - 1] + 1, precedente[j - 1] + cout);
        }
        precedente = courante;
    }
    return precedente[b.length];
}

function estCorrect(reponse, attendu) {
    const r = normaliser(reponse);
    if (!r) return false;
    // On accepte le titre "court" ou le titre complet
    const versions = new Set([normaliser(attendu), normaliserSimple(attendu)]);
    for (const v of versions) {
        const ressemblance = 1 - distance(r, v) / Math.max(r.length, v.length);
        if (ressemblance >= 0.8) return true;
    }
    return false;
}

// ---------------------------------------------------------------------------
// Écran réponse
// ---------------------------------------------------------------------------
// Numéro du morceau : "Morceau 3" en gras, " / 10" plus pâle
function afficherNumero(element) {
    element.textContent = `Morceau ${etat.index + 1} `;
    const total = document.createElement("span");
    total.textContent = `/ ${etat.partie.length}`;
    element.append(total);
}

// ok : true = trouvé, false = raté, null = pas tenté (simple information)
function afficherResultat(element, libelle, valeur, reponse, ok, grande) {
    element.className = "resultat" + (ok === true ? " ok" : ok === false ? " ko" : "");
    const ligneLibelle = document.createElement("p");
    ligneLibelle.className = "libelle";
    ligneLibelle.textContent = libelle;
    const ligneValeur = document.createElement("p");
    ligneValeur.className = "valeur" + (grande ? " grande" : "");
    ligneValeur.textContent = valeur;
    element.replaceChildren(ligneLibelle, ligneValeur);
    if (ok === false && reponse.trim()) {
        const detail = document.createElement("small");
        detail.textContent = `Ta réponse : ${reponse}`;
        element.append(detail);
    }
}

// okTitre : true / false si le bonus a été tenté, null si l'artiste n'a pas été trouvé
function terminerMorceau(repArtiste, okArtiste, repTitre, okTitre) {
    const morceau = etat.partie[etat.index];

    etat.resultats.push({ morceau, okArtiste, okTitre: okTitre === true });
    enregistrerHistorique(morceau.id, okArtiste, okTitre === true);

    document.activeElement.blur(); // range le clavier du téléphone

    afficherNumero($("progression-reponse"));
    afficherResultat($("resultat-artiste"), okArtiste ? "Artiste trouvé" : "Artiste", morceau.artiste, repArtiste, okArtiste, true);
    afficherResultat($("resultat-titre"), okTitre === null ? "Titre" : "Bonus titre", morceau.titre, repTitre, okTitre, false);

    const pochette = $("pochette");
    pochette.classList.toggle("cache", !morceau.pochette);
    if (morceau.pochette) pochette.src = morceau.pochette;

    $("details").textContent = [morceau.album, morceau.annee, morceau.genre].filter(Boolean).join(" · ");

    // Le morceau continue de jouer pendant la fiche : bon moment pour le mémoriser
    afficherEcran("ecran-reponse");
}

$("btn-suivant").addEventListener("click", () => {
    lecteur.pause();
    etat.index++;
    if (etat.index < etat.partie.length) {
        poserQuestion();
    } else {
        afficherFin();
    }
});

// ---------------------------------------------------------------------------
// Bilan
// ---------------------------------------------------------------------------
function afficherFin() {
    lecteur.pause();
    const total = etat.resultats.length;
    const artistes = etat.resultats.filter((r) => r.okArtiste).length;
    const titres = etat.resultats.filter((r) => r.okTitre).length;

    const score = $("score-final");
    if (total) {
        score.textContent = `${artistes} / ${total} artistes`;
        const bonus = document.createElement("small");
        bonus.textContent = `et ${titres} titre${titres > 1 ? "s" : ""} en bonus`;
        score.append(bonus);
    } else {
        score.textContent = "Aucun morceau n'a pu être joué.";
    }

    const recap = $("recap");
    recap.replaceChildren();
    for (const { morceau, okArtiste, okTitre } of etat.resultats) {
        const ligne = document.createElement("li");
        ligne.textContent = `${morceau.artiste} – ${morceau.titre}`;
        const detail = document.createElement("small");
        detail.textContent = okArtiste
            ? `Artiste ✓${okTitre ? " · Bonus titre ✓" : ""}`
            : "Artiste ✗";
        ligne.append(detail);
        recap.append(ligne);
    }

    afficherEcran("ecran-fin");
}

$("btn-rejouer").addEventListener("click", () => afficherEcran("ecran-accueil"));

// ---------------------------------------------------------------------------
// Historique des réponses, gardé sur le téléphone.
// Il servira à la répétition espacée et aux statistiques (prochaine étape).
// ---------------------------------------------------------------------------
function enregistrerHistorique(id, okArtiste, okTitre) {
    try {
        const historique = JSON.parse(localStorage.getItem("blindtest-historique") || "[]");
        historique.push({ id, date: new Date().toISOString(), artiste: okArtiste, titre: okTitre });
        localStorage.setItem("blindtest-historique", JSON.stringify(historique));
    } catch (erreur) {
        // Stockage indisponible (navigation privée…) : la partie continue sans historique
    }
}

chargerCatalogue();