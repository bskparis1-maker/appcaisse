// =====================================================================
//  ✅ ZONES DE LIVRAISON (21/12) — Pro → « 🛵 Zones de livraison »
//  • Liste des quartiers de Dakar et de sa banlieue (déjà remplie)
//  • La patronne crée des zones (nom + prix) et range les quartiers dedans
//  • Livraisons : on tape le quartier → la zone et le prix se mettent tout seuls
//    (qui paie : toujours au choix). Quartier inconnu → prix à la main, comme avant.
//  Partagé entre les téléphones via Google Sheets (feuille « Livraison_Zones », Code.gs zones_get / zones_maj).
//  Fichier chargé APRÈS livraisons.js : rien n'est changé dans app.js ni livraisons.js.
// =====================================================================

const ZONES_CACHE = "bsk_zones_livraison";

// Quartiers proposés au départ (secteur = commune / département). La patronne peut en ajouter.
const ZONES_QUARTIERS_DEFAUT = (() => {
  const L = {
    "Dakar Plateau & Centre": "Plateau, Médina, Gueule Tapée, Fass, Fass Delorme, Fass Paillote, Colobane, Rebeuss, Tilène, Sandaga, Kermel, Thiong, Fann, Fann Résidence, Fann Hock, Point E, Amitié, Cité Port, Gorée",
    "Grand-Dakar & Sicap": "Grand-Dakar, Garage Casamance, Biscuiterie, Niary Tally, Bopp, Dieuppeul, Derklé, Castors, Zone A, Zone B, HLM, HLM 1, HLM 2, HLM 3, HLM 4, HLM 5, HLM 6, Sicap Rue 10, Sicap Karack, Sicap Baobabs, Sicap Amitié 1, Sicap Amitié 2, Sicap Amitié 3, Sicap Liberté 1, Sicap Liberté 2, Sicap Liberté 3, Sicap Liberté 4, Sicap Liberté 5, Sicap Liberté 6, Liberté 6 Extension, Sacré-Cœur 1, Sacré-Cœur 2, Sacré-Cœur 3, Sacré-Cœur VDN, Jet d'Eau, Usine Ben Tally, Gibraltar, Champ de Courses, Sodida, Bourguiba, Front de Terre, Maristes",
    "Mermoz, Ouakam, Ngor, Yoff": "Mermoz, Pyrotechnie, Fenêtre Mermoz, Cité Keur Gorgui, Ouakam, Cité Comico, Cité Avion, Cité Asecna, Mamelles, Almadies, Ngor, Virage, Nord Foire, Sud Foire, Ouest Foire, Cité Batrain, Cité Mixta, Yoff, Yoff Tonghor, Yoff Layène, Yoff Ranard, Cité Djily Mbaye, Cité Biagui",
    "Grand Yoff, Parcelles, Patte d'Oie": "Grand Yoff, Arafat, Khar Yalla, HLM Grand Yoff, Cité Millionnaire, Scat Urbam, Zone de Captage, Patte d'Oie, Cité Soprim, Grand Médine, Parcelles Assainies, Cité Fadia, Cambérène, Golf Nord",
    "Hann & Dalifort": "Hann Maristes, Hann Bel-Air, Hann Village, Hann Pêcheurs, Bel-Air, Dalifort, Cité Sotrac Hann",
    "Guédiawaye": "Guédiawaye, Golf Sud, Sahm Notaire, Ndiarème Limamoulaye, Wakhinane Nimzatt, Médina Gounass, Hamo 1, Hamo 2, Hamo 3, Hamo 4, Hamo 5, Hamo 6, Daroukhane, Cité Sotiba, Cité Gadaye",
    "Pikine": "Pikine, Pikine Ouest, Pikine Est, Pikine Nord, Pikine Icotaf, Guinaw Rail Nord, Guinaw Rail Sud, Thiaroye Gare, Thiaroye sur Mer, Thiaroye Azur, Djiddah Thiaroye Kao, Dalifort Pikine, Tivaouane Diacksao, Diamaguène, Sicap Mbao, Mbao, Fass Mbao, Zac Mbao, Boune, Keur Mbaye Fall, Cité Lobatt Fall, Cité Sotrac Pikine",
    "Keur Massar & Malika": "Keur Massar, Jaxaay, Malika, Yeumbeul Nord, Yeumbeul Sud, Kamb, Parcelles de Keur Massar, Tivaouane Peulh",
    "Rufisque & environs": "Rufisque, Rufisque Centre, Rufisque Est, Rufisque Ouest, Kounoune, Bambilor, Sangalkam, Niague, Lac Rose, Déni Biram Ndao, Bargny, Sendou, Diamniadio, Sébikotane, Yène, Keur Ndiaye Lô, Gorom"
  };
  const out = [];
  Object.entries(L).forEach(([secteur, noms]) => noms.split(",").forEach((n) => { n = n.trim(); if (n) out.push({ nom: n, secteur }); }));
  return out;
})();

