"use strict";

// ===========================================================================
// Réglages
// ===========================================================================
const PALIERS = [2, 5, 10, null];          // durées d'écoute en secondes (null = tout l'extrait)
const POINTS_PAR_PALIER = [4, 3, 2, 1];    // points si l'artiste est trouvé à ce palier
const POINTS_BONUS_TITRE = 1;
const DEPART_MAX = 12;                     // l'écoute démarre au hasard entre 0 et 12 s
const INTERVALLES_JOURS = [0, 1, 3, 7, 14, 30, 60, 120]; // répétition espacée, par « boîte »
const BOITE_MAITRISE = 4;                  // à partir de 14 jours d'intervalle : morceau maîtrisé
const PART_REVISIONS = 0.6;                // au plus 60 % de révisions par partie
const JOUR = 24 * 60 * 60 * 1000;

const CLE_HISTORIQUE = "blindtest-historique";
const CLE_PROGRESSION = "blindtest-progression";

// ===========================================================================
// État de la partie
// ===========================================================================
const etat = {
    catalogue: null,     // contenu de catalogue.json
    parId: new Map(),    // id -> morceau, pour les statistiques
    nombre: 10,
    partie: [],          // morceaux tirés : { morceau, type: "nouveau" | "revision" | "avance" }
    index: 0,
    resultats: [],       // { morceau, okArtiste, okTitre, points }
    points: 0,
    etape: "artiste",    // "artiste" puis, si trouvé, "titre" (bonus)
    repArtiste: "",
    jeton: 0,            // évite qu'une réponse Deezer en retard arrive sur le mauvais morceau
    // écoute progressive
    palier: 0,           // palier actuel (index dans PALIERS)
    depart: 0,           // seconde de départ dans l'extrait
    finEcoute: null,     // seconde où couper la lecture (null = jusqu'au bout)
    departDemande: null, // position à rejoindre dès que la lecture démarre
    aEcoute: false,      // l'extrait a-t-il été lancé au moins une fois ?
};

const $ = (id) => document.getElementById(id);
const lecteur = $("lecteur");

function afficherEcran(id) {
    document.querySelectorAll(".ecran").forEach((ecran) => {
        ecran.classList.toggle("cache", ecran.id !== id);
    });
    window.scrollTo(0, 0);
}

function melanger(tableau) {
    // Mélange de Fisher-Yates : chaque ordre a la même probabilité
    const copie = [...tableau];
    for (let i = copie.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copie[i], copie[j]] = [copie[j], copie[i]];
    }
    return copie;
}

function pluriel(nombre, mot, motPluriel = mot + "s") {
    return `${nombre} ${nombre > 1 ? motPluriel : mot}`;
}

// ===========================================================================
// Stockage sur le téléphone (localStorage)
// ===========================================================================
function lireStockage(cle, defaut) {
    try {
        const texte = localStorage.getItem(cle);
        return texte ? JSON.parse(texte) : defaut;
    } catch (erreur) {
        return defaut;
    }
}

function ecrireStockage(cle, valeur) {
    try {
        localStorage.setItem(cle, JSON.stringify(valeur));
    } catch (erreur) {
        // Stockage indisponible (navigation privée…) : l'appli continue sans mémoriser
    }
}

let historique = lireStockage(CLE_HISTORIQUE, []);
let progression = lireStockage(CLE_PROGRESSION, null);

// ===========================================================================
// Répétition espacée
// Chaque morceau est dans une « boîte » : plus elle est haute, plus il revient tard.
// Artiste trouvé : boîte suivante. Artiste raté : retour en boîte 0 (dès la prochaine partie).
// ===========================================================================
function appliquerReponse(id, okArtiste, quand) {
    const fiche = progression[id] || { boite: 0, prochaine: 0, vu: 0, trouves: 0 };
    fiche.vu++;
    if (okArtiste) {
        fiche.trouves++;
        // Trouvé dès la première écoute : on le connaît déjà, il peut attendre un peu plus
        fiche.boite = fiche.vu === 1 ? 2 : Math.min(fiche.boite + 1, INTERVALLES_JOURS.length - 1);
        // On retire 2 heures : « dans 1 jour » veut dire « demain », même un peu plus tôt
        fiche.prochaine = quand + INTERVALLES_JOURS[fiche.boite] * JOUR - 2 * 60 * 60 * 1000;
    } else {
        fiche.boite = 0;
        fiche.prochaine = quand;
    }
    progression[id] = fiche;
    return fiche;
}

