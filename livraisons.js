// =====================================================================
// ================== LIVRAISONS (commandes à livrer) ==================
// =====================================================================
// Les commandes sont gardées dans le même Google Sheets que la caisse
// (feuilles « Livraisons », « Livreurs », « Livraisons_Journal », actions « liv_… » du Code.gs).
// Tout le reste vient de la caisse :
//   • clients  → même liste que l'onglet Clients (un nouveau client est créé ici s'il n'existe pas)
//   • produits → même catalogue et même stock que la caisse
//   • quand une commande passe en « Livrée » :
//       1) une VENTE est enregistrée (ventes du jour, CA, client, Pro, Bilan)
//       2) le STOCK est diminué
//       3) le paiement du livreur est ajouté aux FRAIS (Transport / livraison), payé avec la CAISSE
const LIV_URL = SHEET_URL; // même script Google que la caisse

const LIV_SOURCES = ["Live", "Instagram", "WhatsApp", "Appel", "Autre"];
const LIV_SOURCE_ICONS = { Live: "🎥", Instagram: "📸", WhatsApp: "💬", Appel: "📞", Autre: "✳️" };
const LIV_STATUTS = ["En attente", "Assignée", "En route", "Livrée", "Annulée", "Retournée"];
const LIV_ACTIFS = ["En attente", "Assignée", "En route"];
const LIV_CLS = { "En attente": "attente", "Assignée": "assignee", "En route": "route", "Livrée": "livree", "Annulée": "annulee", "Retournée": "annulee" };
// libellés enregistrés dans la base Livraisons → mode de paiement de la caisse
const LIV_PAIEMENTS = [
  { label: "Espèces à la livraison", method: "cash" },
  { label: "Wave", method: "wave" },
  { label: "Orange Money", method: "orange" },
  { label: "Déjà payé en boutique", method: null } // vente déjà passée en caisse : pas de 2e vente
];
const LIV_CACHE_KEY = "bsk_livraisons_cache";

const liv = {
  commandes: [],
  livreurs: [],
  vue: "liste",          // liste | form | livreurs | bilan
  filtre: "Actives",
  periode: "day",
  source: "",
  liveId: "",            // live TikTok de la commande (source « Live »)
  coutModifie: false,    // « payé au livreur » modifié à la main ?
  chargement: false,
  statut: "loading"      // loading | ok | offline
};

// ---------- Connexion à la base Livraisons (JSONP, comme le reste de l'app) ----------
function livApi(action, payload) {
  return new Promise((resolve, reject) => {
    const cb = "onLiv_" + action + "_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
    const script = document.createElement("script");
    let fini = false;
    const finir = (fn, val) => {
      if (fini) return;
      fini = true;
      clearTimeout(timer);
      delete window[cb];
      script.remove();
      fn(val);
    };
    const timer = setTimeout(() => finir(reject, new Error("Google Sheets ne répond pas (internet ?)")), 25000);
    window[cb] = (res) => {
      if (res && res.ok) finir(resolve, res.data);
      else if (res && /unknown action/.test(res.error || "")) finir(reject, new Error("Le script Google de la caisse n'a pas encore la partie Livraisons : colle le nouveau Code.gs puis « Nouvelle version »."));
      else finir(reject, new Error((res && res.error) || "Réponse invalide"));
    };
    script.onerror = () => finir(reject, new Error("Google Sheets injoignable. Vérifie internet et que le script de la caisse est déployé en « Nouvelle version »."));
    let url = `${LIV_URL}?action=liv_${encodeURIComponent(action)}&callback=${cb}`;
    if (payload) url += `&payload=${encodeURIComponent(JSON.stringify(payload))}`;
    script.src = url;
    document.body.appendChild(script);
  });
}

function livLireCache() {
  try {
    const c = JSON.parse(localStorage.getItem(LIV_CACHE_KEY) || "null");
    if (c && Array.isArray(c.commandes)) { liv.commandes = c.commandes; liv.livreurs = c.livreurs || []; }
  } catch (e) {}
}
function livEcrireCache() {
  try { localStorage.setItem(LIV_CACHE_KEY, JSON.stringify({ commandes: liv.commandes, livreurs: liv.livreurs })); } catch (e) {}
}

async function livCharger(silencieux) {
  if (liv.chargement) return;
  liv.chargement = true;
  livMajEtat("⏳ Mise à jour…");
  try {
    const d = await livApi("getAll");
    liv.commandes = d.commandes || [];
    liv.livreurs = d.livreurs || [];
    liv.statut = "ok";
    livEcrireCache();
  } catch (e) {
    liv.statut = "offline";
    if (!silencieux) alert("⚠️ " + e.message);
  } finally {
    liv.chargement = false;
    livRendre();
    // adresses de livraison affichées dans l'onglet Clients
    if (!document.getElementById("view-clients")?.classList.contains("hidden")) renderClientsTable();
  }
}

function livMajEtat(txt) {
  const el = document.getElementById("liv-etat");
  if (!el) return;
  if (txt) { el.innerHTML = txt; return; }
  el.innerHTML = liv.statut === "ok" ? `<span class="text-pos">☁️ À jour</span>`
    : liv.statut === "offline" ? `<span class="text-neg">⚠️ Hors ligne : dernières données gardées sur cet appareil</span>` : "⏳";
}

// ---------- Utilitaires ----------
const livJs = (s) => proEscape(JSON.stringify(String(s ?? "")));
const livTel9 = (t) => { const d = String(t || "").replace(/\D/g, ""); return d.length > 9 ? d.slice(-9) : d; };
const livWa = (t) => { const d = String(t || "").replace(/\D/g, ""); return d ? (d.length <= 9 ? "221" + d : d) : ""; };
const livProduits = (c) => { try { return JSON.parse(c["Produits"] || "[]"); } catch (e) { return []; } };
const livMethod = (label) => (LIV_PAIEMENTS.find((p) => p.label === label) || LIV_PAIEMENTS[0]).method;
const livParId = (id) => liv.commandes.find((c) => c["ID"] === id);
// Qui paie la livraison :
//  « client »   = le client paie tout au livreur (hors caisse) → Frais livraison = prix, Coût livreur = 0
//  « partage »  = le client paie sa part au livreur (hors caisse), la boutique paie le reste (caisse → Frais)
//                 → Frais livraison = part client, Coût livreur = part boutique
//  « boutique » = livraison offerte : la boutique paie le livreur (caisse → Frais) → Frais livraison = 0
//                 (anciennes commandes « boutique » : le client payait la livraison à la boutique, Frais livraison > 0)
const livPayeur = (c) => (["client", "partage"].includes(c["Livreur payé par"]) ? c["Livreur payé par"] : "boutique");
const livCout = (c) => (c["Coût livreur"] === "" || c["Coût livreur"] == null ? Number(c["Frais livraison"]) || 0 : Number(c["Coût livreur"]) || 0);
// Résumé de la livraison en une phrase
function livInfoLivraison(c) {
  const F = Number(c["Frais livraison"]) || 0;
  const C = livCout(c);
  const p = livPayeur(c);
  if (p === "client") return F > 0 ? `livraison ${fmt(F)} F payée au livreur par le client` : "sans frais de livraison";
  if (p === "partage") return `livraison partagée : client ${fmt(F)} F + boutique ${fmt(C)} F`;
  if (F > 0) return `dont livraison ${fmt(F)} F • livreur ${fmt(C)} F payé par la boutique`;
  return C > 0 ? `livraison offerte : ${fmt(C)} F payés par la boutique` : "sans frais de livraison";
}
// ce que la boutique encaisse (sans les frais si le client paie le livreur)
const livMontantBoutique = (c) => livPayeur(c) !== "boutique" ? Number(c["Sous-total"]) || 0 : Number(c["Total"]) || 0;

function livNav(vue) {
  liv.vue = vue;
  // « + Nouvelle » pendant une modification : on repart d'un formulaire vide
  if (vue === "form" && document.getElementById("liv-id").value) livViderForm();
  livRendre();
}

// ---------- Affichage général ----------
function renderLivraisonsView() {
  livRendre();
  livCharger(true);
}

function livRendre() {
  livMajEtat();
  livMajBadge();
  const view = document.getElementById("view-livraisons");
  if (!view) return;
  document.querySelectorAll(".liv-sub-btn").forEach((b) => b.classList.toggle("active", b.dataset.vue === liv.vue));
  ["liste", "form", "livreurs", "bilan"].forEach((v) =>
    document.getElementById("liv-" + v)?.classList.toggle("hidden", liv.vue !== v));
  if (liv.vue === "liste") livRendreListe();
  if (liv.vue === "form") livRemplirListesForm();
  if (liv.vue === "livreurs") livRendreLivreurs();
  if (liv.vue === "bilan") livRendreBilan();
}