// config = { zones: [{id, nom, prix}], quartiers: { "Nom": {zone, secteur, perso} } }
let zonesCfg = { zones: [], quartiers: {} };
let zonesCharge = false;      // réponse de Sheets reçue
let zonesServeurOk = true;    // false si Code.gs n'a pas encore les actions zones_
const zonesUi = { recherche: "", filtre: "tous", coches: {}, ouvert: {} };

const zEsc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const zFmt = (n) => (typeof fmt === "function" ? fmt(n) : String(Math.round(Number(n) || 0)));
// « Sacré-Cœur 3 » = « sacre coeur 3 » (accents, tirets, majuscules ignorés)
const zNorm = (s) => String(s || "").toLowerCase().replace(/œ/g, "oe").replace(/æ/g, "ae").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();

function zonesLireCache() {
  try {
    const c = JSON.parse(localStorage.getItem(ZONES_CACHE) || "null");
    if (c && Array.isArray(c.zones) && c.quartiers && typeof c.quartiers === "object") zonesCfg = c;
  } catch (e) { /* cache illisible : on garde la config vide */ }
}
function zonesEcrireCache() {
  try { localStorage.setItem(ZONES_CACHE, JSON.stringify(zonesCfg)); } catch (e) {}
}
function zonesAppliquer(config) {
  if (!config || !Array.isArray(config.zones)) return;
  zonesCfg = { zones: config.zones, quartiers: config.quartiers && typeof config.quartiers === "object" ? config.quartiers : {} };
  zonesEcrireCache();
  zonesMajFormLivraison();
}

// Tous les quartiers (liste de départ + ajoutés), avec leur zone
function zonesTousQuartiers() {
  const vus = {}, out = [];
  ZONES_QUARTIERS_DEFAUT.forEach((q) => {
    const c = zonesCfg.quartiers[q.nom] || {};
    vus[zNorm(q.nom)] = true;
    out.push({ nom: q.nom, secteur: q.secteur, zone: c.zone || "", perso: false });
  });
  Object.entries(zonesCfg.quartiers).forEach(([nom, c]) => {
    if (vus[zNorm(nom)]) return;
    vus[zNorm(nom)] = true;
    out.push({ nom, secteur: c.secteur || "Ajoutés à la main", zone: c.zone || "", perso: true });
  });
  return out;
}
const zonesParId = (id) => zonesCfg.zones.find((z) => z.id === id) || null;

// Quartier reconnu dans une adresse : « Sacré-Cœur 3, villa 120 » → Sacré-Cœur 3 (le nom le plus long qui colle)
function zonesTrouverQuartier(adresse) {
  const a = zNorm(String(adresse || "").split(",")[0]);
  if (!a) return null;
  let best = null;
  zonesTousQuartiers().forEach((q) => {
    const n = zNorm(q.nom);
    if (!n) return;
    if (a === n || a.startsWith(n + " ")) { if (!best || n.length > zNorm(best.nom).length) best = q; }
  });
  return best;
}

// ---------- Échanges avec Google Sheets ----------
async function zonesCharger() {
  if (typeof stockJsonp !== "function") return;
  try {
    const r = await stockJsonp("zones_get", null, 20000);
    if (r && r.ok && r.config) { zonesServeurOk = true; zonesAppliquer(r.config); }
    else if (r && /unknown action/i.test(String(r.error || ""))) zonesServeurOk = false;
  } catch (e) { console.warn("Zones de livraison : chargement impossible", e); }
  zonesCharge = true;
  zonesRendreSiVisible();
}