// Première ouverture de cette version : on reconstruit la progression à partir
// de l'historique déjà enregistré, pour que les parties passées comptent.
if (!progression) {
    progression = {};
    for (const reponse of historique) {
        appliquerReponse(reponse.id, reponse.artiste, Date.parse(reponse.date) || Date.now());
    }
    ecrireStockage(CLE_PROGRESSION, progression);
}

function classerMorceaux(morceaux) {
    const maintenant = Date.now();
    const dus = [], nouveaux = [], plusTard = [];
    for (const m of morceaux) {
        const fiche = progression[m.id];
        if (!fiche) nouveaux.push(m);
        else if (fiche.prochaine <= maintenant) dus.push(m);
        else plusTard.push(m);
    }
    // Les plus en retard d'abord
    dus.sort((a, b) => progression[a.id].prochaine - progression[b.id].prochaine);
    plusTard.sort((a, b) => progression[a.id].prochaine - progression[b.id].prochaine);
    return { dus, nouveaux: melanger(nouveaux), plusTard };
}

function preparerPartie(candidats, nombre) {
    const { dus, nouveaux, plusTard } = classerMorceaux(candidats);
    const tirage = [];
    const prendre = (liste, type, combien) => {
        while (combien > 0 && liste.length) {
            tirage.push({ morceau: liste.shift(), type });
            combien--;
        }
    };
    // 1. Des révisions, sans qu'elles prennent toute la place
    prendre(dus, "revision", Math.min(dus.length, Math.ceil(nombre * PART_REVISIONS)));
    // 2. Des nouveaux morceaux pour compléter
    prendre(nouveaux, "nouveau", nombre - tirage.length);
    // 3. S'il n'y a plus de nouveaux : le reste des révisions, puis de l'avance
    prendre(dus, "revision", nombre - tirage.length);
    prendre(plusTard, "avance", nombre - tirage.length);
    return melanger(tirage);
}

function texteProchaineRevision(fiche) {
    const jours = INTERVALLES_JOURS[fiche.boite];
    if (jours === 0) return "Ce morceau reviendra dès ta prochaine partie.";
    if (jours === 1) return "Prochaine révision : demain.";
    return `Prochaine révision dans ${jours} jours.`;
}

// ===========================================================================
// Écran d'accueil : catalogue, thèmes, résumé des révisions
// ===========================================================================
async function chargerCatalogue() {
    try {
        const reponse = await fetch("catalogue.json", { cache: "no-cache" });
        etat.catalogue = await reponse.json();
    } catch (erreur) {
        $("resume-catalogue").textContent = "Impossible de charger le catalogue.";
        return;
    }

    const { morceaux, themes } = etat.catalogue;
    for (const m of morceaux) etat.parId.set(m.id, m);
    $("resume-catalogue").textContent = `${morceaux.length} morceaux dans ta discothèque`;

    const liste = $("liste-themes");
    for (const theme of themes) {
        const nombre = morceaux.filter((m) => m.themes.includes(theme)).length;

        const etiquette = document.createElement("label");
        etiquette.className = "theme";

        const caseACocher = document.createElement("input");
        caseACocher.type = "checkbox";
        caseACocher.value = theme;
        caseACocher.addEventListener("change", mettreAJourResumeSelection);

        const texte = document.createElement("span");
        texte.textContent = `${theme} · ${nombre}`;

        etiquette.append(caseACocher, texte);
        liste.append(etiquette);
    }

    mettreAJourResumeSelection();
    $("btn-commencer").disabled = false;
}

function morceauxSelectionnes() {
    const themesChoisis = [...document.querySelectorAll("#liste-themes input:checked")].map((c) => c.value);
    const morceaux = etat.catalogue.morceaux;
    return themesChoisis.length
        ? morceaux.filter((m) => m.themes.some((t) => themesChoisis.includes(t)))
        : morceaux;
}