function livMajBadge() {
  const btn = document.querySelector(`nav button[onclick="showView('livraisons')"]`);
  if (!btn) return;
  const n = liv.commandes.filter((c) => LIV_ACTIFS.includes(c["Statut"])).length;
  btn.innerHTML = "Livraisons 🛵" + (n > 0 ? ` <span class="nav-badge">${n}</span>` : "");
}

// ---------- Liste des commandes ----------
function livRendreListe() {
  const seg = ["Actives", ...LIV_STATUTS, "Toutes"];
  const compte = (s) => liv.commandes.filter((c) =>
    s === "Toutes" || (s === "Actives" ? LIV_ACTIFS.includes(c["Statut"]) : c["Statut"] === s)).length;
  document.getElementById("liv-seg").innerHTML = seg.map((s) =>
    `<button class="secondary-btn small-btn ${s === liv.filtre ? "active" : ""}" onclick="liv.filtre=${livJs(s)};livRendreListe()">${s} (${compte(s)})</button>`).join("");

  const q = (document.getElementById("liv-rech").value || "").trim().toLowerCase();
  const fl = document.getElementById("liv-f-livreur").value;
  const fs = document.getElementById("liv-f-source").value;
  // ✅ filtre date (création, livraison prévue ou date de livraison)
  const fdType = document.getElementById("liv-f-datetype")?.value || "cree";
  const fdDu = document.getElementById("liv-f-du")?.value || "";
  const fdAu = document.getElementById("liv-f-au")?.value || "";
  document.getElementById("liv-f-date-effacer")?.classList.toggle("hidden", !fdDu && !fdAu);
  livRemplirSelectLivreurs(document.getElementById("liv-f-livreur"), "Tous les livreurs", true);
  livRemplirSelectSources(document.getElementById("liv-f-source"), "Toutes sources");

  const L = liv.commandes.filter((c) => {
    if (liv.filtre === "Actives" && !LIV_ACTIFS.includes(c["Statut"])) return false;
    if (!["Actives", "Toutes"].includes(liv.filtre) && c["Statut"] !== liv.filtre) return false;
    if (fl === "__aucun" && c["Livreur"]) return false;
    if (fl && fl !== "__aucun" && c["Livreur"] !== fl) return false;
    if (fs && c["Source"] !== fs) return false;
    if (fdDu || fdAu) {
      const j = livDateDe(c, fdType);
      if (!j) return false;
      if (fdDu && j < fdDu) return false;
      if (fdAu && j > fdAu) return false;
    }
    if (q && ![c["ID"], c["Client"], c["Téléphone"], c["Adresse"], c["Repère"]].join(" ").toLowerCase().includes(q)) return false;
    return true;
  }).sort((a, b) => String(b["Créée le"]).localeCompare(String(a["Créée le"])));

  const box = document.getElementById("liv-liste-cmd");
  // ✅ commandes livrées dont la vente manque : signalées en haut, quel que soit le filtre
  const manquantes = liv.commandes.filter(livVenteManquante);
  const sansVenteBoutique = liv.commandes.filter(livPayeBoutiqueSansVente);
  const alerteBoutique = sansVenteBoutique.length
    ? `<div class="liv-alerte-vente">⚠️ <strong>${sansVenteBoutique.length} commande(s) marquée(s) « Déjà payé en boutique » sans vente en boutique</strong> : l'argent et le stock ne sont comptés nulle part. ${sansVenteBoutique.map((c) => proEscape(c["ID"]) + " (" + proEscape(c["Client"]) + ", " + fmt(Number(c["Sous-total"]) || 0) + " F)").join(", ")}.
        ${sansVenteBoutique.map((c) => `<button class="primary-btn small-btn" onclick="livCorrigerPayeBoutique(${livJs(c["ID"])})">🔧 Corriger ${proEscape(c["ID"])}</button>`).join(" ")}</div>`
    : "";
  const alerte = alerteBoutique + (manquantes.length
    ? `<div class="liv-alerte-vente">⚠️ <strong>${manquantes.length} commande(s) livrée(s) sans vente dans la caisse</strong> : ${manquantes.map((c) => proEscape(c["ID"]) + " (" + proEscape(c["Client"]) + ")").join(", ")}.
        ${manquantes.map((c) => `<button class="primary-btn small-btn" onclick="livReparerVente(${livJs(c["ID"])})">➕ ${proEscape(c["ID"])}</button>`).join(" ")}</div>`
    : "");
  if (!L.length) { box.innerHTML = alerte + `<div class="task-empty">Aucune commande ici${fdDu || fdAu ? " pour ces dates" : ""}.</div>`; return; }

  // ✅ résumé de la période choisie
  const resumeDate = (fdDu || fdAu) ? `<p class="help-text liv-resume-date">📅 ${L.length} commande(s) ${fdDu === fdAu ? "le " + fmtDateFr(fdDu) : (fdDu ? "du " + fmtDateFr(fdDu) : "") + (fdAu ? " au " + fmtDateFr(fdAu) : "")}
      • ${fmt(L.filter((c) => !["Annulée", "Retournée"].includes(c["Statut"])).reduce((t, c) => t + (Number(c["Sous-total"]) || 0), 0))} F de produits (hors annulées)
      • ${L.filter((c) => c["Statut"] === "Livrée").length} livrée(s)</p>` : "";
  box.innerHTML = alerte + resumeDate + L.map((c) => {
    const k = LIV_CLS[c["Statut"]] || "attente";
    const livree = c["Statut"] === "Livrée";
    const prods = livProduits(c).map((p) => `${p.qte} × ${proEscape(p.nom)}`).join(", ");
    const wa = livWa(c["Téléphone"]);
    const id = livJs(c["ID"]);
    const statuts = LIV_STATUTS.filter((s) => s !== "Livrée")
      .map((s) => `<option ${s === c["Statut"] ? "selected" : ""}>${s}</option>`).join("");
    const livs = `<option value="">— Livreur —</option>` + liv.livreurs.map((l) =>
      `<option ${l["Nom"] === c["Livreur"] ? "selected" : ""}>${proEscape(l["Nom"])}</option>`).join("");
    const caisse = livree && livVenteManquante(c)
      ? `<div class="liv-alerte-vente">⚠️ <strong>Livrée, mais la vente n'a pas été enregistrée dans la caisse</strong> (connexion coupée au moment de « Livrée » ?).
          <button class="primary-btn small-btn" onclick="livReparerVente(${id})">➕ Enregistrer la vente maintenant</button></div>`
      : livree
      ? `<div class="help-text">✅ Comptée en caisse${c["Vente caisse"] ? ` : ${fmt(livMontantBoutique(c))} F` : " (paiement déjà fait en boutique)"}${livPayeur(c) !== "client" && livCout(c) > 0 ? ` • livreur ${fmt(livCout(c))} F dans Frais` : ""}</div>`
      : "";
    return `
      <div class="liv-card liv-b-${k}">
        <div class="liv-top">
          <div>
            <div class="help-text" style="margin:0">${proEscape(c["ID"])} • créée ${proEscape(c["Créée le"])}${c["Livraison prévue"] ? " • prévue " + proEscape(c["Livraison prévue"]) : ""}</div>
            <div class="liv-nom">${proEscape(c["Client"])}</div>
            <div class="liv-mut">📞 ${proEscape(c["Téléphone"])} • 📍 ${proEscape(c["Adresse"] || "—")}${c["Repère"] ? " (" + proEscape(c["Repère"]) + ")" : ""}</div>
            <div class="liv-mut">🛍️ ${prods}</div>
            ${c["Note"] ? `<div class="liv-mut">📝 ${proEscape(c["Note"])}</div>` : ""}
          </div>
          <div class="liv-prix">${fmt(c["Total"])} FCFA
            <div class="liv-mut">${livInfoLivraison(c)}</div>
            <div style="margin-top:4px">
              <span class="badge liv-st-${k}">${proEscape(c["Statut"])}</span>
              <span class="badge ${c["Payé"] === "Oui" ? "pos" : "neg"}">${c["Payé"] === "Oui" ? "Payé" : "Non payé"}</span>
              ${c["Source"] ? `<span class="badge neutral">${LIV_SOURCE_ICONS[c["Source"]] || ""} ${proEscape(c["Live ID"] || c["Source"])}</span>` : ""}
            </div>
            <div class="liv-mut">${proEscape(c["Paiement"])}${c["Livreur"] ? " • 🛵 " + proEscape(c["Livreur"]) : ""}</div>
          </div>
        </div>
        ${caisse}
        <div class="liv-actions">
          ${!livree && c["Statut"] !== "En route" ? `<button class="secondary-btn small-btn" onclick="livStatut(${id},'En route')">🛵 En route</button>` : ""}
          ${!livree ? `<button class="primary-btn small-btn" onclick="livLivree(${id})">✅ Livrée</button>` : ""}
          ${!livree ? `<select onchange="livStatut(${id},this.value)">${statuts}</select>` : ""}
          ${!livree ? `<select onchange="livChangerLivreur(${id},this.value)">${livs}</select>` : ""}
          <button class="secondary-btn small-btn" onclick="livTicket(${id})">🧾 Ticket</button>
          ${livTombola(c) ? `<button class="secondary-btn small-btn" onclick="livImprimerTombola(${id})">🎟️ ${livTombola(c).numeros.map(tombolaNum).join(", ")}</button>` : ""}
          ${livTombolaPossible(c) ? `<button class="secondary-btn small-btn" onclick="livDonnerTombola(${id})">🎟️ Donner le ticket</button>` : ""}
          ${wa ? `<button class="secondary-btn small-btn" onclick="livWhatsappClient(${id})">💬 Client</button>` : ""}
          ${c["Livreur"] ? `<button class="secondary-btn small-btn" onclick="livEnvoyerLivreur(${id})">💬 Livreur</button>` : ""}
          ${!livree ? `<button class="secondary-btn small-btn" onclick="livModifier(${id})">✏️ Modifier</button>` : ""}
          <button class="small-btn del-row" onclick="livSupprimer(${id})">🗑️</button>
        </div>
      </div>`;
  }).join("");
}

