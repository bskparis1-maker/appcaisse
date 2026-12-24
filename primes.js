// =====================================================================
// ================== 🎯 PRIMES (Pro, 24/12) ==================
// =====================================================================
// 3 primes, calculées chaque mois (elles repartent de zéro le 1er du mois) :
//  • 🏪 Stand   : 5 000 F tous les 100 000 F de ventes cochées « 🏪 Vente du stand » en caisse
//  • 🎥 Live    : 5 000 F tous les 100 000 F vendus en live (même calcul que l'onglet Live : ventes encaissées)
//  • 🧑‍💼 Vendeur : 5 000 F par tranche de 100 000 F au-dessus de 2 000 000 F de chiffre d'affaires de la boutique
//                 (chiffre d'affaires encaissé du mois, comme Pro → Résultat)
// Chaque prime est donnée à UNE personne choisie. Chaque personne a un LIEN DE SUIVI personnel
// (suivi-primes.html?t=…) qui montre seulement ses primes, mises à jour en direct.
// Les chiffres du mois sont envoyés à Google Sheets par l'app (toutes les minutes s'ils changent) :
// la page de suivi les lit (feuille « Primes », Code.gs primes_…). Réglages et paiements : même feuille.
// Remplace l'ancienne prime du gérant (Pro → Résultat) et la prime live « par million » (onglet Live).

const PRIMES_CACHE_KEY = "bsk_primes_cache";
const PRIMES_ENVOI_KEY = "bsk_primes_dernier_envoi"; // { "AAAA-MM": "valeurs envoyées" }
const PRIMES_INFOS = {
  stand: { ico: "🏪", label: "Prime stand", quoi: "ventes du stand", aide: "Ventes cochées « 🏪 Vente du stand » en caisse (moins les remboursements de ces ventes)." },
  live: { ico: "🎥", label: "Prime live", quoi: "ventes des lives", aide: "Ventes encaissées des lives : ventes caisse cochées « live » + commandes de source « Live » livrées, moins les remboursements (même calcul que l'onglet Live)." },
  vendeur: { ico: "🧑‍💼", label: "Prime vendeur", quoi: "chiffre d'affaires de la boutique", aide: "Chiffre d'affaires encaissé du mois de toute la boutique (comme Pro → Résultat). La prime commence au-dessus du seuil." }
};
const PRIMES_TYPES = Object.keys(PRIMES_INFOS);
const PRIMES_DEFAUT = () => ({
  regles: {
    stand: { pas: 100000, montant: 5000, seuil: 0 },
    live: { pas: 100000, montant: 5000, seuil: 0 },
    vendeur: { pas: 100000, montant: 5000, seuil: 2000000 }
  },
  personnes: [], attrib: { stand: "", live: "", vendeur: "" }, payes: {}
});

const prim = { config: PRIMES_DEFAUT(), snaps: {}, serveur: "?", mois: "", occupe: false };