function mettreAJourResumeSelection() {
    if (!etat.catalogue) return;
    const { dus, nouveaux } = classerMorceaux(morceauxSelectionnes());
    $("resume-selection").textContent =
        `${pluriel(dus.length, "morceau", "morceaux")} à réviser · ${nouveaux.length} jamais ${nouveaux.length > 1 ? "entendus" : "entendu"}`;
}

$("choix-nombre").addEventListener("click", (evenement) => {
    const bouton = evenement.target.closest("button");
    if (!bouton) return;
    etat.nombre = Number(bouton.dataset.nombre);
    document.querySelectorAll("#choix-nombre button").forEach((b) => {
        b.classList.toggle("actif", b === bouton);
    });
});

$("btn-commencer").addEventListener("click", () => {
    etat.partie = preparerPartie(morceauxSelectionnes(), etat.nombre);
    etat.index = 0;
    etat.resultats = [];
    etat.points = 0;
    poserQuestion();
});

// ===========================================================================
// Récupération de l'extrait chez Deezer (JSONP)
// Chaque demande a son propre nom de fonction, pour ne jamais les mélanger.
// ===========================================================================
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
            if (morceau && morceau.preview) resoudre(morceau.preview);
            else rejeter(new Error("Pas d'extrait pour ce morceau"));
        };

        script.onerror = () => {
            nettoyer();
            rejeter(new Error("Erreur réseau"));
        };

        script.src = `https://api.deezer.com/track/${idMorceau}?output=jsonp&callback=${nomFonction}`;
        document.body.appendChild(script);
    });
}

// ===========================================================================
// Écran question
// ===========================================================================
function afficherNumero(element) {
    element.textContent = `Morceau ${etat.index + 1} `;
    const total = document.createElement("span");
    total.textContent = `/ ${etat.partie.length}`;
    element.append(total);
}

const LIBELLES_TYPE = { nouveau: "Nouveau", revision: "Révision", avance: "Révision en avance" };

function poserQuestion() {
    const { morceau, type } = etat.partie[etat.index];
    const jeton = ++etat.jeton;

    afficherNumero($("progression"));
    $("compteur-points").textContent = pluriel(etat.points, "point");
    $("barre-remplie").style.width = `${(etat.index / etat.partie.length) * 100}%`;
    const pastille = $("type-morceau");
    pastille.textContent = LIBELLES_TYPE[type];
    pastille.dataset.type = type;

    // On repart de l'étape 1 : l'artiste
    etat.etape = "artiste";
    etat.repArtiste = "";
    $("saisie-artiste").value = "";
    $("saisie-titre").value = "";
    $("bloc-artiste").classList.remove("cache");
    $("artiste-trouve").classList.add("cache");
    $("bloc-titre").classList.add("cache");
    $("btn-passer").textContent = "Je ne sais pas";

    // Écoute progressive : premier palier, départ au hasard
    etat.palier = 0;
    etat.depart = Math.round(Math.random() * DEPART_MAX * 10) / 10;
    etat.finEcoute = null;
    etat.aEcoute = false;
    lecteur.pause();
    lecteur.removeAttribute("src");
    $("btn-ecouter").disabled = true;
    $("btn-plus").classList.add("cache");
    mettreAJourEcoute();
    $("etat-ecoute").textContent = "Chargement de l'extrait…";

    afficherEcran("ecran-question");

    demanderExtrait(morceau.id)
        .then((adresse) => {
            if (jeton !== etat.jeton) return; // l'utilisateur est déjà passé à autre chose
            lecteur.src = adresse;
            lecteur.load();
            $("btn-ecouter").disabled = false;
            mettreAJourEcoute();
        })
        .catch(() => {
            if (jeton !== etat.jeton) return;
            // Extrait indisponible : on retire ce morceau de la partie et on passe au suivant
            etat.partie.splice(etat.index, 1);
            if (etat.index < etat.partie.length) poserQuestion();
            else afficherFin();
        });
}

// ===========================================================================
// Écoute progressive
// ===========================================================================
function texteDuree(palier) {
    return PALIERS[palier] === null ? "tout l'extrait" : `${PALIERS[palier]} s`;
}