function livRemplirSelectLivreurs(sel, premier, avecAucun) {
  if (!sel) return;
  const v = sel.value;
  sel.innerHTML = `<option value="">${premier}</option>` + (avecAucun ? `<option value="__aucun">Sans livreur</option>` : "") +
    liv.livreurs.map((l) => `<option>${proEscape(l["Nom"])}</option>`).join("");
  sel.value = v;
}
function livRemplirSelectSources(sel, premier) {
  if (!sel) return;
  const v = sel.value;
  sel.innerHTML = `<option value="">${premier}</option>` + LIV_SOURCES.map((s) => `<option>${s}</option>`).join("");
  sel.value = v;
}

// ---------- Actions sur une commande ----------
async function livStatut(id, statut) {
  const avant = livParId(id);
  const etaitAnnulee = avant && ["Annulée", "Retournée"].includes(avant["Statut"]);
  const tbAvant = avant && livTombola(avant);
  if (["Annulée", "Retournée"].includes(statut) && tbAvant &&
    !confirm(`Passer la commande ${id} en « ${statut} » ?\n\n🎟️ Son ticket de tombola (N° ${tbAvant.numeros.map(tombolaNum).join(", ")}) sera annulé : il ne participera plus au tirage.`)) return livRendre();
  try {
    await livApi("statut", { id, statut });
    // ✅ tombola : commande annulée → ticket annulé ; commande réactivée → ticket de nouveau valable
    if (typeof tombolaAnnulerVente === "function") {
      if (["Annulée", "Retournée"].includes(statut)) tombolaAnnulerVente(id);
      else if (etaitAnnulee) tombolaApresCommande({ ...avant, Statut: statut });
    }
    await livCharger(true);
  } catch (e) { alert("⚠️ " + e.message); livRendre(); }
}

async function livChangerLivreur(id, livreur) {
  try { await livApi("livreur", { id, livreur }); await livCharger(true); }
  catch (e) { alert("⚠️ " + e.message); }
}

async function livSupprimer(id) {
  const c = livParId(id);
  if (!c) return;
  const extra = c["Statut"] === "Livrée"
    ? "<br><small>⚠️ Déjà livrée : la vente et les frais restent dans la caisse. Supprime-les aussi dans Ventes / Frais si besoin.</small>" : "";
  if (!(await requireDeletePassword(`Supprimer la commande ${proEscape(id)} de ${proEscape(c["Client"])} ?${extra}`, true))) return;
  try {
    await livApi("supprimer", { id, code: DELETE_PASSWORD });
    if (typeof tombolaAnnulerVente === "function") tombolaAnnulerVente(id); // ✅ son ticket de tombola est annulé
    await livCharger(true);
  }
  catch (e) { alert("⚠️ " + e.message); }
}

// ✅ Vente de la caisse correspondant à une commande (pas encore envoyée)
function livConstruireVente(c, date = null) {
  const method = livMethod(c["Paiement"]);
  if (!method) return null; // payé en boutique : pas de nouvelle vente
  const payeur = livPayeur(c);
  const frais = payeur === "boutique" ? Number(c["Frais livraison"]) || 0 : 0;
  const items = livProduits(c).map((l) => {
    const p = products.find((x) => x.id === Number(l.productId)) || products.find((x) => proKey(x.name) === proKey(l.nom));
    return { productId: p ? p.id : 0, name: p ? p.name : l.nom, qty: Number(l.qte) || 0, price: Number(l.prix) || 0, lineTotal: (Number(l.prix) || 0) * (Number(l.qte) || 0) };
  });
  if (frais > 0) items.push({ productId: 0, name: "Frais de livraison", qty: 1, price: frais, lineTotal: frais });
  const remise = Math.min(livRemise(c), items.reduce((s, i) => s + i.lineTotal, 0));
  const total = items.reduce((s, i) => s + i.lineTotal, 0) - remise; // ✅ remise des règles de Pro
  return {
    id: Date.now(),
    date: date || new Date().toISOString(),
    total,
    items,
    paymentMethod: method,
    promoDiscount: remise, manualDiscount: 0, birthdayDiscount: 0, discountAmount: remise,
    baseTotal: total + remise,
    discountReason: `Livraison ${c["ID"]}`,
    clientId: c["ID client"] || "",
    clientName: c["Client"] || "",
    clientPhone: c["Téléphone"] || "",
    wholesale: false,
    liveId: c["Live ID"] || "", // ✅ vente comptée dans le live où la commande a été prise
    source: c["Source"] || ""   // ✅ 01/01 : source de la commande (Pro → 🧭 Sources)
  };
}

// ✅ Livrée (ou vente rattrapée) : vente + statut enregistrés EN UNE SEULE FOIS dans Google Sheets.
// Si Google Sheets ne répond pas : rien n'est fait, message clair, on peut recommencer sans risque.
// Ensuite seulement : stock, vente affichée dans la caisse, frais du livreur.
async function livFinaliser(c, { date = null, stock = true } = {}) {
  const id = c["ID"];
  const sale = livConstruireVente(c, date);
  let r;
  try {
    r = await livApi("livrer", c.__paiementCorrige ? { id, sale, paiement: c["Paiement"] } : { id, sale });
  } catch (e) {
    if (/Action inconnue/i.test(e.message)) {
      alert("⚠️ Le script Google (Code.gs) n'est pas à jour : remplace-le puis « Nouvelle version ». Rien n'a été enregistré.");
    } else {
      alert("⚠️ Rien n'a été enregistré (" + e.message + ").\n\nVérifie internet puis appuie de nouveau sur le bouton : il n'y aura pas de doublon.");
    }
    return null;
  }

  let venteAjoutee = false, expense = null;
  if (sale && !r.venteDeja) {
    // stock
    if (stock) {
      livProduits(c).forEach((l) => {
        const p = products.find((x) => x.id === Number(l.productId)) || products.find((x) => proKey(x.name) === proKey(l.nom));
        if (p && !isServiceProduct(p)) p.stock = Math.max(0, (Number(p.stock) || 0) - (Number(l.qte) || 0));
      });
      saveProducts(products);
      sendStockToSheet(products);
    }
    // vente affichée tout de suite (déjà enregistrée dans Sheets par le serveur)
    sales.push(sale);
    if (typeof venteFile !== "undefined") venteFile.recentes.push({ sale, at: Date.now() });
    lastTicketSale = sale;
    venteAjoutee = true;
  }


  // frais du livreur (part de la boutique), une seule fois
  const payeur = livPayeur(c);
  const cout = payeur === "client" ? 0 : livCout(c);
  if (cout > 0 && !c["Dépense caisse"] && !r.etaitLivree) {
    expense = createExpense({
      category: "Transport / livraison",
      motif: `Livraison ${id} – ${c["Client"]}${c["Livreur"] ? " (" + c["Livreur"] + ")" : ""}${payeur === "partage" ? " – part boutique" : ""}`,
      amount: cout,
      source: "caisse"
    });
    try { await livApi("lier", { id, depense: expense.id }); } catch (e) { console.warn("Lien dépense non enregistré :", e); }
  }
  return { r, sale, venteAjoutee, expense };
}