const primesEsc = (s) => (typeof proEscape === "function" ? proEscape(s) : String(s ?? ""));
const primesLire = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || "null") || d; } catch (e) { return d; } };
const primesEcrire = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
const primesApi = (action, payload) => stockJsonp(action, payload, 20000);
const primesMoisCourant = () => todayLocalStr().slice(0, 7);
const primesNomMois = (m) => { const [y, mo] = m.split("-").map(Number); const t = new Date(y, mo - 1, 1).toLocaleDateString("fr-FR", { month: "long", year: "numeric" }); return t.charAt(0).toUpperCase() + t.slice(1); };
const primesMoisAvant = (m, n = 1) => { const [y, mo] = m.split("-").map(Number); const d = new Date(y, mo - 1 - n, 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };

// ---------- calcul ----------
// prime d'un chiffre d'affaires selon la règle : (CA − seuil) / pas, arrondi en dessous, × montant
function primesMontant(regle, ca) {
  const r = regle || {};
  const pas = Math.max(1, Number(r.pas) || 100000);
  const base = Math.max(0, (Number(ca) || 0) - (Number(r.seuil) || 0));
  return Math.floor(base / pas) * (Number(r.montant) || 0);
}
// où en est-on vers les prochains « montant » F
function primesProgression(regle, ca) {
  const r = regle || {};
  const pas = Math.max(1, Number(r.pas) || 100000), seuil = Number(r.seuil) || 0, c = Number(ca) || 0;
  if (c < seuil) return { avantSeuil: true, pct: seuil ? Math.max(0, Math.min(100, (c / seuil) * 100)) : 0, reste: seuil - c + pas, faits: c, cible: seuil };
  const dans = (c - seuil) % pas;
  return { avantSeuil: false, pct: (dans / pas) * 100, reste: pas - dans, faits: dans, cible: pas };
}

const primesVentesPretes = () => !!window.ventesChargees;
const primesLivePret = () => typeof liveCalculMois === "function" && typeof live !== "undefined" && live.statut === "ok" && typeof liv !== "undefined" && liv.statut === "ok";

// chiffres d'un mois calculés sur cet appareil (null = données pas encore chargées)
function primesChiffresLocaux(mois) {
  const o = { stand: null, live: null, liveAttente: null, vendeur: null };
  if (primesVentesPretes()) {
    o.stand = (sales || []).filter((s) => s.stand && String(dateKeyOf(s.date)).slice(0, 7) === mois).reduce((t, s) => t + (Number(s.total) || 0), 0);
    try { o.vendeur = Math.round(computePro("month", mois + "-15").revenue || 0); } catch (e) { o.vendeur = null; }
    if (primesLivePret()) {
      try { const r = liveCalculMois(mois); o.live = Math.round(r.ca || 0); o.liveAttente = Math.round(r.attente || 0); } catch (e) {}
    }
  }
  return o;
}
// chiffres affichés : ceux de cet appareil, sinon les derniers envoyés à Google Sheets
function primesChiffres(mois) {
  const loc = primesChiffresLocaux(mois), s = prim.snaps[mois] || {};
  const o = {};
  ["stand", "live", "liveAttente", "vendeur"].forEach((k) => { o[k] = loc[k] !== null ? loc[k] : (s[k] !== undefined ? s[k] : null); });
  return o;
}
// primes d'un mois pour chaque type
function primesCalc(mois) {
  const ch = primesChiffres(mois), R = prim.config.regles;
  const out = {};
  PRIMES_TYPES.forEach((k) => {
    const ca = ch[k];
    out[k] = { ca, prime: ca === null ? 0 : primesMontant(R[k], ca), regle: R[k], personne: primesPersonne(prim.config.attrib[k]), paye: prim.config.payes[mois + ":" + k] || null };
  });
  out.liveAttente = ch.liveAttente || 0;
  return out;
}
const primesPersonne = (id) => prim.config.personnes.find((p) => p.id === id) || null;

// pour Documents & paie : primes d'un employé (par son nom) pour un mois
const primesCle = (n) => String(n || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
function primesPourNom(nom, mois) {
  const c = primesCalc(mois);
  const L = PRIMES_TYPES.filter((k) => c[k].personne && primesCle(c[k].personne.nom) === primesCle(nom) && c[k].prime > 0);
  return { montant: L.reduce((t, k) => t + c[k].prime, 0), libelle: L.length ? L.map((k) => `${PRIMES_INFOS[k].label} ${fmt(c[k].prime)} F`).join(" + ") : "Primes (aucune ce mois-ci)" };
}

// ---------- Google Sheets ----------
async function primesCharger() {
  try {
    const r = await primesApi("primes_get", { code: PRO_PASSWORD });
    if (r && r.ok) {
      prim.serveur = "ok";
      prim.config = Object.assign(PRIMES_DEFAUT(), r.config || {});
      prim.snaps = r.snaps || {};
      primesEcrire(PRIMES_CACHE_KEY, { config: prim.config, snaps: prim.snaps });
    } else if (r && /unknown action/i.test(r.error || "")) prim.serveur = "absent";
  } catch (e) { prim.serveur = "offline"; }
  primesRendreSiVisible();
}
async function primesSauver(modifier) {
  if (prim.occupe) return false;
  prim.occupe = true;
  try {
    await primesCharger(); // toujours repartir des réglages les plus récents (autre appareil)
    if (prim.serveur === "absent") throw new Error("Le script Google (Code.gs) n'a pas encore les primes : remplace Code.gs puis « Nouvelle version ».");
    const config = JSON.parse(JSON.stringify(prim.config));
    modifier(config);
    const r = await primesApi("primes_save", { code: PRO_PASSWORD, config });
    if (!r || !r.ok) throw new Error((r && r.error) || "Enregistrement impossible");
    prim.config = Object.assign(PRIMES_DEFAUT(), r.config);
    primesEcrire(PRIMES_CACHE_KEY, { config: prim.config, snaps: prim.snaps });
    return true;
  } catch (e) {
    alert("⚠️ " + (e.message === "réseau" || e.message === "délai dépassé" ? "Pas de connexion à Google Sheets. Réessaie." : e.message));
    return false;
  } finally { prim.occupe = false; primesRendreSiVisible(); }
}

const primesRefVentes = () => (sales || []).reduce((m, s) => { const d = new Date(s.date); const k = isNaN(d.getTime()) ? "" : d.toISOString(); return k > m ? k : m; }, "");
// envoi des chiffres du mois (pour les liens de suivi) : seulement s'ils ont changé
let primesEnvoiEnCours = false;
async function primesPousser(forcerMois) {
  if (primesEnvoiEnCours || prim.serveur === "absent" || !primesVentesPretes()) return;
  primesEnvoiEnCours = true;
  try {
    const courant = primesMoisCourant();
    const liste = [courant, primesMoisAvant(courant)];
    if (forcerMois && !liste.includes(forcerMois)) liste.push(forcerMois);
    const dejaEnvoye = primesLire(PRIMES_ENVOI_KEY, {});
    for (const mois of liste) {
      const loc = primesChiffresLocaux(mois);
      const valeurs = {};
      Object.keys(loc).forEach((k) => { if (loc[k] !== null) valeurs[k] = loc[k]; });
      const sig = JSON.stringify(valeurs);
      if (dejaEnvoye[mois] === sig && mois !== forcerMois) continue;
      // ref = vente la plus récente connue : un appareil en retard (pas encore rechargé) n'écrase pas des chiffres plus récents
      const r = await primesApi("primes_maj", { code: PRO_PASSWORD, mois, valeurs, ref: primesRefVentes() });
      if (r && r.ok) {
        dejaEnvoye[mois] = sig;
        prim.snaps[mois] = Object.assign({}, prim.snaps[mois] || {}, valeurs, { at: new Date().toISOString() });
      } else if (r && /unknown action/i.test(r.error || "")) { prim.serveur = "absent"; break; }
    }
    Object.keys(dejaEnvoye).sort().reverse().slice(4).forEach((k) => delete dejaEnvoye[k]);
    primesEcrire(PRIMES_ENVOI_KEY, dejaEnvoye);
  } catch (e) { /* pas d'internet : on réessaie à la prochaine minute */ }
  finally { primesEnvoiEnCours = false; }
}

// ---------- personnes et liens ----------
function primesJeton() {
  const a = new Uint8Array(18);
  (window.crypto || window.msCrypto).getRandomValues(a);
  const alpha = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  return [...a].map((x) => alpha[x % alpha.length]).join("");
}
const primesLien = (p) => new URL("suivi-primes.html?t=" + encodeURIComponent(p.token), window.location.href).href.split("#")[0];

function primesNomsConnus() {
  const S = new Set();
  try { (acces.liste || []).forEach((p) => p.nom && S.add(p.nom)); } catch (e) {}
  try { (rh.employes || []).filter((e) => !e.sortie).forEach((e) => e.nom && S.add(e.nom)); } catch (e) {}
  prim.config.personnes.forEach((p) => S.delete(p.nom));
  return [...S].sort((a, b) => a.localeCompare(b, "fr"));
}

async function primesAjouterPersonne() {
  const el = document.getElementById("primes-new-nom");
  const nom = (el ? el.value : "").replace(/\s+/g, " ").trim();
  if (!nom) return alert("Indique le nom de la personne.");
  if (prim.config.personnes.some((p) => primesCle(p.nom) === primesCle(nom))) return alert(`${nom} est déjà dans la liste.`);
  const p = { id: "P" + Date.now().toString(36).toUpperCase(), nom, token: primesJeton() };
  if (await primesSauver((c) => { c.personnes.push(p); })) {
    if (el) el.value = "";
    primesRendre();
  }
}
async function primesNouveauLien(id) {
  const p = primesPersonne(id);
  if (!p || !confirm(`Créer un nouveau lien pour ${p.nom} ?\n\nL'ancien lien ne marchera plus : il faudra lui envoyer le nouveau.`)) return;
  const jeton = primesJeton();
  if (await primesSauver((c) => { const x = c.personnes.find((y) => y.id === id); if (x) x.token = jeton; })) alert(`✅ Nouveau lien créé pour ${p.nom}. Envoie-le-lui (bouton 💬 ou 📋).`);
}
async function primesRetirerPersonne(id) {
  const p = primesPersonne(id);
  if (!p) return;
  const ses = PRIMES_TYPES.filter((k) => prim.config.attrib[k] === id).map((k) => PRIMES_INFOS[k].label);
  const ok = typeof requirePassword === "function"
    ? await requirePassword({ title: "🔒 Retirer une personne", message: `Retirer ${primesEsc(p.nom)} des primes ?${ses.length ? `<br><small>${primesEsc(ses.join(", "))} n'aura plus de bénéficiaire.</small>` : ""}<br><small>Son lien de suivi ne marchera plus.</small>`, confirmLabel: "Retirer" })
    : confirm(`Retirer ${p.nom} ?`);
  if (!ok) return;
  await primesSauver((c) => {
    c.personnes = c.personnes.filter((x) => x.id !== id);
    PRIMES_TYPES.forEach((k) => { if (c.attrib[k] === id) c.attrib[k] = ""; });
  });
}
async function primesAttribuer(type, id) {
  await primesSauver((c) => { c.attrib[type] = id || ""; });
}
function primesCopierLien(id) {
  const p = primesPersonne(id);
  if (!p) return;
  const lien = primesLien(p);
  const fini = () => alert(`✅ Lien de ${p.nom} copié :\n${lien}`);
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(lien).then(fini).catch(() => prompt("Copie ce lien :", lien));
  else prompt("Copie ce lien :", lien);
}
function primesEnvoyerLien(id) {
  const p = primesPersonne(id);
  if (!p) return;
  const mes = PRIMES_TYPES.filter((k) => prim.config.attrib[k] === id).map((k) => PRIMES_INFOS[k].label.toLowerCase());
  const prenom = p.nom.split(" ")[0];
  const texte = `Bonjour ${prenom} 👋🏽\n\nVoici ton lien personnel pour suivre ${mes.length ? "ta " + mes.join(" et ta ") : "tes primes"} en direct chez BSK 🎯\n${primesLien(p)}\n\nGarde-le pour toi : il ne montre que tes primes. 🧡`;
  // (lien direct api.whatsapp.com : le lien court wa.me abîme certains émojis)
  window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(texte)}`, "_blank");
}

// ---------- paiements ----------
async function primesMarquerPayee(mois, type) {
  const c = primesCalc(mois)[type];
  if (!c.personne) return alert("Choisis d'abord qui touche cette prime.");
  if (!confirm(`${PRIMES_INFOS[type].label} de ${primesNomMois(mois)} : ${fmt(c.prime)} F pour ${c.personne.nom}.\n\nNoter cette prime comme payée ?${mois === primesMoisCourant() ? "\n\n⚠️ Le mois n'est pas fini : la prime peut encore augmenter." : ""}`)) return;
  await primesPousser(mois); // chiffres définitifs envoyés pour le lien de suivi
  await primesSauver((cfg) => { cfg.payes[mois + ":" + type] = { montant: c.prime, date: new Date().toISOString() }; });
}
async function primesAnnulerPayee(mois, type) {
  if (!confirm("Annuler le paiement noté pour cette prime ?")) return;
  await primesSauver((cfg) => { delete cfg.payes[mois + ":" + type]; });
}
async function primesSauverRegles() {
  const val = (id) => Math.max(0, Math.round(Number(document.getElementById(id)?.value) || 0));
  const regles = {};
  for (const k of PRIMES_TYPES) {
    regles[k] = { pas: val(`primes-r-${k}-pas`), montant: val(`primes-r-${k}-montant`), seuil: val(`primes-r-${k}-seuil`) };
    if (regles[k].pas < 1000) return alert(`${PRIMES_INFOS[k].label} : la tranche doit être d'au moins 1 000 F.`);
  }
  if (await primesSauver((c) => { c.regles = regles; })) alert("✅ Règles enregistrées.");
}

// =====================================================================
// Écran Pro → 🎯 Primes
// =====================================================================
function primesRendreSiVisible() {
  const v = document.getElementById("view-primes");
  if (v && !v.classList.contains("hidden") && typeof isProUnlocked === "function" && isProUnlocked()) primesRendre();
}

function primesCarte(mois, k, c) {
  const I = PRIMES_INFOS[k], x = c[k], r = x.regle;
  const pr = x.ca === null ? null : primesProgression(r, x.ca);
  const opts = `<option value="">— Personne —</option>` + prim.config.personnes.map((p) => `<option value="${primesEsc(p.id)}" ${x.personne && x.personne.id === p.id ? "selected" : ""}>${primesEsc(p.nom)}</option>`).join("");
  const regleTxt = `${fmt(r.montant)} F tous les ${fmt(r.pas)} F${Number(r.seuil) ? ` au-dessus de ${fmt(r.seuil)} F` : ""}`;
  return `<div class="primes-carte">
    <div class="primes-tete"><h4>${I.ico} ${I.label}</h4><span class="help-text">${primesEsc(regleTxt)}</span></div>
    <label class="primes-qui">Qui la touche ?
      <select onchange="primesAttribuer('${k}', this.value)" ${prim.config.personnes.length ? "" : "disabled"}>${opts}</select></label>
    ${!prim.config.personnes.length ? `<p class="help-text" style="margin:2px 0;">Ajoute d'abord une personne plus bas.</p>` : ""}
    <div class="primes-chiffres">
      <div><small>${primesEsc(I.quoi)}</small><strong>${x.ca === null ? "⏳" : fmt(x.ca) + " F"}</strong></div>
      <div><small>Prime</small><strong class="primes-montant">${fmt(x.prime)} F</strong></div>
    </div>
    ${pr ? `<div class="primes-barre"><div style="width:${pr.pct}%"></div></div>
      <p class="help-text" style="margin:4px 0;">${pr.avantSeuil
        ? `${fmt(x.ca)} / ${fmt(r.seuil)} F : la prime démarre au-dessus de ${fmt(r.seuil)} F (encore <strong>${fmt(pr.reste)} F</strong> pour les premiers ${fmt(r.montant)} F).`
        : `Encore <strong>${fmt(pr.reste)} F</strong> pour ${fmt(r.montant)} F de plus.`}</p>` : ""}
    ${k === "live" && c.liveAttente ? `<p class="help-text" style="margin:2px 0;">📦 + ${fmt(c.liveAttente)} F de commandes du live à livrer (comptées une fois livrées).</p>` : ""}
    <div class="primes-paye">${x.paye
      ? `<span class="badge pos">✅ Payée ${fmt(x.paye.montant)} F le ${primesEsc(new Date(x.paye.date).toLocaleDateString("fr-FR"))}</span>${x.paye.montant !== x.prime ? `<small class="text-neg"> (prime actuelle : ${fmt(x.prime)} F)</small>` : ""}
         <button class="link-btn" onclick="primesAnnulerPayee('${mois}','${k}')">annuler</button>`
      : x.prime > 0 ? `<button class="secondary-btn small-btn" onclick="primesMarquerPayee('${mois}','${k}')">✅ Noter comme payée</button>` : `<span class="help-text">Pas encore de prime ce mois-ci.</span>`}</div>
  </div>`;
}

function primesRendre() {
  const box = document.getElementById("primes-content");
  if (!box || (typeof isProUnlocked === "function" && !isProUnlocked())) return;
  if (box.contains(document.activeElement) && /INPUT/.test(document.activeElement.tagName) && box.dataset.rendu) return; // ne pas couper une saisie
  box.dataset.rendu = "1";
  if (!prim.mois) prim.mois = primesMoisCourant();
  const mois = prim.mois;
  const c = primesCalc(mois);
  const total = PRIMES_TYPES.reduce((t, k) => t + c[k].prime, 0);
  const statut = prim.serveur === "absent"
    ? `<p class="pro-error">⚠️ Le script Google (Code.gs) n'a pas encore les primes : remplace Code.gs puis « Gérer les déploiements → ✏️ → Nouvelle version ».</p>`
    : prim.serveur === "offline" ? `<p class="pro-error">📴 Pas de connexion à Google Sheets : dernière copie de cet appareil.</p>` : "";
  const histo = [0, 1, 2, 3, 4, 5].map((i) => primesMoisAvant(primesMoisCourant(), i));
  const noms = primesNomsConnus();
  const snap = prim.snaps[primesMoisCourant()];

  box.innerHTML = `${statut}
    <div class="dashboard-filters">
      <div>
        <label>Mois : <input type="month" value="${mois}" onchange="if(this.value){prim.mois=this.value;primesRendre();}" /></label>
        <button class="secondary-btn" onclick="prim.mois=primesMoisCourant();primesRendre()">Ce mois</button>
        <button class="secondary-btn" onclick="lockPro()">🔒 Verrouiller</button>
      </div>
    </div>
    <h3>🎯 Primes de ${primesEsc(primesNomMois(mois))} : <span class="text-pos">${fmt(total)} F</span></h3>
    ${!primesVentesPretes() ? `<p class="help-text">⏳ Chargement des ventes…</p>` : ""}
    <div class="primes-grille">${PRIMES_TYPES.map((k) => primesCarte(mois, k, c)).join("")}</div>
    <p class="help-text">Les primes repartent de zéro chaque mois. Seules les ventes encaissées comptent.
      ${snap && snap.at ? `Liens de suivi mis à jour à ${primesEsc(new Date(snap.at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }))}.` : ""}</p>

    <div class="payment-section" style="margin-top:14px;">
      <h3 style="margin-top:0;">🔗 Personnes et liens de suivi</h3>
      <p class="help-text" style="margin-top:0;">Chaque personne a son <strong>lien personnel</strong> : elle y voit seulement ses primes, en direct (ventes, prime, ce qui manque pour la suivante). Aucune action possible sur la caisse.</p>
      ${prim.config.personnes.length ? prim.config.personnes.map((p) => {
        const ses = PRIMES_TYPES.filter((k) => prim.config.attrib[k] === p.id);
        return `<div class="primes-personne">
          <div><strong>👤 ${primesEsc(p.nom)}</strong><br><small class="help-text">${ses.length ? ses.map((k) => PRIMES_INFOS[k].ico + " " + PRIMES_INFOS[k].label).join(" • ") : "aucune prime attribuée"}</small>
            <input type="text" readonly class="primes-lien" value="${primesEsc(primesLien(p))}" onclick="this.select()" /></div>
          <div class="primes-actions">
            <button class="primary-btn small-btn" onclick="primesEnvoyerLien('${primesEsc(p.id)}')">💬 Envoyer</button>
            <button class="secondary-btn small-btn" onclick="primesCopierLien('${primesEsc(p.id)}')">📋 Copier</button>
            <button class="secondary-btn small-btn" onclick="primesNouveauLien('${primesEsc(p.id)}')">🔄 Nouveau lien</button>
            <button class="small-btn del-row" onclick="primesRetirerPersonne('${primesEsc(p.id)}')">🗑️</button>
          </div></div>`;
      }).join("") : `<div class="task-empty">Aucune personne pour l'instant.</div>`}
      <div class="primes-ajout">
        <input type="text" id="primes-new-nom" list="primes-dl-noms" placeholder="Nom de la personne (ex : Awa)" autocomplete="off" />
        <datalist id="primes-dl-noms">${noms.map((n) => `<option value="${primesEsc(n)}">`).join("")}</datalist>
        <button class="primary-btn" style="margin-top:0;" onclick="primesAjouterPersonne()">➕ Ajouter</button>
      </div>
      <p class="help-text">Pour couper l'accès d'une personne : « 🔄 Nouveau lien » (l'ancien ne marche plus) ou 🗑️.</p>
    </div>

    <div class="payment-section" style="margin-top:14px;">
      <h3 style="margin-top:0;">📅 6 derniers mois</h3>
      <div class="table-wrapper"><table>
        <thead><tr><th>Mois</th>${PRIMES_TYPES.map((k) => `<th>${PRIMES_INFOS[k].ico} ${PRIMES_INFOS[k].label.replace("Prime ", "")}</th>`).join("")}<th>Total</th></tr></thead>
        <tbody>${histo.map((m) => {
          const h = primesCalc(m);
          return `<tr><td><a href="#" onclick="event.preventDefault();prim.mois='${m}';primesRendre();window.scrollTo(0,0);">${primesEsc(primesNomMois(m))}</a></td>
            ${PRIMES_TYPES.map((k) => `<td data-label="${PRIMES_INFOS[k].label}"><strong>${fmt(h[k].prime)} F</strong>${h[k].paye ? " ✅" : ""}<br><small class="help-text">${h[k].ca === null ? "—" : fmt(h[k].ca) + " F"}</small></td>`).join("")}
            <td><strong>${fmt(PRIMES_TYPES.reduce((t, k) => t + h[k].prime, 0))} F</strong></td></tr>`;
        }).join("")}</tbody>
      </table></div>
      <p class="help-text">✅ = noté comme payé. Sous chaque prime : le chiffre qui compte.</p>
    </div>

    <details class="payment-section" style="margin-top:14px;">
      <summary style="cursor:pointer;font-weight:600;">⚙️ Règles des primes</summary>
      ${PRIMES_TYPES.map((k) => { const r = prim.config.regles[k]; return `<div style="margin-top:10px;"><strong>${PRIMES_INFOS[k].ico} ${PRIMES_INFOS[k].label}</strong>
        <p class="help-text" style="margin:2px 0;">${primesEsc(PRIMES_INFOS[k].aide)}</p>
        <div class="form-grid">
          <label>Prime (F)<input type="number" min="0" step="500" id="primes-r-${k}-montant" value="${r.montant}" inputmode="numeric" /></label>
          <label>Tous les … F de ventes<input type="number" min="1000" step="10000" id="primes-r-${k}-pas" value="${r.pas}" inputmode="numeric" /></label>
          <label>À partir de (seuil, F)<input type="number" min="0" step="100000" id="primes-r-${k}-seuil" value="${r.seuil}" inputmode="numeric" /></label>
        </div></div>`; }).join("")}
      <button class="primary-btn" onclick="primesSauverRegles()">💾 Enregistrer les règles</button>
    </details>`;
}

// ---------- branchements (sans toucher au reste de l'app) ----------
(function primesBrancher() {
  if (typeof PRO_SOUS_ONGLETS !== "undefined" && !PRO_SOUS_ONGLETS.some((o) => o.view === "primes")) {
    const i = PRO_SOUS_ONGLETS.findIndex((o) => o.view === "rh");
    PRO_SOUS_ONGLETS.splice(i >= 0 ? i : PRO_SOUS_ONGLETS.length, 0, { view: "primes", label: "🎯 Primes" });
  }
  if (typeof showView === "function") {
    const avant = showView;
    window.showView = function (viewName) {
      avant.apply(this, arguments);
      if (viewName === "primes" && typeof applyViewLock === "function" && applyViewLock("primes")) {
        delete document.getElementById("primes-content")?.dataset.rendu;
        primesRendre();
        primesCharger();
      }
    };
  }
  if (typeof lockPro === "function") {
    const avantLock = lockPro;
    window.lockPro = function () { avantLock.apply(this, arguments); if (typeof applyViewLock === "function") applyViewLock("primes"); };
  }
  // après chaque vente : chiffres envoyés (liens de suivi en direct)
  if (typeof confirmSale === "function") {
    const avantVente = confirmSale;
    window.confirmSale = function () {
      const r = avantVente.apply(this, arguments);
      setTimeout(() => { primesPousser(); primesRendreSiVisible(); }, 1500);
      return r;
    };
  }
})();

(function primesStyles() {
  const st = document.createElement("style");
  st.textContent = `
    .primes-grille { display: grid; grid-template-columns: repeat(auto-fit, minmax(250px, 1fr)); gap: 12px; }
    .primes-carte { border: 1px solid #e5e7eb; border-radius: 14px; padding: 12px; background: #fff; }
    .primes-tete h4 { margin: 0 0 2px; font-size: 17px; }
    .primes-qui { display: block; margin: 8px 0; font-size: 13px; }
    .primes-qui select { width: 100%; padding: 8px; border-radius: 8px; border: 1px solid #d1d5db; margin-top: 3px; font-size: 15px; }
    .primes-chiffres { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 6px 0; }
    .primes-chiffres div { background: #f9fafb; border-radius: 10px; padding: 8px; }
    .primes-chiffres small { display: block; color: #6b7280; font-size: 12px; }
    .primes-chiffres strong { font-size: 18px; }
    .primes-montant { color: #15803d; }
    .primes-barre { height: 12px; border-radius: 999px; background: #f3f4f6; overflow: hidden; border: 1px solid #e5e7eb; }
    .primes-barre div { height: 100%; background: linear-gradient(90deg, #f97316, #ec4899); }
    .primes-paye { margin-top: 6px; }
    .primes-personne { border: 1px solid #e5e7eb; border-radius: 10px; padding: 10px 12px; margin-bottom: 8px; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; align-items: center; }
    .primes-personne > div:first-child { flex: 1 1 260px; min-width: 0; }
    .primes-lien { width: 100%; margin-top: 6px; font-size: 12px; padding: 6px 8px; border-radius: 8px; border: 1px solid #e5e7eb; background: #f9fafb; box-sizing: border-box; }
    .primes-actions { display: flex; flex-wrap: wrap; gap: 6px; }
    .primes-ajout { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 8px; }
    .primes-ajout input { flex: 1; min-width: 200px; padding: 10px 12px; border-radius: 10px; border: 1px solid #d1d5db; font-size: 15px; }
    .stand-caisse { display: flex; gap: 8px; align-items: flex-start; cursor: pointer; }
  `;
  document.head.appendChild(st);
})();

// ---------- démarrage ----------
(function primesDemarrer() {
  const c = primesLire(PRIMES_CACHE_KEY, null);
  if (c && c.config) { prim.config = Object.assign(PRIMES_DEFAUT(), c.config); prim.snaps = c.snaps || {}; }
  setTimeout(() => primesCharger().then(() => primesPousser()), 4000);
  // toutes les minutes : chiffres envoyés s'ils ont changé (ventes d'autres appareils, commandes livrées…)
  setInterval(() => { if (!document.hidden) { primesPousser(); primesRendreSiVisible(); } }, 60000);
})();