// Le son doit démarrer directement dans un clic : c'est ce que Safari exige sur iPhone
function demarrerLecture(position) {
    etat.departDemande = position;
    if (lecteur.readyState >= 1) lecteur.currentTime = position;
    lecteur.play().catch(() => {});
}

function jouerPalier() {
    const duree = PALIERS[etat.palier];
    etat.finEcoute = duree === null ? null : etat.depart + duree;
    etat.aEcoute = true;
    demarrerLecture(etat.depart);
}

$("btn-ecouter").addEventListener("click", () => {
    if (!lecteur.paused) lecteur.pause();
    else jouerPalier();
});

$("btn-plus").addEventListener("click", () => {
    if (etat.palier < PALIERS.length - 1) etat.palier++;
    jouerPalier();
});

// Sur iPhone, la position ne peut être réglée qu'une fois la lecture lancée
lecteur.addEventListener("playing", () => {
    if (etat.departDemande !== null && Math.abs(lecteur.currentTime - etat.departDemande) > 0.5) {
        lecteur.currentTime = etat.departDemande;
    }
    etat.departDemande = null;
});

// Coupe la lecture à la fin du palier
setInterval(() => {
    if (!lecteur.paused && etat.departDemande === null && etat.finEcoute !== null
        && lecteur.currentTime >= etat.finEcoute) {
        lecteur.pause();
    }
}, 50);

function mettreAJourEcoute() {
    const enLecture = !lecteur.paused && !lecteur.ended;
    $("btn-ecouter").classList.toggle("tourne", enLecture);
    $("icone-lecture").classList.toggle("cache", enLecture);
    $("icone-pause").classList.toggle("cache", !enLecture);
    $("btn-ecouter").setAttribute("aria-label", enLecture ? "Mettre en pause" : "Écouter l'extrait");

    if (!lecteur.getAttribute("src") || $("ecran-question").classList.contains("cache")) return;

    const etatEcoute = $("etat-ecoute");
    if (enLecture) etatEcoute.textContent = "Écoute en cours…";
    else if (!etat.aEcoute) etatEcoute.textContent = `Touche le disque · ${texteDuree(0)} d'extrait`;
    else etatEcoute.textContent = `${texteDuree(etat.palier)} écoutées · touche pour réécouter`;

    // Bouton « écouter plus longtemps », après une première écoute, tant qu'il reste un palier
    const plus = $("btn-plus");
    const resteUnPalier = etat.palier < PALIERS.length - 1;
    plus.classList.toggle("cache", !etat.aEcoute || !resteUnPalier);
    if (resteUnPalier) {
        plus.textContent = `Écouter plus longtemps (${texteDuree(etat.palier + 1)}) · ${POINTS_PAR_PALIER[etat.palier + 1]} pts`;
    }
}
lecteur.addEventListener("play", mettreAJourEcoute);
lecteur.addEventListener("pause", mettreAJourEcoute);
lecteur.addEventListener("ended", mettreAJourEcoute);

// ===========================================================================
// Saisie et validation
// ===========================================================================
$("saisie-artiste").addEventListener("keydown", (e) => {
    if (e.key === "Enter") valider();
});
$("saisie-titre").addEventListener("keydown", (e) => {
    if (e.key === "Enter") valider();
});
$("btn-valider").addEventListener("click", valider);
$("btn-passer").addEventListener("click", passer);

function valider() {
    const { morceau } = etat.partie[etat.index];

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
            terminerMorceau(etat.repArtiste, false, "", null);
        }
        return;
    }

    const repTitre = $("saisie-titre").value;
    terminerMorceau(etat.repArtiste, true, repTitre, estCorrect(repTitre, morceau.titre));
}

function passer() {
    if (etat.etape === "artiste") terminerMorceau("", false, "", null);
    else terminerMorceau(etat.repArtiste, true, "", false);
}

// ===========================================================================
// Correction tolérante
// ===========================================================================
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
    const versions = new Set([normaliser(attendu), normaliserSimple(attendu)]);
    for (const v of versions) {
        const ressemblance = 1 - distance(r, v) / Math.max(r.length, v.length);
        if (ressemblance >= 0.8) return true;
    }
    return false;
}