// ✅ 02/12 : commande « Livrée » dans Google Sheets, mais sans vente en caisse
// (l'app a été coupée entre « Livrée » et l'enregistrement de la vente : connexion, page fermée…)
function livVenteManquante(c) {
  if (!c || c["Statut"] !== "Livrée") return false;
  if (!window.ventesChargees) return false;                         // ventes pas encore chargées
  if (!livMethod(c["Paiement"])) return false;                      // payé en boutique : pas de vente normale
  if (String(c["Livrée le"] || "").slice(0, 10) < "2026-11-23") return false; // avant l'intégration à la caisse
  return !(sales || []).some((s) => String(s.discountReason || "") === `Livraison ${c["ID"]}`);
}

// ✅ 04/12 : commande « Déjà payé en boutique » alors qu'AUCUNE vente en boutique n'existe pour ce client
// (l'argent et le stock ne sont alors comptés nulle part)
const LIV_BOUTIQUE_OK_KEY = "bsk_liv_paye_boutique_ok"; // commandes vérifiées à la main (« la vente existe »)
function livVenteBoutiqueTrouvee(c) {
  const k = clientPhoneKey(c["Téléphone"]);
  const idClient = String(c["ID client"] || "");
  const j0 = String(c["Créée le"] || "").slice(0, 10);
  const j1 = String(c["Livrée le"] || c["Créée le"] || "").slice(0, 10);
  const avant = (() => { const d = new Date(j0 + "T12:00:00"); d.setDate(d.getDate() - 3); return toLocalDateStr(d); })();
  const montant = Number(c["Sous-total"]) || 0;
  return (sales || []).some((s) => {
    const r = String(s.discountReason || "");
    if (r === `Livraison ${c["ID"]}`) return true; // vente rattrapée
    if (isRefundSale(s) || /^Livraison CMD-/.test(r)) return false;
    const jour = toLocalDateStr(new Date(s.date));
    if (jour < avant || jour > j1) return false;
    const memeClient = (idClient && String(s.clientId) === idClient) || (k.length >= 9 && clientPhoneKey(s.clientPhone) === k);
    return memeClient || (montant > 0 && Number(s.total) === montant);
  });
}
function livPayeBoutiqueSansVente(c) {
  if (!c || c["Statut"] !== "Livrée" || livMethod(c["Paiement"])) return false;
  if (!window.ventesChargees) return false;
  if (String(c["Livrée le"] || "").slice(0, 10) < "2026-12-01") return false;
  try { if ((JSON.parse(localStorage.getItem(LIV_BOUTIQUE_OK_KEY) || "[]")).includes(c["ID"])) return false; } catch (e) {}
  return !livVenteBoutiqueTrouvee(c);
}
// choix du vrai paiement (ou « la vente existe bien »)
function livDemanderVraiPaiement(c) {
  const rep = prompt(`Commande ${c["ID"]} (${c["Client"]}, ${fmt(Number(c["Sous-total"]) || 0)} F) : aucune vente en boutique trouvée pour ce client.\n\nComment a-t-il payé ?\n1 = Espèces\n2 = Wave\n3 = Orange Money\n4 = Il a bien payé en boutique (la vente existe, ne plus signaler)`, "");
  if (rep === null) return null;
  const n = String(rep).trim();
  if (n === "4") return "ok";
  return { "1": "Espèces à la livraison", "2": "Wave", "3": "Orange Money" }[n] || null;
}
async function livCorrigerPayeBoutique(id) {
  const c = livParId(id);
  if (!c || !livPayeBoutiqueSansVente(c)) { alert("Cette commande n'a plus besoin de correction."); return livRendre(); }
  if (!stockPret()) return;
  const choix = livDemanderVraiPaiement(c);
  if (!choix) return;
  if (choix === "ok") {
    try { const L = JSON.parse(localStorage.getItem(LIV_BOUTIQUE_OK_KEY) || "[]"); L.push(c["ID"]); localStorage.setItem(LIV_BOUTIQUE_OK_KEY, JSON.stringify(L)); } catch (e) {}
    return livRendre();
  }
  const lignes = livProduits(c);
  const stock = confirm(`Enregistrer la vente de ${fmt(Number(c["Sous-total"]) || 0)} F en ${choix} ?\n\nRetirer aussi ces produits du stock ?\n${lignes.map((l) => l.qte + " × " + l.nom).join("\n")}\n\nOK = oui (conseillé : le stock n'a pas baissé)\nAnnuler = non`);
  const c2 = { ...c, Paiement: choix, __paiementCorrige: true };
  const m = String(c["Livrée le"] || "").match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  const date = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])).toISOString() : null;
  const res = await livFinaliser(c2, { date, stock });
  if (!res) return;
  c["Paiement"] = choix;
  await livCharger(true);
  updateSalesViewForSelectedDate();
  refreshProIfVisible();
  alert(res.r.venteDeja ? "✅ La vente existait déjà : rien n'a été ajouté." : `✅ Vente de ${fmt(res.sale.total)} F enregistrée${stock ? ", stock diminué" : ""}.`);
}

async function livReparerVente(id) {
  const c = livParId(id);
  if (!c || !livVenteManquante(c)) { alert("Cette commande a déjà sa vente."); return livRendre(); }
  if (!stockPret()) return;
  const lignes = livProduits(c);
  if (!confirm(`Enregistrer la vente de la commande ${id} (${c["Client"]}) ?\n\n• ${fmt(livMontantBoutique(c))} FCFA en ${formatPaymentMethod(livMethod(c["Paiement"]))}, à la date de livraison (${c["Livrée le"]})\n• ${lignes.map((l) => l.qte + " × " + l.nom).join(", ")}`)) return;
  const stock = confirm(`Retirer aussi ces produits du stock ?\n\n${lignes.map((l) => l.qte + " × " + l.nom).join("\n")}\n\nOK = oui (conseillé : le stock n'a sûrement pas baissé non plus)\nAnnuler = non (si tu as déjà corrigé le stock à la main)`);
  // date de la livraison (« 2026-12-02 21:21 », heure de Dakar = UTC)
  const m = String(c["Livrée le"] || "").match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/);
  const date = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])).toISOString() : null;
  const res = await livFinaliser(c, { date, stock });
  if (!res) return;
  await livCharger(true);
  updateSalesViewForSelectedDate();
  loadDashboardStats?.();
  refreshProIfVisible();
  alert(res.r.venteDeja
    ? "✅ La vente était déjà dans Google Sheets : rien n'a été ajouté (pas de doublon)."
    : `✅ Vente de ${fmt(res.sale.total)} FCFA enregistrée dans Google Sheets (ventes du ${m ? m[3] + "/" + m[2] : "jour"})${stock ? ", stock diminué" : ""}.`);
}

// ✅ LIVRÉE → vente + stock + frais du livreur
async function livLivree(id) {
  const c = livParId(id);
  if (!c) return;
  if (!stockPret()) return;
  const method = livMethod(c["Paiement"]);
  const lignes = livProduits(c);
  const payeur = livPayeur(c);
  const partClient = Number(c["Frais livraison"]) || 0;
  // la part du client va directement au livreur (hors caisse) ; seules les anciennes commandes « boutique » l'encaissaient
  const frais = payeur === "boutique" ? partClient : 0;
  // la part de la boutique est payée avec la caisse (Frais)
  const cout = payeur === "client" ? 0 : livCout(c);

  // vérification du stock (seulement si la vente n'a pas déjà été faite en boutique)
  if (method) {
    for (const l of lignes) {
      const p = products.find((x) => x.id === Number(l.productId)) ||
        products.find((x) => proKey(x.name) === proKey(l.nom));
      if (!p) { if (!confirm(`« ${l.nom} » n'existe plus dans les produits : le stock ne sera pas retiré. Continuer ?`)) return; continue; }
      if (!isServiceProduct(p) && l.qte > (Number(p.stock) || 0)) {
        return alert(`Stock insuffisant pour ${p.name} (reste ${p.stock}, commande ${l.qte}).`);
      }
    }
  }

  // ✅ « Déjà payé en boutique » mais aucune vente en boutique : on demande le vrai paiement
  let cLiv = c;
  if (!method && !livVenteBoutiqueTrouvee(c)) {
    const choix = livDemanderVraiPaiement(c);
    if (!choix) return;
    if (choix !== "ok") {
      cLiv = { ...c, Paiement: choix, __paiementCorrige: true };
      if (!confirm(`Commande ${id} livrée à ${c["Client"]} ?\n\n• Vente de ${fmt(livMontantBoutique(cLiv))} FCFA en ${choix} ajoutée aux ventes du jour\n• Stock diminué`)) return;
      const res0 = await livFinaliser(cLiv, { stock: true });
      if (!res0) return;
      renderProductsForSale(); updateSalesViewForSelectedDate(); refreshProIfVisible();
      return livCharger(true);
    }
  }
  const resume = (method
    ? `• Vente de ${fmt(livMontantBoutique(c))} FCFA en ${formatPaymentMethod(method)} ajoutée aux ventes du jour\n• Stock diminué\n`
    : `• Paiement déjà fait en boutique : pas de nouvelle vente\n`) +
    (payeur === "client"
      ? (partClient > 0 ? `• Livraison (${fmt(partClient)} FCFA) payée au livreur par le client : pas dans la caisse` : "• Pas de frais de livraison")
      : payeur === "partage"
        ? `• Livraison partagée : ${fmt(partClient)} FCFA payés au livreur par le client (hors caisse)\n• Part de la boutique : ${fmt(cout)} FCFA retirés de la caisse (Frais)`
        : (cout > 0 ? `• ${fmt(cout)} FCFA payés au livreur, retirés de la caisse (Frais)` : "• Aucun frais de livreur"));
  if (!confirm(`Commande ${id} livrée à ${c["Client"]} ?\n\n${resume}`)) return;

  const res = await livFinaliser(c, { stock: true });
  if (!res) return;
  if (res.r.deja) { alert("Cette commande était déjà livrée avec sa vente (sur un autre appareil)."); return livCharger(true); }
  const sale = res.sale;

  renderProductsForSale();
  updateSalesViewForSelectedDate();
  renderExpensesTable();
  renderClientsTable();
  loadDashboardStats?.();
  refreshProIfVisible();
  await livCharger(true);
}