// Envoi par petits paquets (l'adresse d'un envoi ne peut pas être trop longue)
async function zonesEnvoyer({ zones, affect, retirer } = {}) {
  if (typeof stockJsonp !== "function") throw new Error("App non chargée");
  const code = typeof PRO_PASSWORD !== "undefined" ? PRO_PASSWORD : "";
  const paquets = [];
  const a = affect || [];
  for (let i = 0; i < a.length; i += 25) paquets.push(a.slice(i, i + 25));
  if (!paquets.length) paquets.push([]);
  let dernier = null;
  for (let i = 0; i < paquets.length; i++) {
    const payload = { code, affect: paquets[i] };
    if (i === 0 && zones) payload.zones = zones;
    if (i === 0 && retirer && retirer.length) payload.retirer = retirer;
    const r = await stockJsonp("zones_maj", payload, 30000);
    if (!r || !r.ok) {
      if (r && /unknown action/i.test(String(r.error || ""))) { zonesServeurOk = false; throw new Error("Le script Google n'est pas encore à jour (Code.gs → Nouvelle version)."); }
      throw new Error((r && r.error) || "Réponse vide");
    }
    dernier = r;
  }
  zonesServeurOk = true;
  if (dernier && dernier.config) zonesAppliquer(dernier.config);
  return dernier;
}

// Changement local immédiat + envoi ; en cas d'échec on recharge depuis Sheets
async function zonesModifier(local, envoi, message) {
  const avant = JSON.stringify(zonesCfg);
  try { local(); } catch (e) { console.warn(e); }
  zonesEcrireCache();
  zonesMajFormLivraison();
  zonesRendre();
  zonesStatut("⏳ Enregistrement…");
  try {
    await zonesEnvoyer(envoi);
    zonesStatut("✅ " + (message || "Enregistré"));
  } catch (e) {
    zonesCfg = JSON.parse(avant);
    zonesEcrireCache();
    zonesMajFormLivraison();
    zonesRendre();
    zonesStatut("❌ Pas enregistré : " + e.message, true);
    alert("❌ Pas enregistré : " + e.message);
  }
}
function zonesStatut(txt, erreur) {
  const el = document.getElementById("zones-statut");
  if (el) { el.textContent = txt; el.style.color = erreur ? "#c0392b" : ""; }
}

// ---------- Actions de la patronne ----------
function zonesNouvelle() {
  const nom = (document.getElementById("zones-new-nom").value || "").trim().replace(/\s+/g, " ");
  const prix = Math.max(0, Math.round(Number(document.getElementById("zones-new-prix").value) || 0));
  if (!nom) return alert("Donne un nom à la zone (ex : Zone 1, Centre, Banlieue…).");
  if (zonesCfg.zones.some((z) => zNorm(z.nom) === zNorm(nom))) return alert("Cette zone existe déjà.");
  const z = { id: "z" + Date.now().toString(36), nom, prix };
  const zones = [...zonesCfg.zones, z];
  zonesModifier(() => { zonesCfg.zones = zones; }, { zones }, `Zone « ${nom} » créée`);
}

function zonesModifierZone(id) {
  const z = zonesParId(id);
  if (!z) return;
  const nom = prompt("Nom de la zone :", z.nom);
  if (nom === null) return;
  const prixTxt = prompt(`Prix de la livraison pour « ${nom.trim() || z.nom} » (FCFA) :`, z.prix);
  if (prixTxt === null) return;
  const prix = Math.max(0, Math.round(Number(String(prixTxt).replace(/\s/g, "")) || 0));
  const zones = zonesCfg.zones.map((x) => (x.id === id ? { ...x, nom: nom.trim().replace(/\s+/g, " ") || x.nom, prix } : x));
  zonesModifier(() => { zonesCfg.zones = zones; }, { zones }, "Zone modifiée");
}