// ===========================================================================
// Écran réponse
// ===========================================================================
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
    const { morceau } = etat.partie[etat.index];
    const points = okArtiste
        ? POINTS_PAR_PALIER[etat.palier] + (okTitre === true ? POINTS_BONUS_TITRE : 0)
        : 0;
    etat.points += points;
    etat.resultats.push({ morceau, okArtiste, okTitre: okTitre === true, points });

    // Mémorisation : historique et répétition espacée
    const maintenant = Date.now();
    historique.push({
        id: morceau.id,
        date: new Date(maintenant).toISOString(),
        artiste: okArtiste,
        titre: okTitre === true,
        palier: etat.palier,
    });
    const fiche = appliquerReponse(morceau.id, okArtiste, maintenant);
    ecrireStockage(CLE_HISTORIQUE, historique);
    ecrireStockage(CLE_PROGRESSION, progression);

    document.activeElement.blur(); // range le clavier du téléphone

    afficherNumero($("progression-reponse"));
    $("points-gagnes").textContent = points ? `+${pluriel(points, "point")}` : "";
    afficherResultat($("resultat-artiste"), okArtiste ? "Artiste trouvé" : "Artiste", morceau.artiste, repArtiste, okArtiste, true);
    afficherResultat($("resultat-titre"), okTitre === null ? "Titre" : "Bonus titre", morceau.titre, repTitre, okTitre, false);

    const pochette = $("pochette");
    pochette.classList.toggle("cache", !morceau.pochette);
    if (morceau.pochette) pochette.src = morceau.pochette;

    $("details").textContent = [morceau.album, morceau.annee, morceau.genre].filter(Boolean).join(" · ");
    $("prochaine-revision").textContent = texteProchaineRevision(fiche);

    afficherEcran("ecran-reponse");

    // On fait écouter l'extrait en entier pendant la fiche : bon moment pour le mémoriser
    if (lecteur.getAttribute("src")) {
        etat.finEcoute = null;
        if (lecteur.paused) demarrerLecture(etat.depart);
    }
}

$("btn-suivant").addEventListener("click", () => {
    lecteur.pause();
    etat.index++;
    if (etat.index < etat.partie.length) poserQuestion();
    else afficherFin();
});

// ===========================================================================
// Bilan
// ===========================================================================
function afficherFin() {
    lecteur.pause();
    const total = etat.resultats.length;
    const artistes = etat.resultats.filter((r) => r.okArtiste).length;
    const titres = etat.resultats.filter((r) => r.okTitre).length;

    const score = $("score-final");
    if (total) {
        score.textContent = pluriel(etat.points, "point");
        const detail = document.createElement("small");
        detail.textContent = `${artistes} / ${total} artistes · ${pluriel(titres, "titre")} en bonus`;
        score.append(detail);
    } else {
        score.textContent = "Aucun morceau n'a pu être joué.";
    }

    const recap = $("recap");
    recap.replaceChildren();
    for (const { morceau, okArtiste, okTitre, points } of etat.resultats) {
        const ligne = document.createElement("li");
        ligne.textContent = `${morceau.artiste} – ${morceau.titre}`;
        const detail = document.createElement("small");
        detail.textContent = okArtiste
            ? `Artiste ✓${okTitre ? " · Bonus titre ✓" : ""} · +${pluriel(points, "pt")}`
            : "Artiste ✗";
        ligne.append(detail);
        recap.append(ligne);
    }

    afficherEcran("ecran-fin");
}

$("btn-rejouer").addEventListener("click", () => {
    mettreAJourResumeSelection();
    afficherEcran("ecran-accueil");
});

// ===========================================================================
// Statistiques
// ===========================================================================
function creer(balise, classe, texte) {
    const element = document.createElement(balise);
    if (classe) element.className = classe;
    if (texte !== undefined) element.textContent = texte;
    return element;
}

function tuile(valeur, libelle) {
    const t = creer("div", "tuile");
    t.append(creer("p", "tuile-valeur", String(valeur)), creer("p", "tuile-libelle", libelle));
    return t;
}

function ligneStat(libelle, taux, detail) {
    const ligne = creer("div", "ligne-stat");
    const haut = creer("div", "ligne-stat-haut");
    haut.append(creer("span", "", libelle), creer("span", "discret", `${taux} % · ${detail}`));
    const barre = creer("div", "barre");
    const remplie = creer("div", "barre-remplie");
    remplie.style.width = `${taux}%`;
    barre.append(remplie);
    ligne.append(haut, barre);
    return ligne;
}