// ✅ 04/12 : tombola des commandes — numéro donné à l'enregistrement, imprimé avec le bon de livraison,
// annulé si la commande est annulée / retournée / supprimée
const livTombola = (c) => (typeof tombolaDeCommande === "function" ? tombolaDeCommande(c) : null);
const livTombolaPossible = (c) => typeof tombolaCommandeEligible === "function" && !livTombola(c) && tombolaCommandeEligible(c) > 0;
async function livAssurerTombola(c) {
  if (!livTombolaPossible(c)) return livTombola(c);
  await tombolaApresCommande(c);
  return livTombola(c);
}
function livImprimerTombola(id) {
  const c = livParId(id);
  const o = c && livTombola(c);
  if (!o) return alert("Pas de ticket de tombola pour cette commande.");
  tombolaImprimerSeul(o);
}
async function livDonnerTombola(id) {
  const c = livParId(id);
  if (!c) return;
  const o = await livAssurerTombola(c);
  if (!o) return alert("Impossible d'obtenir le numéro (internet ?). Réessaie dans un instant.");
  livRendreListe();
  if (confirm(`🎟️ Numéro ${o.numeros.map(tombolaNum).join(", ")} pour ${c["Client"]}.\n\nImprimer le ticket de tombola ?`)) tombolaImprimerSeul(o);
}

// ✅ Bon de livraison (même modèle que le ticket de caisse)
async function livTicket(id) {
  const c = livParId(id);
  if (!c) return;
  let tombola = null;
  if (typeof tombolaCommandeEligible === "function") {
    tombola = livTombola(c);
    if (!tombola && livTombolaPossible(c)) tombola = await Promise.race([livAssurerTombola(c), new Promise((r) => setTimeout(() => r(null), 6000))]);
  }
  const frais = Number(c["Frais livraison"]) || 0;
  const clientPaie = livPayeur(c) !== "boutique"; // le client paie sa part de livraison au livreur
  const dejaPaye = c["Payé"] === "Oui" || !livMethod(c["Paiement"]);
  const prevue = /^\d{4}-\d{2}-\d{2}$/.test(c["Livraison prévue"] || "") ? fmtDateFr(c["Livraison prévue"]) : c["Livraison prévue"];
  const encaisser = dejaPaye
    ? (clientPaie && frais ? `<div class="encadre">✅ PRODUITS DÉJÀ PAYÉS<br>Livraison à payer au livreur : ${fmt(frais)} F</div>` : `<div class="encadre">✅ DÉJÀ PAYÉ</div>`)
    : `<div class="encadre">À ENCAISSER : ${fmt(c["Total"])} FCFA` +
      (clientPaie && frais ? `<br><span style="font-weight:600">dont livraison ${fmt(frais)} F pour le livreur</span>` : "") + `</div>`;
  openTicketWindow(buildTicketHtml({
    titre: "BON DE LIVRAISON",
    numero: c["ID"],
    date: String(c["Créée le"] || "").replace(" ", "T"),
    infos: [
      ["Client", c["Client"]],
      ["Téléphone", c["Téléphone"]],
      ["Adresse", c["Adresse"]],
      ["Repère", c["Repère"]],
      ["Livraison prévue", prevue],
      ["Livreur", c["Livreur"]],
      ["Statut", c["Statut"]],
      ["Note", c["Note"]]
    ],
    lignes: livProduits(c).map((l) => ({ nom: l.nom, qte: l.qte, prix: l.prix })),
    recap: [
      ...(livRemise(c) ? [["Produits", fmt(livProduitsBrut(c)) + " F"], [`Remise${c["Détail remise"] ? " (" + String(c["Détail remise"]).replace(/ −[\d\s  ]+F/g, "") + ")" : ""}`, "- " + fmt(livRemise(c)) + " F", "small"], ["Produits après remise", fmt(c["Sous-total"]) + " F"]] : [["Produits", fmt(c["Sous-total"]) + " F"]]),
      clientPaie
        ? [livPayeur(c) === "partage" ? "Livraison (votre part, au livreur)" : "Livraison (à payer au livreur)", fmt(frais) + " F"]
        : ["Livraison", frais > 0 ? fmt(frais) + " F" : (livCout(c) > 0 ? "Offerte" : "0 F")]
    ],
    totalLabel: "TOTAL",
    total: c["Total"],
    apresTotal: `<div class="row small"><span>Paiement</span><span>${proEscape(c["Paiement"])}</span></div>` + encaisser,
    bloc: ticketFideliteHtml(c["ID client"]),
    noteBas: `<div class="signature"><div>Signature client</div><div>Livreur</div></div>`,
    tombola // ✅ numéro(s) de tombola à la suite du bon (annulés si la commande est annulée)
  }));
}

function livMessageClient(c) {
  const p = livProduits(c).map((x) => `- ${x.qte} × ${x.nom}`).join("\n");
  return `Bonjour ${c["Client"]}, c'est BSK 👋\nVotre commande ${c["ID"]} :\n${p}\nTotal : ${fmt(c["Total"])} FCFA (livraison incluse)\nStatut : ${c["Statut"]}\nMerci !`;
}
function livMessageLivreur(c) {
  const p = livProduits(c).map((x) => `- ${x.qte} × ${x.nom}`).join("\n");
  const fraisLiv = Number(c["Frais livraison"]) || 0;
  const produitsPayes = c["Payé"] === "Oui" || !livMethod(c["Paiement"]);
  let enc;
  if (livPayeur(c) !== "boutique" && fraisLiv > 0) {
    enc = produitsPayes
      ? `Produits DÉJÀ PAYÉS. Encaisse seulement ta livraison : ${fmt(fraisLiv)} FCFA (pour toi)`
      : `À ENCAISSER : ${fmt(c["Total"])} FCFA (${c["Paiement"]})\n= produits ${fmt(c["Sous-total"])} à rapporter à la boutique + ta livraison ${fmt(fraisLiv)}`;
  } else {
    enc = produitsPayes ? "DÉJÀ PAYÉ : rien à encaisser" : `À ENCAISSER : ${fmt(c["Total"])} FCFA (${c["Paiement"]})`;
  }
  const partBoutique = livPayeur(c) === "client" ? 0 : livCout(c);
  if (partBoutique > 0) enc += `\n🏪 La boutique te paie : ${fmt(partBoutique)} FCFA`;
  return `🛵 Livraison ${c["ID"]}\nClient : ${c["Client"]}\nTél : ${c["Téléphone"]}\nAdresse : ${c["Adresse"] || "—"}` +
    (c["Repère"] ? `\nRepère : ${c["Repère"]}` : "") + `\n\n${p}\n\n${enc}` + (c["Note"] ? `\nNote : ${c["Note"]}` : "");
}
function livWhatsappClient(id) {
  const c = livParId(id);
  window.open(waUrlClient(livWa(c["Téléphone"]), livMessageClient(c)), "_blank");
}
function livEnvoyerLivreur(id) {
  const c = livParId(id);
  const l = liv.livreurs.find((x) => x["Nom"] === c["Livreur"]);
  const t = livWa(l && l["Téléphone"]);
  window.open(waUrl(t, livMessageLivreur(c)), "_blank");
}