function zonesSupprimerZone(id) {
  const z = zonesParId(id);
  if (!z) return;
  const nb = zonesTousQuartiers().filter((q) => q.zone === id).length;
  if (!confirm(`Supprimer la zone « ${z.nom} » ?${nb ? `\nSes ${nb} quartier(s) redeviendront « sans zone ».` : ""}`)) return;
  const zones = zonesCfg.zones.filter((x) => x.id !== id);
  zonesModifier(() => {
    zonesCfg.zones = zones;
    Object.keys(zonesCfg.quartiers).forEach((k) => {
      if (zonesCfg.quartiers[k].zone === id) {
        zonesCfg.quartiers[k].zone = "";
        if (!zonesCfg.quartiers[k].perso) delete zonesCfg.quartiers[k];
      }
    });
  }, { zones }, "Zone supprimée");
}

function zonesAffecterLocal(liste) {
  liste.forEach((q) => {
    const anc = zonesCfg.quartiers[q.nom] || {};
    const c = { zone: q.zone || "", secteur: q.secteur || anc.secteur || "", perso: !!(q.perso || anc.perso) };
    if (!c.zone && !c.perso) delete zonesCfg.quartiers[q.nom];
    else zonesCfg.quartiers[q.nom] = c;
  });
}

// un quartier change de zone (menu de la ligne)
function zonesChoisirZoneQuartier(nom, zone) {
  const q = zonesTousQuartiers().find((x) => x.nom === nom);
  if (!q) return;
  const aff = [{ nom, zone, secteur: q.perso ? q.secteur : "", perso: q.perso }];
  const z = zonesParId(zone);
  zonesModifier(() => zonesAffecterLocal(aff), { affect: aff }, `${nom} → ${z ? z.nom : "sans zone"}`);
}

// plusieurs quartiers cochés → une zone
function zonesRangerCoches() {
  const zone = document.getElementById("zones-cible").value;
  const noms = Object.keys(zonesUi.coches).filter((n) => zonesUi.coches[n]);
  if (!noms.length) return alert("Coche d'abord les quartiers à ranger.");
  const tous = zonesTousQuartiers();
  const aff = noms.map((n) => { const q = tous.find((x) => x.nom === n) || { secteur: "", perso: false }; return { nom: n, zone, secteur: q.perso ? q.secteur : "", perso: q.perso }; });
  const z = zonesParId(zone);
  zonesUi.coches = {};
  zonesModifier(() => zonesAffecterLocal(aff), { affect: aff }, `${aff.length} quartier(s) → ${z ? z.nom : "sans zone"}`);
}

function zonesCocher(nom, v) { zonesUi.coches[nom] = !!v; zonesMajBarreCoches(); }
function zonesCocherSecteur(secteur, v) {
  zonesQuartiersFiltres().filter((q) => q.secteur === secteur).forEach((q) => (zonesUi.coches[q.nom] = !!v));
  zonesRendre();
}
function zonesMajBarreCoches() {
  const n = Object.values(zonesUi.coches).filter(Boolean).length;
  const el = document.getElementById("zones-nb-coches");
  if (el) el.textContent = n ? `${n} quartier(s) coché(s)` : "Coche des quartiers puis choisis la zone";
}

function zonesAjouterQuartier() {
  const nom = (document.getElementById("zones-add-nom").value || "").trim().replace(/\s+/g, " ");
  const zone = document.getElementById("zones-add-zone").value;
  if (!nom) return alert("Tape le nom du quartier.");
  const existe = zonesTousQuartiers().find((q) => zNorm(q.nom) === zNorm(nom));
  if (existe) {
    if (!zone) return alert(`« ${existe.nom} » est déjà dans la liste (${existe.secteur}).`);
    return zonesChoisirZoneQuartier(existe.nom, zone);
  }
  const aff = [{ nom, zone, secteur: "Ajoutés à la main", perso: true }];
  zonesModifier(() => zonesAffecterLocal(aff), { affect: aff }, `Quartier « ${nom} » ajouté`);
}

function zonesRetirerQuartier(nom) {
  if (!confirm(`Retirer « ${nom} » de la liste ?`)) return;
  zonesModifier(() => { delete zonesCfg.quartiers[nom]; }, { retirer: [nom] }, `« ${nom} » retiré`);
}