// Regroupe les réponses par clé (thème, décennie, jour…) : { clé: { total, trouves } }
function regrouper(reponses, clesDe) {
    const groupes = new Map();
    for (const r of reponses) {
        for (const cle of clesDe(r)) {
            if (cle === null || cle === undefined) continue;
            const g = groupes.get(cle) || { total: 0, trouves: 0 };
            g.total++;
            if (r.artiste) g.trouves++;
            groupes.set(cle, g);
        }
    }
    return groupes;
}

const taux = (g) => Math.round((g.trouves / g.total) * 100);

function afficherStats() {
    const contenu = $("stats-contenu");
    contenu.replaceChildren();

    // On ne garde que les réponses sur des morceaux encore dans le catalogue
    const reponses = historique.filter((r) => etat.parId.has(r.id));
    if (!reponses.length) {
        contenu.append(creer("p", "discret", "Joue quelques parties : tes statistiques apparaîtront ici."));
        afficherEcran("ecran-stats");
        return;
    }

    // Chiffres clés
    const fiches = Object.entries(progression).filter(([id]) => etat.parId.has(Number(id)));
    const maitrises = fiches.filter(([, f]) => f.boite >= BOITE_MAITRISE).length;
    const aReviser = classerMorceaux(etat.catalogue.morceaux).dus.length;
    const tuiles = creer("div", "tuiles");
    tuiles.append(tuile(fiches.length, "entendus"), tuile(maitrises, "maîtrisés"), tuile(aReviser, "à réviser"));
    contenu.append(tuiles);

    const global = regrouper(reponses, () => ["tout"]).get("tout");
    contenu.append(creer("p", "discret",
        `Artiste trouvé dans ${taux(global)} % des cas, sur ${pluriel(global.total, "réponse")}.`));

    // Évolution sur les 7 derniers jours où tu as joué
    const parJour = regrouper(reponses, (r) => [r.date.slice(0, 10)]);
    const jours = [...parJour.keys()].sort().slice(-7);
    contenu.append(creer("h2", "", "Tes derniers jours"));
    for (const jour of jours) {
        const date = new Date(jour + "T12:00:00");
        const libelle = date.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" });
        const g = parJour.get(jour);
        contenu.append(ligneStat(libelle, taux(g), pluriel(g.total, "réponse")));
    }

    // Par thème, du plus faible au plus fort
    const parTheme = regrouper(reponses, (r) => etat.parId.get(r.id).themes);
    const themes = [...parTheme.entries()].sort((a, b) => taux(a[1]) - taux(b[1]));
    const pointFaible = themes.find(([, g]) => g.total >= 5);
    contenu.append(creer("h2", "", "Par thème"));
    if (pointFaible) {
        contenu.append(creer("p", "point-faible", `Ton point faible : ${pointFaible[0]} (${taux(pointFaible[1])} %)`));
    }
    for (const [theme, g] of themes) {
        const total = etat.catalogue.morceaux.filter((m) => m.themes.includes(theme)).length;
        const entendus = fiches.filter(([id]) => etat.parId.get(Number(id)).themes.includes(theme)).length;
        contenu.append(ligneStat(theme, taux(g), `${entendus} / ${total} entendus`));
    }

    // Par décennie
    const parDecennie = regrouper(reponses, (r) => {
        const annee = etat.parId.get(r.id).annee;
        return [annee ? Math.floor(annee / 10) * 10 : null];
    });
    contenu.append(creer("h2", "", "Par décennie"));
    for (const decennie of [...parDecennie.keys()].sort()) {
        const g = parDecennie.get(decennie);
        const nom = decennie >= 2000 ? `Années ${decennie}` : `Années ${decennie % 100}`;
        contenu.append(ligneStat(nom, taux(g), pluriel(g.total, "réponse")));
    }

    afficherEcran("ecran-stats");
}

$("btn-stats").addEventListener("click", afficherStats);
$("btn-retour-stats").addEventListener("click", () => afficherEcran("ecran-accueil"));

chargerCatalogue();