// ---------- Formulaire ----------
function livRemplirListesForm() {
  const dl = document.getElementById("liv-dl-clients");
  if (dl) dl.innerHTML = (clients || []).map((c) =>
    `<option value="${proEscape(c.name)}">${proEscape(c.phone || "")}</option>`).join("");
  livRemplirSelectLivreurs(document.getElementById("liv-livreur"), "— Aucun —", false);
  // produits à jour (stock / prix reçus de Google Sheets)
  document.querySelectorAll("#liv-lignes .liv-ligne select").forEach((sel) => { sel.innerHTML = livOptionsProduits(sel.value); });
  document.getElementById("liv-sources").innerHTML = LIV_SOURCES.map((s) =>
    `<button type="button" class="secondary-btn small-btn ${s === liv.source ? "active" : ""}" onclick="livChoisirSource(${livJs(s)})">${LIV_SOURCE_ICONS[s]} ${s}</button>`).join("");
  livRemplirLive();
  livCalculer();
}

function livChoisirSource(s) {
  liv.source = s;
  // ✅ source « Live » : on propose le live en cours (ou celui du jour)
  if (s === "Live" && !liv.liveId && typeof liveParDefautCommande === "function") liv.liveId = liveParDefautCommande();
  livRemplirListesForm();
}

// ✅ choix du live TikTok (visible seulement pour une commande « Live »)
function livRemplirLive() {
  const wrap = document.getElementById("liv-live-wrap");
  const sel = document.getElementById("liv-live");
  if (!wrap || !sel) return;
  wrap.classList.toggle("hidden", liv.source !== "Live");
  if (liv.source !== "Live") return;
  sel.innerHTML = typeof liveOptionsCommande === "function"
    ? liveOptionsCommande(liv.liveId)
    : `<option value="">— Aucun live —</option>`;
  sel.value = liv.liveId || "";
}

function livOptionsProduits(selId) {
  return `<option value="">— Produit —</option>` + (products || []).map((p) =>
    `<option value="${p.id}" ${String(p.id) === String(selId) ? "selected" : ""}>${proEscape(p.name)} (${fmt(getPromoPrice(p.price, p))} F${isServiceProduct(p) ? "" : ", stock " + p.stock})</option>`).join("");
}

function livAjouterLigne(l = {}) {
  const div = document.createElement("div");
  div.className = "liv-ligne";
  let pid = l.productId;
  if (pid == null && l.nom) { const p = products.find((x) => proKey(x.name) === proKey(l.nom)); pid = p ? p.id : ""; }
  div.innerHTML = `
    <select onchange="livProduitChoisi(this)">${livOptionsProduits(pid)}</select>
    <input type="number" min="1" value="${l.qte || 1}" oninput="livCalculer()" title="Quantité" />
    <input type="number" min="0" value="${l.prix ?? ""}" placeholder="Prix" oninput="livCalculer()" title="Prix unitaire" />
    <button type="button" class="del-btn" onclick="this.parentElement.remove();livCalculer()">✕</button>`;
  document.getElementById("liv-lignes").appendChild(div);
  livCalculer();
}

function livProduitChoisi(sel) {
  const p = products.find((x) => String(x.id) === sel.value);
  const prix = sel.parentElement.querySelectorAll("input")[1];
  if (p) prix.value = getPromoPrice(p.price, p);
  livCalculer();
}

function livLignes() {
  return [...document.querySelectorAll("#liv-lignes .liv-ligne")].map((d) => {
    const sel = d.querySelector("select");
    const [q, pr] = d.querySelectorAll("input");
    const p = products.find((x) => String(x.id) === sel.value);
    return { productId: p ? p.id : "", nom: p ? p.name : "", qte: Number(q.value) || 0, prix: Number(pr.value) || 0 };
  }).filter((l) => l.nom && l.qte > 0);
}

// Prix de la livraison réparti entre le client et la boutique
function livParts() {
  const prix = Math.max(0, Number(document.getElementById("liv-prix").value) || 0);
  const payeur = document.getElementById("liv-payeur").value;
  const partSaisie = Math.max(0, Number(document.getElementById("liv-part-client").value) || 0);
  const client = payeur === "client" ? prix : payeur === "boutique" ? 0 : Math.min(prix, partSaisie);
  return { prix, payeur, client, boutique: prix - client };
}

function livChoisirPayeur(p) {
  document.getElementById("liv-payeur").value = p;
  document.querySelectorAll("#liv-payeur-btns .pay-mode").forEach((b) => b.classList.toggle("active", b.dataset.payeur === p));
  const part = document.getElementById("liv-part-client");
  const prix = Number(document.getElementById("liv-prix").value) || 0;
  if (p === "partage" && (!Number(part.value) || Number(part.value) >= prix)) part.value = Math.round(prix / 2 / 100) * 100;
  livCalculer();
}

// ✅ 04/12 : règles de remise de Pro (« 2 à 15 000 F »…) appliquées aux commandes, comme en caisse
function livRemiseLignes(lignes) {
  if (typeof calculerReglesRemise !== "function") return { total: 0, detail: [], texte: "" };
  const panier = lignes.map((l) => {
    const p = products.find((x) => String(x.id) === String(l.productId)) || products.find((x) => proKey(x.name) === proKey(l.nom));
    return { productId: p ? p.id : l.productId, name: l.nom, price: Number(l.prix) || 0, basePrice: p ? Number(p.price) || 0 : Number(l.prix) || 0, qty: Number(l.qte) || 0 };
  });
  const r = calculerReglesRemise(panier);
  return { total: Math.round(r.total || 0), detail: r.detail || [], texte: (r.detail || []).map((d) => `${d.nom} −${fmt(d.montant)} F`).join(", ") };
}
const livRemise = (c) => Number(c["Remise"]) || 0;
const livProduitsBrut = (c) => livProduits(c).reduce((t, l) => t + (Number(l.qte) || 0) * (Number(l.prix) || 0), 0);

function livCalculer() {
  const prixEl = document.getElementById("liv-prix");
  if (!prixEl) return;
  const lignesF = livLignes();
  const brut = lignesF.reduce((s, l) => s + l.qte * l.prix, 0);
  const rem = livRemiseLignes(lignesF);
  const st = brut - rem.total;
  const t = livParts();
  document.querySelectorAll("#liv-payeur-btns .pay-mode").forEach((b) => b.classList.toggle("active", b.dataset.payeur === t.payeur));
  document.getElementById("liv-part-wrap").classList.toggle("hidden", t.payeur !== "partage");
  document.getElementById("liv-repartition").innerHTML = !t.prix
    ? "Pas de frais de livraison."
    : t.payeur === "client"
      ? `👤 Le client donne <strong>${fmt(t.prix)} F</strong> au livreur. Rien ne sort de la caisse.`
      : t.payeur === "boutique"
        ? `🏪 Livraison offerte : la boutique paie <strong>${fmt(t.prix)} F</strong> au livreur, retirés de la caisse quand la commande est livrée.`
        : `🤝 Client : <strong>${fmt(t.client)} F</strong> au livreur • Boutique : <strong>${fmt(t.boutique)} F</strong>, retirés de la caisse quand la commande est livrée.`;
  document.getElementById("liv-total").innerHTML =
    (rem.total ? `<span class="liv-remise">🏷️ ${proEscape(rem.texte)}</span><br>` : "") +
    `Le client paie : produits ${rem.total ? `${fmt(brut)} − remise ${fmt(rem.total)}` : fmt(st)}${t.client ? ` + livraison ${fmt(t.client)}` : ""} = <strong>${fmt(st + t.client)} FCFA</strong>` +
    `<br><span class="help-text">Dans la caisse à la livraison : +${fmt(st)} FCFA (produits)` +
    (t.boutique ? ` − ${fmt(t.boutique)} FCFA (part boutique pour le livreur, dans Frais)` : "") + `</span>`;
}

// Nom choisi dans la liste → on complète le téléphone
function livClientTape() {
  const nom = document.getElementById("liv-client").value.trim().toLowerCase();
  const c = (clients || []).find((x) => (x.name || "").toLowerCase() === nom);
  if (c && c.phone && !document.getElementById("liv-tel").value) {
    document.getElementById("liv-tel").value = c.phone;
    livTelTape();
  }
}