// ---------- Écran Pro ----------
function zonesQuartiersFiltres() {
  const r = zNorm(zonesUi.recherche);
  return zonesTousQuartiers().filter((q) => {
    if (zonesUi.filtre === "sans" && q.zone) return false;
    if (zonesUi.filtre !== "tous" && zonesUi.filtre !== "sans" && q.zone !== zonesUi.filtre) return false;
    if (r && !zNorm(q.nom + " " + q.secteur).includes(r)) return false;
    return true;
  });
}

function zonesOptions(sel, avecVide) {
  return (avecVide ? `<option value="">— Sans zone —</option>` : "") +
    zonesCfg.zones.map((z) => `<option value="${zEsc(z.id)}"${z.id === sel ? " selected" : ""}>${zEsc(z.nom)} · ${zFmt(z.prix)} F</option>`).join("");
}

function zonesRendreSiVisible() {
  const v = document.getElementById("view-zones-livraison");
  if (v && !v.classList.contains("hidden")) zonesRendre();
}

function zonesRendre() {
  const box = document.getElementById("zones-content");
  if (!box) return;
  const actif = document.activeElement;
  const garderFocus = actif && actif.id === "zones-recherche";
  const tous = zonesTousQuartiers();
  const sansZone = tous.filter((q) => !q.zone).length;
  const filtres = zonesQuartiersFiltres();
  const parSecteur = {};
  filtres.forEach((q) => (parSecteur[q.secteur] = parSecteur[q.secteur] || []).push(q));
  const chercher = !!zNorm(zonesUi.recherche) || zonesUi.filtre !== "tous";

  box.innerHTML = `
    <p class="help-text">Range les quartiers dans des zones et donne un prix à chaque zone. Dans <strong>Livraisons</strong>, il suffit de taper le quartier :
      la zone et le prix se mettent tout seuls (tu choisis toujours qui paie). Un quartier qui n'est pas dans la liste se tape à la main avec son prix, comme avant.</p>
    ${zonesServeurOk ? "" : `<p class="pro-error">⚠️ Le script Google n'a pas encore la partie « zones » : mets à jour Code.gs (Gérer les déploiements → ✏️ → Nouvelle version). En attendant, rien n'est enregistré.</p>`}
    <div id="zones-statut" class="help-text" style="min-height:1.2em;">${zonesCharge ? "" : "⏳ Lecture des zones dans Google Sheets…"}</div>

    <h3>Zones et prix</h3>
    <div class="table-wrapper"><table>
      <thead><tr><th>Zone</th><th>Prix livraison</th><th>Quartiers</th><th></th></tr></thead>
      <tbody>
        ${zonesCfg.zones.length ? zonesCfg.zones.map((z) => `<tr>
            <td><strong>${zEsc(z.nom)}</strong></td>
            <td>${zFmt(z.prix)} FCFA</td>
            <td><a href="#" onclick="event.preventDefault(); zonesUi.filtre='${zEsc(z.id)}'; zonesRendre();">${tous.filter((q) => q.zone === z.id).length}</a></td>
            <td style="white-space:nowrap;"><button class="secondary-btn" onclick="zonesModifierZone('${zEsc(z.id)}')">✏️</button>
              <button class="secondary-btn" onclick="zonesSupprimerZone('${zEsc(z.id)}')">🗑️</button></td>
          </tr>`).join("") : `<tr><td colspan="4">Aucune zone pour l'instant : crée la première ci-dessous.</td></tr>`}
      </tbody>
    </table></div>
    <div class="form-grid" style="margin:8px 0 14px;">
      <label>Nom de la nouvelle zone <input type="text" id="zones-new-nom" placeholder="Ex : Zone 1 · Centre" maxlength="60" /></label>
      <label>Prix de la livraison (FCFA) <input type="number" id="zones-new-prix" min="0" step="500" inputmode="numeric" placeholder="Ex : 1500" /></label>
      <div style="display:flex;align-items:flex-end;"><button class="primary-btn" onclick="zonesNouvelle()">+ Créer la zone</button></div>
    </div>

    <h3>Quartiers de Dakar et banlieue <span class="help-text">(${tous.length} · ${sansZone} sans zone)</span></h3>
    <div class="form-grid">
      <label>Chercher un quartier <input type="search" id="zones-recherche" value="${zEsc(zonesUi.recherche)}" placeholder="Ex : Parcelles, Yoff…" oninput="zonesUi.recherche=this.value; zonesRendre();" /></label>
      <label>Afficher
        <select onchange="zonesUi.filtre=this.value; zonesRendre();">
          <option value="tous"${zonesUi.filtre === "tous" ? " selected" : ""}>Tous les quartiers</option>
          <option value="sans"${zonesUi.filtre === "sans" ? " selected" : ""}>Sans zone (${sansZone})</option>
          ${zonesCfg.zones.map((z) => `<option value="${zEsc(z.id)}"${zonesUi.filtre === z.id ? " selected" : ""}>Dans ${zEsc(z.nom)}</option>`).join("")}
        </select>
      </label>
    </div>
    <div class="payment-section" style="margin:8px 0;display:flex;flex-wrap:wrap;gap:8px;align-items:center;">
      <span id="zones-nb-coches" class="help-text" style="flex:1 1 200px;"></span>
      <select id="zones-cible">${zonesOptions("", true)}</select>
      <button class="primary-btn" onclick="zonesRangerCoches()">Ranger dans cette zone</button>
    </div>
    ${Object.keys(parSecteur).length ? Object.entries(parSecteur).map(([secteur, liste]) => {
      const ouvert = chercher || zonesUi.ouvert[secteur];
      const nbSans = liste.filter((q) => !q.zone).length;
      return `<details class="payment-section" style="margin:6px 0;" ${ouvert ? "open" : ""} ontoggle="zonesUi.ouvert[${zEsc(JSON.stringify(secteur))}]=this.open">
        <summary style="cursor:pointer;"><strong>${zEsc(secteur)}</strong> <span class="help-text">· ${liste.length} quartier(s)${nbSans ? ` · ${nbSans} sans zone` : " · ✅ tous rangés"}</span></summary>
        <div style="margin:6px 0;"><label style="display:inline;"><input type="checkbox" onchange="zonesCocherSecteur(${zEsc(JSON.stringify(secteur))}, this.checked)" /> tout cocher</label></div>
        <div class="table-wrapper"><table><tbody>
          ${liste.map((q) => `<tr>
            <td style="width:30px;"><input type="checkbox" ${zonesUi.coches[q.nom] ? "checked" : ""} onchange="zonesCocher(${zEsc(JSON.stringify(q.nom))}, this.checked)" /></td>
            <td>${zEsc(q.nom)}${q.perso ? ` <button class="secondary-btn" title="Retirer" onclick="zonesRetirerQuartier(${zEsc(JSON.stringify(q.nom))})">✕</button>` : ""}</td>
            <td><select onchange="zonesChoisirZoneQuartier(${zEsc(JSON.stringify(q.nom))}, this.value)">${zonesOptions(q.zone, true)}</select></td>
          </tr>`).join("")}
        </tbody></table></div>
      </details>`;
    }).join("") : `<p class="help-text">Aucun quartier trouvé.</p>`}

    <h3>Ajouter un quartier qui manque</h3>
    <div class="form-grid">
      <label>Nom du quartier <input type="text" id="zones-add-nom" placeholder="Ex : Cité Damel" maxlength="60" /></label>
      <label>Zone <select id="zones-add-zone">${zonesOptions("", true)}</select></label>
      <div style="display:flex;align-items:flex-end;"><button class="secondary-btn" onclick="zonesAjouterQuartier()">+ Ajouter</button></div>
    </div>`;
  zonesMajBarreCoches();
  if (garderFocus) {
    const r = document.getElementById("zones-recherche");
    if (r) { r.focus(); const n = r.value.length; try { r.setSelectionRange(n, n); } catch (e) {} }
  }
}

// ---------- Formulaire Livraisons (22/12 : on choisit le QUARTIER, la zone suit) ----------
let zonesSilence = false; // pendant « Modifier une commande » : on ne touche pas au prix enregistré
let zonesDernier = "";    // dernier quartier choisi : le prix n'est remis que si le quartier change
const ZONES_AUTRE = "__autre__";

// Menu « Quartier » : quartiers groupés par zone (avec le prix), puis ceux sans zone
function zonesMajFormLivraison() {
  const dl = document.getElementById("liv-dl-quartiers");
  if (dl) dl.innerHTML = zonesTousQuartiers().map((q) => `<option value="${zEsc(q.nom)}"></option>`).join("");
  const sel = document.getElementById("liv-quartier");
  if (!sel) return;
  const v = sel.value;
  const tri = (a, b) => a.nom.localeCompare(b.nom, "fr");
  const tous = zonesTousQuartiers();
  let html = `<option value="">— Choisis le quartier —</option>`;
  zonesCfg.zones.forEach((z) => {
    const liste = tous.filter((q) => q.zone === z.id).sort(tri);
    if (liste.length) html += `<optgroup label="${zEsc(z.nom)} · ${zFmt(z.prix)} F">${liste.map((q) => `<option value="${zEsc(q.nom)}">${zEsc(q.nom)}</option>`).join("")}</optgroup>`;
  });
  const sans = tous.filter((q) => !zonesParId(q.zone)).sort(tri);
  if (sans.length) html += `<optgroup label="Sans zone (prix à la main)">${sans.map((q) => `<option value="${zEsc(q.nom)}">${zEsc(q.nom)}</option>`).join("")}</optgroup>`;
  html += `<option value="${ZONES_AUTRE}">✏️ Autre quartier (pas dans la liste)</option>`;
  sel.innerHTML = html;
  sel.value = [...sel.options].some((o) => o.value === v) ? v : "";
  zonesInfo();
}

function zonesInfo() {
  const el = document.getElementById("liv-zone-info");
  if (!el) return;
  const sel = document.getElementById("liv-quartier");
  const v = sel ? sel.value : "";
  const q = v && v !== ZONES_AUTRE ? zonesTousQuartiers().find((x) => x.nom === v) : null;
  const z = q ? zonesParId(q.zone) : null;
  if (z) el.innerHTML = `📍 Zone : <strong>${zEsc(z.nom)}</strong> · ${zFmt(z.prix)} F`;
  else if (q) el.innerHTML = `📍 ${zEsc(q.nom)} n'est dans aucune zone : tape le prix à la main (ou range-le dans Pro → 🛵 Zones de livraison).`;
  else if (v === ZONES_AUTRE) el.innerHTML = "✏️ Tape le quartier dans l'adresse et le prix de la livraison à la main.";
  else el.innerHTML = zonesCfg.zones.length ? "Choisis le quartier : la zone et le prix se mettent tout seuls." : "";
}