// ✅ On commence par le numéro : client reconnu → nom rempli ; sinon il sera créé à l'enregistrement
function livTelTape() {
  const telEl = document.getElementById("liv-tel");
  const nomEl = document.getElementById("liv-client");
  const info = document.getElementById("liv-client-info");
  const t = livTel9(telEl.value);
  const c = t.length >= 9 ? (clients || []).find((x) => livTel9(x.phone) === t) : null;

  if (c) {
    if (!nomEl.value || liv.nomAuto) { nomEl.value = c.name; liv.nomAuto = true; }
    info.className = "liv-client-info existe";
    const nb = liv.commandes.filter((x) => livTel9(x["Téléphone"]) === t).length;
    info.innerHTML = `✅ Client existant : <strong>${proEscape(c.name)}</strong>` +
      (nb ? ` • ${nb} livraison${nb > 1 ? "s" : ""} déjà faite${nb > 1 ? "s" : ""}` : "") +
      (isClientBirthdaySoon(c) ? " • 🎂 anniversaire dans les 72h" : "");
    livRemplirAdresse();
  } else if (t.length >= 9) {
    if (liv.nomAuto) { nomEl.value = ""; liv.nomAuto = false; }
    info.className = "liv-client-info nouveau";
    info.innerHTML = "🆕 Nouveau client : tape son nom, il sera ajouté à l'onglet Clients en enregistrant la commande.";
    setTimeout(() => nomEl.focus(), 0);
  } else {
    info.className = "liv-client-info hidden";
    info.innerHTML = "";
  }
}
// reprend l'adresse de la dernière livraison de ce client
function livRemplirAdresse() {
  const t = livTel9(document.getElementById("liv-tel").value);
  if (!t) return;
  const der = [...liv.commandes].reverse().find((c) => livTel9(c["Téléphone"]) === t && c["Adresse"]);
  if (der) {
    if (!document.getElementById("liv-adresse").value) document.getElementById("liv-adresse").value = der["Adresse"];
    if (!document.getElementById("liv-repere").value) document.getElementById("liv-repere").value = der["Repère"] || "";
  }
}

function livViderForm() {
  ["liv-id", "liv-client", "liv-tel", "liv-adresse", "liv-repere", "liv-note"].forEach((i) => (document.getElementById(i).value = ""));
  document.getElementById("liv-prix").value = 0;
  document.getElementById("liv-part-client").value = 0;
  document.getElementById("liv-payeur").value = "client";
  document.getElementById("liv-client-info").className = "liv-client-info hidden";
  liv.nomAuto = false;
  document.getElementById("liv-date").value = todayLocalStr();
  document.getElementById("liv-paiement").value = LIV_PAIEMENTS[0].label;
  document.getElementById("liv-livreur").value = "";
  document.getElementById("liv-form-titre").textContent = "Nouvelle commande à livrer";
  document.getElementById("liv-lignes").innerHTML = "";
  liv.source = "";
  liv.liveId = "";
  livAjouterLigne();
  livCalculer();
}

function livModifier(id) {
  const c = livParId(id);
  if (!c) return;
  liv.vue = "form";
  livRendre();
  document.getElementById("liv-id").value = id;
  document.getElementById("liv-client").value = c["Client"];
  document.getElementById("liv-tel").value = c["Téléphone"];
  document.getElementById("liv-adresse").value = c["Adresse"];
  document.getElementById("liv-repere").value = c["Repère"];
  document.getElementById("liv-note").value = c["Note"];
  {
    const F = Number(c["Frais livraison"]) || 0;
    const C = livCout(c);
    let payeur = livPayeur(c), prix = F, part = F;
    if (payeur === "partage") prix = F + C;
    else if (payeur === "boutique") {
      // ancienne commande où le client payait la livraison : devient « partagé »
      if (F > 0) { payeur = "partage"; prix = Math.max(C, F); part = Math.min(F, prix); }
      else { prix = C; part = 0; }
    }
    document.getElementById("liv-prix").value = prix;
    document.getElementById("liv-part-client").value = part;
    document.getElementById("liv-payeur").value = payeur;
  }
  document.getElementById("liv-date").value = c["Livraison prévue"];
  document.getElementById("liv-paiement").value = c["Paiement"];
  document.getElementById("liv-livreur").value = c["Livreur"];
  document.getElementById("liv-form-titre").textContent = "Modifier " + id;
  document.getElementById("liv-lignes").innerHTML = "";
  livProduits(c).forEach(livAjouterLigne);
  if (!document.querySelector("#liv-lignes .liv-ligne")) livAjouterLigne();
  liv.source = c["Source"] || "";
  liv.liveId = c["Live ID"] || "";
  livRemplirListesForm();
  livTelTape();
}

// Retrouve le client de la caisse (par téléphone, sinon par nom) ou le crée
function livClientCaisse(nom, tel) {
  const t = livTel9(tel);
  let c = (clients || []).find((x) => t && livTel9(x.phone) === t) ||
    (clients || []).find((x) => !t && (x.name || "").toLowerCase() === nom.toLowerCase());
  if (!c) {
    const phone = typeof formatClientPhone === "function" ? formatClientPhone(tel) : tel;
    c = { id: Date.now(), name: nom.replace(/\s+/g, " "), phone, createdAt: new Date().toISOString(), birthdate: "" };
    clients.push(c);
    saveClients(clients);
    sendClientToSheet(c);
    renderClientSelect();
    renderClientsTable();
  }
  return c;
}

async function livEnregistrer() {
  const $ = (i) => document.getElementById(i);
  const nom = $("liv-client").value.trim().replace(/\s+/g, " ");
  const tel = $("liv-tel").value.trim();
  const lignes = livLignes();
  if (!liv.source) return alert("Choisis la source de la commande (Live, Instagram…).");
  if (!nom || !tel) return alert("Nom et téléphone du client obligatoires.");
  if (!lignes.length) return alert("Ajoute au moins un produit.");
  // ✅ commande du live : rattachée à un live pour le total du live et les primes
  const liveId = liv.source === "Live" ? (document.getElementById("liv-live")?.value || "") : "";
  // (sans live choisi, la commande compte quand même pour les liveuses : « hors live » dans Primes & bilan)

  const client = livClientCaisse(nom, tel);
  const commande = {
    id: $("liv-id").value || "",
    client: nom,
    telephone: tel,
    clientId: String(client.id),
    adresse: $("liv-adresse").value.trim(),
    repere: $("liv-repere").value.trim(),
    produits: lignes,
    frais: livParts().client,          // part du client (payée au livreur)
    payeur: livParts().payeur,
    coutLivreur: livParts().boutique,  // part de la boutique (caisse → Frais)
    dateLivraison: $("liv-date").value,
    paiement: $("liv-paiement").value,
    paye: !livMethod($("liv-paiement").value),
    livreur: $("liv-livreur").value,
    note: $("liv-note").value.trim(),
    source: liv.source,
    liveId,
    // ✅ remise des règles de Pro (le serveur l'enlève du sous-total)
    remise: livRemiseLignes(lignes).total,
    remiseDetail: livRemiseLignes(lignes).texte
  };

  const btn = $("liv-btn-save");
  btn.disabled = true;
  btn.textContent = "⏳ Enregistrement…";
  try {
    const r = await livApi("save", { commande });
    // ✅ tombola : numéro donné dès l'enregistrement (imprimé avec le bon de livraison)
    const cTb = { ID: r.id, Client: commande.client, "Téléphone": commande.telephone, Paiement: commande.paiement, Statut: "En attente",
      "Sous-total": lignes.reduce((t, l) => t + (Number(l.qte) || 0) * (Number(l.prix) || 0), 0) - commande.remise };
    const nbTb = typeof tombolaCommandeEligible === "function" ? tombolaCommandeEligible(cTb) : 0;
    if (nbTb && !livTombola(cTb)) tombolaApresCommande(cTb);
    const veutTicket = confirm(`✅ Commande ${r.id} enregistrée.${nbTb ? `\n🎟️ Tombola : ${nbTb} ticket${nbTb > 1 ? "s" : ""} pour ce client (imprimé${nbTb > 1 ? "s" : ""} avec le bon).` : ""}\n\nGénérer le bon de livraison (ticket) ?`);
    $("liv-id").value = "";
    livViderForm();
    liv.vue = "liste";
    liv.filtre = "Actives";
    await livCharger(true);
    if (veutTicket) livTicket(r.id);
  } catch (e) {
    alert("⚠️ " + e.message);
  } finally {
    btn.disabled = false;
    btn.textContent = "💾 Enregistrer la commande";
  }
}

// ---------- Livreurs ----------
async function livAjouterLivreur() {
  const nom = document.getElementById("liv-l-nom").value.trim();
  const tel = document.getElementById("liv-l-tel").value.trim();
  if (!nom) return alert("Nom du livreur obligatoire.");
  try {
    await livApi("ajouterLivreur", { nom, tel });
    document.getElementById("liv-l-nom").value = "";
    document.getElementById("liv-l-tel").value = "";
    await livCharger(true);
  } catch (e) { alert("⚠️ " + e.message); }
}

async function livSupprimerLivreur(nom) {
  if (!(await requireDeletePassword(`Supprimer le livreur « ${nom} » ?`))) return;
  try { await livApi("supprimerLivreur", { nom, code: DELETE_PASSWORD }); await livCharger(true); }
  catch (e) { alert("⚠️ " + e.message); }
}

function livRendreLivreurs() {
  const tbody = document.getElementById("liv-livreurs-body");
  if (!tbody) return;
  const j = todayLocalStr();
  if (!liv.livreurs.length) { tbody.innerHTML = `<tr><td colspan="6">Aucun livreur. Ajoute-en un ci-dessus.</td></tr>`; return; }
  tbody.innerHTML = liv.livreurs.map((l) => {
    const mes = liv.commandes.filter((c) => c["Livreur"] === l["Nom"]);
    const enCours = mes.filter((c) => ["Assignée", "En route"].includes(c["Statut"])).length;
    const auj = mes.filter((c) => c["Statut"] === "Livrée" && String(c["Livrée le"]).startsWith(j));
    const especes = auj.filter((c) => livMethod(c["Paiement"]) === "cash").reduce((s, c) => s + livMontantBoutique(c), 0);
    const paye = auj.filter((c) => livPayeur(c) !== "client").reduce((s, c) => s + livCout(c), 0);
    return `<tr>
      <td><strong>${proEscape(l["Nom"])}</strong><br><small>${proEscape(l["Téléphone"])}</small></td>
      <td>${enCours}</td>
      <td>${auj.length}</td>
      <td>${fmt(paye)} FCFA</td>
      <td><strong>${fmt(especes)} FCFA</strong></td>
      <td><button class="small-btn del-row" onclick="livSupprimerLivreur(${livJs(l["Nom"])})">Supprimer</button></td>
    </tr>`;
  }).join("");
}

// ---------- Bilan des livraisons ----------
function livSetPeriode(p) { liv.periode = p; livRendreBilan(); }

function livRendreBilan() {
  document.querySelectorAll(".liv-period-btn").forEach((b) => b.classList.toggle("active", b.dataset.period === liv.periode));
  const { from, to } = getProRange(liv.periode, todayLocalStr());
  const dans = (v) => { const k = String(v || "").slice(0, 10); return k && k >= from && k <= to; };
  const recues = liv.commandes.filter((c) => dans(c["Créée le"]));
  const livrees = liv.commandes.filter((c) => c["Statut"] === "Livrée" && dans(c["Livrée le"]));
  const annulees = recues.filter((c) => ["Annulée", "Retournée"].includes(c["Statut"])).length;
  const somme = (L, k) => L.reduce((s, c) => s + (Number(c[k]) || 0), 0);
  const enCours = liv.commandes.filter((c) => LIV_ACTIFS.includes(c["Statut"]));
  const parBoutique = livrees.filter((c) => livPayeur(c) !== "client");   // boutique paie tout ou une partie
  const parClient = livrees.filter((c) => livPayeur(c) !== "boutique");    // le client paie tout ou une partie au livreur
  const fraisPayes = parBoutique.reduce((s, c) => s + livCout(c), 0);
  const nbOffertes = livrees.filter((c) => livPayeur(c) === "boutique").length;
  const nbPartagees = livrees.filter((c) => livPayeur(c) === "partage").length;
  const caBoutique = livrees.reduce((s, c) => s + livMontantBoutique(c), 0);

  const card = (label, value, sub = "") =>
    `<div class="card"><div class="label">${label}</div><div class="value">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ""}</div>`;
  document.getElementById("liv-kpis").innerHTML =
    card("Commandes reçues", fmt(recues.length)) +
    card("Livrées", fmt(livrees.length)) +
    card("En cours (maintenant)", fmt(enCours.length)) +
    card("Annulées / retournées", fmt(annulees), recues.length ? `${Math.round((annulees * 100) / recues.length)}%` : "") +
    card("CA livré (dans la caisse)", fmt(caBoutique) + " FCFA") +
    card("Livraisons payées par les clients au livreur", fmt(somme(parClient, "Frais livraison")) + " FCFA", `${parClient.length} commande(s), hors caisse`) +
    card("Payé aux livreurs par la caisse", fmt(fraisPayes) + " FCFA", `${nbOffertes} offerte(s) • ${nbPartagees} partagée(s)`) +
    card("Panier moyen", fmt(livrees.length ? somme(livrees, "Sous-total") / livrees.length : 0) + " FCFA");

  const parSource = {};
  recues.forEach((c) => {
    const k = c["Source"] || "Non renseignée";
    parSource[k] = parSource[k] || { n: 0, l: 0, t: 0 };
    parSource[k].n++;
    if (c["Statut"] === "Livrée") { parSource[k].l++; parSource[k].t += livMontantBoutique(c); }
  });
  const lignes = Object.entries(parSource).sort((a, b) => b[1].n - a[1].n);
  document.getElementById("liv-sources-body").innerHTML = lignes.length
    ? lignes.map(([k, v]) => `<tr><td>${LIV_SOURCE_ICONS[k] || ""} ${proEscape(k)}</td><td>${v.n}</td><td>${Math.round((v.n * 100) / recues.length)}%</td><td>${v.l}</td><td>${fmt(v.t)} FCFA</td></tr>`).join("")
    : `<tr><td colspan="5">Aucune commande sur la période.</td></tr>`;

  const zones = {};
  livrees.forEach((c) => {
    const z = String(c["Adresse"] || "—").split(",")[0].trim() || "—";
    zones[z] = zones[z] || { n: 0, t: 0 };
    zones[z].n++; zones[z].t += livMontantBoutique(c);
  });
  const zl = Object.entries(zones).sort((a, b) => b[1].n - a[1].n).slice(0, 10);
  document.getElementById("liv-zones-body").innerHTML = zl.length
    ? zl.map(([z, v]) => `<tr><td>${proEscape(z)}</td><td>${v.n}</td><td>${fmt(v.t)} FCFA</td></tr>`).join("")
    : `<tr><td colspan="3">Pas encore de livraison sur la période.</td></tr>`;
}

// ---------- Démarrage ----------
document.addEventListener("DOMContentLoaded", () => {
  livLireCache();
  livViderForm();
  livMajBadge();
  livCharger(true);
  document.getElementById("liv-prix")?.addEventListener("input", livCalculer);
  document.getElementById("liv-part-client")?.addEventListener("input", livCalculer);
  document.getElementById("liv-client")?.addEventListener("change", livClientTape);
  document.getElementById("liv-tel")?.addEventListener("input", livTelTape);
  document.getElementById("liv-client")?.addEventListener("input", () => { liv.nomAuto = false; });
  document.getElementById("liv-rech")?.addEventListener("input", livRendreListe);
  document.getElementById("liv-f-livreur")?.addEventListener("change", livRendreListe);
  document.getElementById("liv-f-source")?.addEventListener("change", livRendreListe);
  ["liv-f-datetype", "liv-f-du", "liv-f-au"].forEach((id) => document.getElementById(id)?.addEventListener("change", livRendreListe));
  // mise à jour toutes les 60 s (plusieurs téléphones / livreurs)
  setInterval(() => livCharger(true), 60000);
});


// ---------- ✅ Filtre par date (03/12) ----------
// jour (AAAA-MM-JJ) d'une commande selon la date choisie
function livDateDe(c, type) {
  const v = type === "prevue" ? c["Livraison prévue"] : type === "livree" ? (c["Statut"] === "Livrée" ? c["Livrée le"] : "") : c["Créée le"];
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v || ""));
  if (m) return m[1];
  const d = new Date(v);
  return v && !isNaN(d.getTime()) ? toLocalDateStr(d) : "";
}

function livDateRapide(p) {
  const du = document.getElementById("liv-f-du"), au = document.getElementById("liv-f-au");
  const auj = new Date();
  const j = (d) => toLocalDateStr(d);
  if (!p) { du.value = ""; au.value = ""; }
  else if (p === "auj") { du.value = au.value = j(auj); }
  else if (p === "hier") { const h = new Date(auj); h.setDate(h.getDate() - 1); du.value = au.value = j(h); }
  else if (p === "7j") { const d = new Date(auj); d.setDate(d.getDate() - 6); du.value = j(d); au.value = j(auj); }
  else if (p === "mois") { du.value = j(new Date(auj.getFullYear(), auj.getMonth(), 1)); au.value = j(auj); }
  // une période choisie : on montre toutes les commandes de la période, pas seulement les actives
  if (p && liv.filtre === "Actives") liv.filtre = "Toutes";
  livRendreListe();
}