// quartier choisi dans le menu → zone + prix, et le quartier en tête de l'adresse
function zonesQuartierChoisi() {
  const sel = document.getElementById("liv-quartier");
  const adr = document.getElementById("liv-adresse");
  if (!sel) return;
  const v = sel.value;
  if (v === ZONES_AUTRE) {
    if (adr) { const ancien = zonesTrouverQuartier(adr.value); if (ancien) adr.value = adr.value.split(",").slice(1).join(",").trim(); adr.focus(); }
    zonesDernier = "";
    zonesInfo();
    return;
  }
  const q = zonesTousQuartiers().find((x) => x.nom === v);
  if (adr) {
    // « Golf Sud, villa 3 » → on remplace l'ancien quartier, on garde les précisions
    const ancien = zonesTrouverQuartier(adr.value);
    const reste = ancien ? adr.value.split(",").slice(1).join(",").trim() : adr.value.trim();
    adr.value = q ? q.nom + (reste ? ", " + reste : ", ") : reste;
  }
  const z = q ? zonesParId(q.zone) : null;
  if (z && !zonesSilence) zonesMettrePrix(z.prix);
  zonesDernier = q ? q.nom : "";
  zonesInfo();
}

// adresse tapée ou remplie toute seule → le menu suit (si le quartier est connu)
function zonesDetecter(remplirPrix) {
  const adrEl = document.getElementById("liv-adresse");
  const sel = document.getElementById("liv-quartier");
  if (!adrEl || !sel) return;
  const q = zonesTrouverQuartier(adrEl.value);
  if (q) {
    sel.value = q.nom;
    const z = zonesParId(q.zone);
    if (z && remplirPrix && q.nom !== zonesDernier) zonesMettrePrix(z.prix);
    zonesDernier = q.nom;
  } else if (adrEl.value.trim() && sel.value !== ZONES_AUTRE) {
    sel.value = ZONES_AUTRE; // quartier pas dans la liste : prix à la main
    zonesDernier = "";
  } else if (!adrEl.value.trim() && sel.value !== ZONES_AUTRE) {
    sel.value = "";
    zonesDernier = "";
  }
  zonesInfo();
}

function zonesMettrePrix(prix) {
  const p = document.getElementById("liv-prix");
  if (!p) return;
  p.value = prix;
  // partagé : la part du client ne peut pas dépasser le prix
  const pay = document.getElementById("liv-payeur");
  const part = document.getElementById("liv-part-client");
  if (pay && part && pay.value === "partage" && (!Number(part.value) || Number(part.value) >= prix)) part.value = Math.round(prix / 2 / 100) * 100;
  if (typeof livCalculer === "function") livCalculer();
}

// ---------- Branchements (sans modifier app.js ni livraisons.js) ----------
(function zonesBrancher() {
  if (typeof PRO_SOUS_ONGLETS !== "undefined" && !PRO_SOUS_ONGLETS.some((o) => o.view === "zones-livraison")) {
    let i = PRO_SOUS_ONGLETS.findIndex((o) => o.view === "bar-parfum");
    if (i < 0) i = PRO_SOUS_ONGLETS.findIndex((o) => o.view === "produits");
    PRO_SOUS_ONGLETS.splice(i >= 0 ? i + 1 : PRO_SOUS_ONGLETS.length, 0, { view: "zones-livraison", label: "🛵 Zones de livraison" });
  }
  if (typeof showView === "function") {
    const avantVue = showView;
    window.showView = function (viewName) {
      avantVue.apply(this, arguments);
      if (viewName === "zones-livraison" && typeof applyViewLock === "function" && applyViewLock("zones-livraison")) {
        zonesRendre();
        zonesCharger();
      }
    };
  }
  if (typeof lockPro === "function") {
    const avantLock = lockPro;
    window.lockPro = function () { avantLock.apply(this, arguments); if (typeof applyViewLock === "function") applyViewLock("zones-livraison"); };
  }
  if (typeof livViderForm === "function") {
    const avant = livViderForm;
    window.livViderForm = function () {
      const r = avant.apply(this, arguments);
      const sel = document.getElementById("liv-quartier");
      if (sel) sel.value = "";
      zonesDernier = "";
      zonesInfo();
      return r;
    };
  }
  if (typeof livModifier === "function") {
    const avant = livModifier;
    window.livModifier = function () {
      zonesSilence = true;
      zonesDernier = "";
      try { return avant.apply(this, arguments); }
      finally { zonesSilence = false; zonesDetecter(false); }
    };
  }
  // adresse reprise de la dernière livraison du client → zone et prix (si pas encore de prix)
  if (typeof livRemplirAdresse === "function") {
    const avant = livRemplirAdresse;
    window.livRemplirAdresse = function () {
      const r = avant.apply(this, arguments);
      if (!zonesSilence) zonesDetecter(!(Number((document.getElementById("liv-prix") || {}).value) > 0));
      return r;
    };
  }
})();

document.addEventListener("DOMContentLoaded", () => {
  zonesLireCache();
  zonesMajFormLivraison();
  const adr = document.getElementById("liv-adresse");
  if (adr) {
    // en tapant : on montre la zone ; quand un quartier connu est choisi/validé : on met le prix
    adr.addEventListener("input", () => { if (!zonesSilence) zonesDetecter(true); });
  }
  document.getElementById("liv-quartier")?.addEventListener("change", zonesQuartierChoisi);
  zonesCharger();
});
