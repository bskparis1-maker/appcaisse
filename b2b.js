// =====================================================================
// ================== B2B : prospects, dépôts-ventes, commandes de gros ==================
// =====================================================================
// • Même STOCK que la caisse (dépôt et commande = stock retiré ; invendus = stock remis)
// • Les ventes B2B NE vont PAS dans la caisse boutique ni dans les ventes du jour
// • Caisse B2B à part (encaissements en espèces − dépôts au coffre marqués « [B2B] »)
// • Un seul COFFRE pour toute l'app
// • Données dans le Google Sheets de la caisse : feuilles B2B_… (actions « b2b_… » du Code.gs)

const B2B_STATUTS = ["À contacter", "Contacté", "Intéressé", "Client", "Pas intéressé"];
const B2B_STATUT_CLS = { "À contacter": "attente", "Contacté": "assignee", "Intéressé": "route", "Client": "livree", "Pas intéressé": "annulee" };
const B2B_MODES = [{ v: "cash", l: "Espèces" }, { v: "wave", l: "Wave" }, { v: "orange", l: "Orange Money" }, { v: "virement", l: "Virement / chèque" }];
const B2B_CACHE_KEY = "bsk_b2b_cache";

const b2b = {
  data: { B2B_Clients: [], B2B_Depots: [], B2B_Ventes: [], B2B_Paiements: [], B2B_Tarifs: [] },
  vue: "caisse",          // ✅ 07/12 : B2B s'ouvre sur « Caisse & tableau de bord » (fiches | etabs | revendeurs | depots | commandes | caisse | tarifs)
  filtreStatut: "",
  periode: "month",
  chargement: false,
  statut: "loading",
  pointDepot: null,       // ID du dépôt dont on fait le point
  payCible: null          // { venteId } ou { clientId } pour la fenêtre d'encaissement
};

// ---------- Connexion (JSONP, même script Google que la caisse) ----------
function b2bApi(action, payload) {
  return new Promise((resolve, reject) => {
    const cb = "onB2B_" + action + "_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
    const script = document.createElement("script");
    let fini = false;
    const finir = (fn, val) => { if (fini) return; fini = true; clearTimeout(t); delete window[cb]; script.remove(); fn(val); };
    const t = setTimeout(() => finir(reject, new Error("Google Sheets ne répond pas (internet ?)")), 25000);
    window[cb] = (res) => {
      if (res && res.ok) finir(resolve, res.data);
      else if (res && /unknown action/.test(res.error || "")) finir(reject, new Error("Le script Google de la caisse n'a pas encore la partie B2B : colle le nouveau Code.gs puis « Nouvelle version »."));
      else finir(reject, new Error((res && res.error) || "Réponse invalide"));
    };
    script.onerror = () => finir(reject, new Error("Google Sheets injoignable. Vérifie internet et le déploiement du script."));
    let url = `${SHEET_URL}?action=b2b_${encodeURIComponent(action)}&callback=${cb}`;
    if (payload) url += `&payload=${encodeURIComponent(JSON.stringify(payload))}`;
    script.src = url;
    document.body.appendChild(script);
  });
}

// enregistre plusieurs lignes d'un coup (ex. vente + paiement + dépôt) et met à jour l'affichage local
async function b2bSave(lignes) {
  // grosses opérations : envoyées en plusieurs fois pour ne pas dépasser la longueur d'un lien
  const paquets = [];
  let cur = [];
  lignes.forEach((l) => {
    cur.push(l);
    if (JSON.stringify(cur).length > 1500) { paquets.push(cur); cur = []; }
  });
  if (cur.length) paquets.push(cur);
  for (const p of paquets) await b2bApi("upsert", { lignes: p });
  lignes.forEach(({ feuille, obj }) => {
    const L = b2b.data[feuille];
    const i = L.findIndex((x) => String(x.ID) === String(obj.ID));
    if (i >= 0) L[i] = { ...L[i], ...obj }; else L.push({ ...obj });
  });
  b2bEcrireCache();
}

function b2bLireCache() {
  try { const c = JSON.parse(localStorage.getItem(B2B_CACHE_KEY) || "null"); if (c) b2b.data = { ...b2b.data, ...c }; } catch (e) {}
}
function b2bEcrireCache() {
  try { localStorage.setItem(B2B_CACHE_KEY, JSON.stringify(b2b.data)); } catch (e) {}
}

async function b2bCharger(silencieux) {
  if (b2b.chargement) return;
  b2b.chargement = true;
  b2bEtat("⏳ Mise à jour…");
  try {
    const d = await b2bApi("getAll");
    b2b.data = { ...b2b.data, ...d };
    b2b.statut = "ok";
    b2bEcrireCache();
  } catch (e) {
    b2b.statut = "offline";
    if (!silencieux) alert("⚠️ " + e.message);
  } finally {
    b2b.chargement = false;
    b2bRendre();
    renderCoffreViewIfVisible();
  }
}

function b2bEtat(txt) {
  const el = document.getElementById("b2b-etat");
  if (!el) return;
  el.innerHTML = txt || (b2b.statut === "ok" ? `<span class="text-pos">☁️ À jour</span>`
    : b2b.statut === "offline" ? `<span class="text-neg">⚠️ Hors ligne : dernières données de cet appareil</span>` : "⏳");
}

function renderCoffreViewIfVisible() {
  const v = document.getElementById("view-coffre");
  if (v && !v.classList.contains("hidden")) renderCoffreView();
}

// ---------- Utilitaires ----------
const b2bId = (prefixe) => `${prefixe}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`.toUpperCase();
const b2bNow = () => new Date().toISOString();
const b2bJs = (s) => proEscape(JSON.stringify(String(s ?? "")));
const b2bNum = (v) => Number(v) || 0;
const b2bProduits = (o) => { try { return JSON.parse(o["Produits"] || "[]"); } catch (e) { return []; } };
const b2bClient = (id) => b2b.data.B2B_Clients.find((c) => String(c.ID) === String(id));
const b2bModeLabel = (m) => (B2B_MODES.find((x) => x.v === m) || { l: m || "—" }).l;
const b2bDateFr = (iso) => { const d = new Date(iso); return isNaN(d.getTime()) ? String(iso || "") : d.toLocaleDateString("fr-FR"); };
const b2bWa = (t) => { const k = clientPhoneKey(t); return k.length >= 9 ? "221" + k : ""; };

function b2bTarif(p) {
  const t = b2b.data.B2B_Tarifs.find((x) => String(x.ID) === String(p.id));
  const v = t && t["Prix B2B"] !== "" ? Number(t["Prix B2B"]) : NaN;
  return isNaN(v) ? Number(p.price) || 0 : v;
}

// ce qu'un établissement doit, a acheté, a en dépôt
function b2bStatsClient(id) {
  const ventes = b2b.data.B2B_Ventes.filter((v) => String(v["Client ID"]) === String(id));
  const depots = b2b.data.B2B_Depots.filter((d) => String(d["Client ID"]) === String(id) && d["Statut"] !== "Clôturé");
  let enDepotQte = 0, enDepotValeur = 0;
  depots.forEach((d) => b2bProduits(d).forEach((l) => {
    const r = b2bNum(l.qte) - b2bNum(l.vendus) - b2bNum(l.retournes);
    enDepotQte += r; enDepotValeur += r * b2bNum(l.prix);
  }));
  const dates = ventes.map((v) => v["Date"]).sort();
  return {
    ca: ventes.reduce((s, v) => s + b2bNum(v["Total"]), 0),
    reste: ventes.reduce((s, v) => s + b2bNum(v["Reste"]), 0),
    nbVentes: ventes.length,
    dernier: dates[dates.length - 1] || "",
    enDepotQte, enDepotValeur, depotsOuverts: depots.length
  };
}

// ---------- Stock (même stock que la caisse) ----------
function b2bProduitDe(l) {
  return products.find((x) => x.id === Number(l.productId)) || products.find((x) => proKey(x.name) === proKey(l.nom));
}
// delta négatif = sortie de stock ; renvoie un message d'erreur si stock insuffisant
function b2bVerifierStock(lignes) {
  if (!productsLoadedFromSheet) { fetchStockFromSheet(); return "⏳ Le stock n'est pas encore chargé depuis Google Sheets. Attends quelques secondes et réessaie."; }
  for (const l of lignes) {
    const p = b2bProduitDe(l);
    if (!p) return `« ${l.nom} » n'existe plus dans les produits.`;
    if (!isServiceProduct(p) && b2bNum(l.qte) > (Number(p.stock) || 0)) return `Stock insuffisant pour ${p.name} (reste ${p.stock}, demandé ${l.qte}).`;
  }
  return null;
}
function b2bBougerStock(lignes, sens, motif) {
  lignes.forEach((l) => {
    const p = b2bProduitDe(l);
    const q = b2bNum(l.qte);
    if (!p || isServiceProduct(p) || !q) return;
    const old = Number(p.stock) || 0;
    p.stock = Math.max(0, old + sens * q);
    logStockChangeToSheet({ date: b2bNow(), productId: p.id, productName: p.name, oldStock: old, newStock: p.stock, delta: p.stock - old, reason: motif });
  });
  saveProducts(products);
  sendStockToSheet(products);
  renderProductsForSale();
  renderProductsTable();
  updateNavBadges();
}

// ---------- Navigation ----------
function renderB2BView() {
  b2b.vue = "caisse"; // ✅ 07/12 : à chaque ouverture de B2B, on arrive sur « Caisse & tableau de bord »
  b2bRendre();
  b2bCharger(true);
}

function b2bNav(vue) {
  b2b.vue = vue;
  b2bRendre();
}

function b2bRendre() {
  b2bEtat();
  if (!document.getElementById("view-b2b")) return;
  // ✅ 07/12 : onglets regroupés — « Fiches & carte » (fiches, établissements, revendeurs) et « Caisse & tableau de bord »
  if (b2b.vue === "bord") b2b.vue = "caisse";
  const groupeFiches = ["fiches", "etabs", "revendeurs"].includes(b2b.vue);
  if (groupeFiches) b2b.dernierFiches = b2b.vue;
  const onglet = groupeFiches ? "fiches" : b2b.vue;
  document.querySelectorAll(".b2b-sub-btn").forEach((b) => b.classList.toggle("active", b.dataset.vue === onglet));
  document.getElementById("b2b-seg-fiches")?.classList.toggle("hidden", !groupeFiches);
  document.querySelectorAll(".b2b-seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.sous === b2b.vue));
  const visibles = b2b.vue === "caisse" ? ["caisse", "bord"] : [b2b.vue];
  ["fiches", "etabs", "revendeurs", "depots", "commandes", "caisse", "bord", "tarifs"].forEach((v) =>
    document.getElementById("b2b-" + v)?.classList.toggle("hidden", !visibles.includes(v)));
  if (b2b.vue === "fiches") b2bRendreFiches();
  if (b2b.vue === "etabs") b2bRendreCarte();
  if (b2b.vue === "revendeurs") b2bRendreRevendeurs();
  if (b2b.vue === "depots") b2bRendreDepots();
  if (b2b.vue === "commandes") b2bRendreCommandes();
  if (b2b.vue === "caisse") { b2bRendreCaisse(); b2bRendreBord(); }
  if (b2b.vue === "tarifs") b2bRendreTarifs();
}

// =====================================================================
// FICHES (prospects + clients)
// =====================================================================
function b2bOuvrirFiche(id, typeNouveau) {
  const c = id ? b2bClient(id) : null;
  const $ = (i) => document.getElementById(i);
  $("b2b-fiche-form").classList.remove("hidden");
  $("b2b-f-type").value = c ? b2bType(c) : (typeNouveau || "Établissement");
  $("b2b-f-lat").value = c ? c["Latitude"] || "" : "";
  $("b2b-f-lng").value = c ? c["Longitude"] || "" : "";
  $("b2b-f-lien").value = "";
  $("b2b-f-carte").classList.add("hidden");
  b2b.catAOuvrir = c ? c["Catégorie"] || "" : "";
  b2bTypeChange();
  b2bPosAfficher();
  setTimeout(() => $("b2b-fiche-form").scrollIntoView({ behavior: "smooth", block: "start" }), 30);
  $("b2b-fiche-titre").textContent = c ? "Modifier " + c["Établissement"] : "Nouvelle fiche";
  $("b2b-f-id").value = c ? c.ID : "";
  $("b2b-f-tel").value = c ? c["Téléphone"] : "";
  $("b2b-f-etab").value = c ? c["Établissement"] : "";
  $("b2b-f-resp").value = c ? c["Responsable"] : "";
  $("b2b-f-adresse").value = c ? c["Adresse"] : "";
  $("b2b-f-quartier").value = c ? c["Quartier"] || "" : "";
  $("b2b-f-reseaux").value = c ? c["Réseaux"] || "" : "";
  $("b2b-f-relance").value = c ? String(c["Relance"] || "").slice(0, 10) : "";
  $("b2b-f-statut").value = c ? c["Statut"] : "À contacter";
  $("b2b-f-note").value = c ? c["Note"] : "";
  $("b2b-f-doublon").classList.add("hidden");
  setTimeout(() => $("b2b-f-tel").focus(), 50);
}

function b2bFermerFiche() { document.getElementById("b2b-fiche-form").classList.add("hidden"); }

function b2bVerifTel() {
  const id = document.getElementById("b2b-f-id").value;
  const k = clientPhoneKey(document.getElementById("b2b-f-tel").value);
  const box = document.getElementById("b2b-f-doublon");
  const d = k.length >= 9 ? b2b.data.B2B_Clients.find((c) => clientPhoneKey(c["Téléphone"]) === k && String(c.ID) !== String(id)) : null;
  box.classList.toggle("hidden", !d);
  box.innerHTML = d ? `⚠️ Ce numéro est déjà celui de <strong>${proEscape(d["Établissement"])}</strong>. <button type="button" class="secondary-btn small-btn" onclick="b2bOuvrirFiche(${b2bJs(d.ID)})">Ouvrir sa fiche</button>` : "";
  return d;
}

async function b2bEnregistrerFiche(e) {
  if (e) e.preventDefault();
  const $ = (i) => document.getElementById(i);
  const etab = $("b2b-f-etab").value.trim().replace(/\s+/g, " ");
  const tel = $("b2b-f-tel").value.trim();
  if (!etab) return alert("Le nom de l'établissement est obligatoire.");
  if (b2bVerifTel()) return alert("Ce numéro existe déjà dans une autre fiche.");
  const id = $("b2b-f-id").value || b2bId("B2B");
  const ex = b2bClient(id);
  const obj = {
    ID: id,
    "Établissement": etab,
    "Responsable": $("b2b-f-resp").value.trim(),
    "Téléphone": tel ? formatClientPhone(tel) : "",
    "Adresse": $("b2b-f-adresse").value.trim(),
    "Catégorie": $("b2b-f-cat").value,
    "Quartier": $("b2b-f-quartier").value.trim(),
    "Réseaux": $("b2b-f-reseaux").value.trim(),
    "Relance": $("b2b-f-relance").value,
    "Statut": $("b2b-f-statut").value,
    "Note": $("b2b-f-note").value.trim(),
    "Type": $("b2b-f-type").value,
    "Latitude": $("b2b-f-type").value === "Revendeur" ? "" : $("b2b-f-lat").value,
    "Longitude": $("b2b-f-type").value === "Revendeur" ? "" : $("b2b-f-lng").value,
    "Créé le": ex ? ex["Créé le"] : b2bNow(),
    "Mis à jour": b2bNow()
  };
  try {
    await b2bSave([{ feuille: "B2B_Clients", obj }]);
    b2bFermerFiche();
    b2bRendre();
  } catch (err) { alert("⚠️ " + err.message); }
}

async function b2bChangerStatut(id, statut) {
  const c = b2bClient(id);
  if (!c) return;
  try { await b2bSave([{ feuille: "B2B_Clients", obj: { ...c, "Statut": statut, "Mis à jour": b2bNow() } }]); b2bRendre(); }
  catch (e) { alert("⚠️ " + e.message); }
}

async function b2bSupprimerFiche(id) {
  const c = b2bClient(id);
  if (!c) return;
  const st = b2bStatsClient(id);
  if (st.reste > 0 || st.enDepotQte > 0) return alert(`Impossible : ${c["Établissement"]} a encore ${fmt(st.reste)} FCFA à payer ou ${st.enDepotQte} produit(s) en dépôt.`);
  if (!(await requireDeletePassword(`Supprimer la fiche « ${c["Établissement"]} » ?`))) return;
  try {
    await b2bApi("delete", { feuille: "B2B_Clients", id, code: DELETE_PASSWORD });
    b2b.data.B2B_Clients = b2b.data.B2B_Clients.filter((x) => String(x.ID) !== String(id));
    b2bEcrireCache();
    b2bRendre();
  } catch (e) { alert("⚠️ " + e.message); }
}

function b2bRendreFiches() {
  const box = document.getElementById("b2b-fiches-liste");
  if (!box) return;
  const L = b2b.data.B2B_Clients;
  const compte = (s) => L.filter((c) => !s || c["Statut"] === s).length;
  document.getElementById("b2b-seg-statut").innerHTML = ["", ...B2B_STATUTS].map((s) =>
    `<button class="secondary-btn small-btn ${s === b2b.filtreStatut ? "active" : ""}" onclick="b2b.filtreStatut=${b2bJs(s)};b2bRendreFiches()">${s || "Toutes"} (${compte(s)})</button>`).join("");

  const q = (document.getElementById("b2b-rech").value || "").trim().toLowerCase();
  const qTel = clientPhoneKey(q);
  const liste = L.filter((c) => (!b2b.filtreStatut || c["Statut"] === b2b.filtreStatut) &&
    (!q || [c["Établissement"], c["Responsable"], c["Adresse"], c["Quartier"], c["Catégorie"], c["Réseaux"], c["Note"]].join(" ").toLowerCase().includes(q) ||
      (qTel.length >= 3 && clientPhoneKey(c["Téléphone"]).includes(qTel))))
    .map((c) => ({ c, st: b2bStatsClient(c.ID) }))
    .sort((a, b) => b.st.reste - a.st.reste || b.st.ca - a.st.ca || String(a.c["Établissement"]).localeCompare(String(b.c["Établissement"]), "fr"));

  if (!liste.length) { box.innerHTML = b2bRelancesHtml() + `<div class="task-empty">Aucune fiche trouvée.</div>`; return; }
  box.innerHTML = b2bRelancesHtml() + liste.map(({ c, st }) => b2bCarteHtml(c, st)).join("");
}

// carte d'une fiche (Fiches, Revendeurs)
function b2bCarteHtml(c, st) {
  const k = B2B_STATUT_CLS[c["Statut"]] || "attente";
  const id = b2bJs(c.ID);
  const wa = b2bWa(c["Téléphone"]);
  const rev = b2bType(c) === "Revendeur";
  const opts = B2B_STATUTS.map((s) => `<option ${s === c["Statut"] ? "selected" : ""}>${s}</option>`).join("");
  const rel = b2bRelance(c);
  const lieu = [c["Quartier"], c["Adresse"]].filter(Boolean).join(" – ");
  const dernier = st.dernier ? Math.floor((Date.now() - new Date(st.dernier).getTime()) / 86400000) : null;
  return `<div class="liv-card liv-b-${k}">
    <div class="liv-top">
      <div>
        <div class="liv-nom"><a href="#" class="b2b-nom-lien" onclick="b2bVoirFiche(${id});return false;">${rev ? "🧑‍💼" : "🏪"} ${proEscape(c["Établissement"])}</a></div>
        <div class="b2b-chips">
          <span class="b2b-chip">${rev ? "Revendeur" : "Établissement"}</span>
          ${c["Catégorie"] ? `<span class="b2b-chip">${proEscape(c["Catégorie"])}</span>` : ""}
          ${rel ? `<span class="b2b-chip ${rel.cls}">📅 ${rel.txt}</span>` : ""}
          ${st.depotsOuverts ? `<span class="b2b-chip depot">📦 dépôt en cours</span>` : ""}
        </div>
        ${[c["Responsable"] ? "👤 " + proEscape(c["Responsable"]) : "", c["Téléphone"] ? "📞 " + proEscape(c["Téléphone"]) : "", c["Réseaux"] ? "📱 " + proEscape(c["Réseaux"]) : ""].filter(Boolean).length
          ? `<div class="liv-mut">${[c["Responsable"] ? "👤 " + proEscape(c["Responsable"]) : "", c["Téléphone"] ? "📞 " + proEscape(c["Téléphone"]) : "", c["Réseaux"] ? "📱 " + proEscape(c["Réseaux"]) : ""].filter(Boolean).join(" • ")}</div>`
          : `<div class="liv-mut">📞 pas de numéro</div>`}
        <div class="liv-mut">📍 ${proEscape(lieu || "—")}${!rev && b2bPos(c) ? ` • <a href="#" onclick="b2bVoirSurCarte(${id});return false;">voir sur la carte</a>` : ""}</div>
        ${c["Note"] ? `<div class="liv-mut">📝 ${proEscape(c["Note"])}</div>` : ""}
      </div>
      <div class="liv-prix">
        <span class="badge liv-st-${k}">${proEscape(c["Statut"])}</span>
        ${st.ca ? `<div class="liv-mut">Acheté : ${fmt(st.ca)} F (${st.nbVentes})</div>` : ""}
        ${dernier !== null ? `<div class="liv-mut">Dernier achat : ${dernier === 0 ? "aujourd'hui" : dernier === 1 ? "hier" : `il y a ${dernier} j`}</div>` : ""}
        ${st.enDepotQte ? `<div class="liv-mut">📦 En dépôt : ${st.enDepotQte} pièce(s) • ${fmt(st.enDepotValeur)} F</div>` : ""}
        ${st.reste ? `<div class="text-neg">Doit : ${fmt(st.reste)} F</div>` : ""}
      </div>
    </div>
    <div class="liv-actions">
      <select onchange="b2bChangerStatut(${id}, this.value)">${opts}</select>
      <button class="primary-btn small-btn" onclick="b2bVoirFiche(${id})">📋 Fiche</button>
      <button class="secondary-btn small-btn" onclick="b2bNouveauDepot(${id})">📦 Dépôt</button>
      <button class="secondary-btn small-btn" onclick="b2bNouvelleCommande(${id})">🧾 Commande</button>
      ${st.reste ? `<button class="primary-btn small-btn" onclick="b2bOuvrirPaiement({clientId:${id}})">💵 Encaisser</button>` : ""}
      ${wa ? `<button class="secondary-btn small-btn" onclick="window.open('https://wa.me/${wa}','_blank')" aria-label="WhatsApp">💬</button>` : ""}
      ${c["Téléphone"] ? `<a class="secondary-btn small-btn" href="tel:${proEscape(clientPhoneKey(c["Téléphone"]))}" aria-label="Appeler">📞</a>` : ""}
      <button class="secondary-btn small-btn" onclick="b2bOuvrirFiche(${id})" aria-label="Modifier">✏️</button>
      <button class="small-btn del-row" onclick="b2bSupprimerFiche(${id})" aria-label="Supprimer">🗑️</button>
    </div>
  </div>`;
}

// =====================================================================
// LIGNES PRODUITS (dépôt et commande)
// =====================================================================
function b2bOptionsProduits(sel) {
  return `<option value="">— Produit —</option>` + products.filter((p) => !isServiceProduct(p)).map((p) =>
    `<option value="${p.id}" ${String(p.id) === String(sel) ? "selected" : ""}>${proEscape(p.name)} (pro ${fmt(b2bTarif(p))} F, stock ${p.stock})</option>`).join("");
}
function b2bAjouterLigne(boxId, l = {}) {
  const d = document.createElement("div");
  d.className = "liv-ligne";
  d.innerHTML = `<select onchange="b2bProduitChoisi(this)">${b2bOptionsProduits(l.productId)}</select>
    <input type="number" min="1" value="${l.qte || 1}" oninput="b2bCalculer('${boxId}')" title="Quantité" />
    <input type="number" min="0" value="${l.prix ?? ""}" placeholder="Prix pro" oninput="b2bCalculer('${boxId}')" title="Prix unitaire B2B" />
    <button type="button" class="del-btn" onclick="this.parentElement.remove();b2bCalculer('${boxId}')">✕</button>`;
  document.getElementById(boxId).appendChild(d);
  b2bCalculer(boxId);
}
function b2bProduitChoisi(sel) {
  const p = products.find((x) => String(x.id) === sel.value);
  if (p) sel.parentElement.querySelectorAll("input")[1].value = b2bTarif(p);
  b2bCalculer(sel.closest("[id]").id);
}
function b2bLignes(boxId) {
  return [...document.querySelectorAll(`#${boxId} .liv-ligne`)].map((d) => {
    const p = products.find((x) => String(x.id) === d.querySelector("select").value);
    const [q, pr] = d.querySelectorAll("input");
    return p ? { productId: p.id, nom: p.name, qte: b2bNum(q.value), prix: b2bNum(pr.value) } : null;
  }).filter((l) => l && l.qte > 0);
}
function b2bCalculer(boxId) {
  const total = b2bLignes(boxId).reduce((s, l) => s + l.qte * l.prix, 0);
  const el = document.getElementById(boxId + "-total");
  if (el) el.innerHTML = `Total : <strong>${fmt(total)} FCFA</strong>`;
  if (boxId === "b2b-cmd-lignes") {
    const paye = document.getElementById("b2b-cmd-paye");
    if (paye && !paye.dataset.modifie) paye.value = total;
  }
}
function b2bRemplirSelectClients(selId, choisi) {
  const sel = document.getElementById(selId);
  const L = b2b.data.B2B_Clients.filter((c) => c["Statut"] !== "Pas intéressé")
    .sort((a, b) => String(a["Établissement"]).localeCompare(String(b["Établissement"]), "fr"));
  sel.innerHTML = `<option value="">— Établissement —</option>` + L.map((c) =>
    `<option value="${proEscape(c.ID)}" ${String(c.ID) === String(choisi) ? "selected" : ""}>${proEscape(c["Établissement"])}${c["Statut"] !== "Client" ? " (" + proEscape(c["Statut"]) + ")" : ""}</option>`).join("");
}
function b2bRemplirModes(selId) {
  document.getElementById(selId).innerHTML = B2B_MODES.map((m) => `<option value="${m.v}">${m.l}</option>`).join("");
}
// un prospect qui achète ou prend un dépôt devient « Client »
function b2bDevenirClient(c) {
  return c && c["Statut"] !== "Client" ? [{ feuille: "B2B_Clients", obj: { ...c, "Statut": "Client", "Mis à jour": b2bNow() } }] : [];
}

// =====================================================================
// DÉPÔTS-VENTES
// =====================================================================
function b2bNouveauDepot(clientId) {
  b2b.vue = "depots";
  b2bRendre();
  b2bRemplirSelectClients("b2b-dep-client", clientId);
  document.getElementById("b2b-dep-form").classList.remove("hidden");
  document.getElementById("b2b-dep-lignes").innerHTML = "";
  document.getElementById("b2b-dep-note").value = "";
  b2bAjouterLigne("b2b-dep-lignes");
}

async function b2bEnregistrerDepot() {
  const clientId = document.getElementById("b2b-dep-client").value;
  const c = b2bClient(clientId);
  const lignes = b2bLignes("b2b-dep-lignes");
  if (!c) return alert("Choisis l'établissement.");
  if (!lignes.length) return alert("Ajoute au moins un produit.");
  const err = b2bVerifierStock(lignes);
  if (err) return alert(err);
  const total = lignes.reduce((s, l) => s + l.qte * l.prix, 0);
  if (!confirm(`Déposer ${lignes.reduce((s, l) => s + l.qte, 0)} pièce(s) chez ${c["Établissement"]} (valeur ${fmt(total)} FCFA au prix pro) ?\n\nLe stock sera retiré maintenant.`)) return;
  const id = b2bId("DEP");
  const obj = {
    ID: id, "Date": b2bNow(), "Client ID": c.ID, "Établissement": c["Établissement"],
    "Produits": JSON.stringify(lignes.map((l) => ({ ...l, vendus: 0, retournes: 0 }))),
    "Statut": "En cours", "Note": document.getElementById("b2b-dep-note").value.trim(), "Mis à jour": b2bNow()
  };
  try {
    await b2bSave([{ feuille: "B2B_Depots", obj }, ...b2bDevenirClient(c)]);
    b2bBougerStock(lignes, -1, `Dépôt-vente ${c["Établissement"]} (${id})`);
    document.getElementById("b2b-dep-form").classList.add("hidden");
    b2bRendre();
    b2bChoisirFormat("depot", id);
  } catch (e) { alert("⚠️ " + e.message); }
}

function b2bRendreDepots() {
  const box = document.getElementById("b2b-depots-liste");
  const voirClos = document.getElementById("b2b-dep-clos")?.checked;
  const L = b2b.data.B2B_Depots.filter((d) => voirClos || d["Statut"] !== "Clôturé")
    .sort((a, b) => String(b["Date"]).localeCompare(String(a["Date"])));
  if (!L.length) { box.innerHTML = `<div class="task-empty">Aucun dépôt en cours.</div>`; return; }
  box.innerHTML = L.map((d) => {
    const lignes = b2bProduits(d);
    const id = b2bJs(d.ID);
    const enPoint = b2b.pointDepot === d.ID;
    const restantTot = lignes.reduce((s, l) => s + b2bNum(l.qte) - b2bNum(l.vendus) - b2bNum(l.retournes), 0);
    const rows = lignes.map((l, i) => {
      const r = b2bNum(l.qte) - b2bNum(l.vendus) - b2bNum(l.retournes);
      return `<tr><td>${proEscape(l.nom)}</td><td>${fmt(l.prix)}</td><td>${l.qte}</td><td>${b2bNum(l.vendus)}</td><td>${b2bNum(l.retournes)}</td><td><strong>${r}</strong></td>
        ${enPoint ? `<td><input type="number" min="0" max="${r}" value="0" id="pt-v-${i}" oninput="b2bCalculerPoint()" style="width:64px" /></td>
                     <td><input type="number" min="0" max="${r}" value="0" id="pt-r-${i}" style="width:64px" /></td>` : ""}</tr>`;
    }).join("");
    return `<div class="liv-card ${d["Statut"] === "Clôturé" ? "liv-b-livree" : "liv-b-route"}">
      <div class="liv-top">
        <div><div class="liv-nom">📦 ${proEscape(d["Établissement"])}</div>
          <div class="liv-mut">${proEscape(d.ID)} • déposé le ${b2bDateFr(d["Date"])}${d["Note"] ? " • " + proEscape(d["Note"]) : ""}</div></div>
        <div class="liv-prix">${restantTot} pièce(s) chez eux<div class="liv-mut">${proEscape(d["Statut"])}</div></div>
      </div>
      <table><thead><tr><th>Produit</th><th>Prix pro</th><th>Déposé</th><th>Vendu</th><th>Rendu</th><th>Reste chez eux</th>${enPoint ? "<th>Vendus depuis</th><th>Invendus rendus</th>" : ""}</tr></thead>
        <tbody>${rows}</tbody></table>
      ${enPoint ? `<div class="payment-section">
          <p id="pt-total" class="total-label"></p>
          <div class="form-grid">
            <label>Montant payé maintenant (FCFA)<input type="number" id="pt-paye" min="0" oninput="this.dataset.modifie=1" /></label>
            <label>Mode de paiement<select id="pt-mode"></select></label>
          </div>
          <button class="primary-btn" onclick="b2bValiderPoint(${id})">✅ Valider le point</button>
          <button class="secondary-btn" onclick="b2b.pointDepot=null;b2bRendreDepots()">Annuler</button>
        </div>`
        : `<div class="liv-actions">${d["Statut"] !== "Clôturé" ? `<button class="primary-btn small-btn" onclick="b2bOuvrirPoint(${id})">🧮 Faire le point (vendus / invendus)</button>` : ""}
             <button class="secondary-btn small-btn" onclick="b2bTicketDepot(${id})">🧾 Bon (ticket)</button>
             <button class="secondary-btn small-btn" onclick="b2bA4Depot(${id})">📄 Bon A4 (PDF)</button></div>`}
    </div>`;
  }).join("");
  if (b2b.pointDepot) { b2bRemplirModes("pt-mode"); b2bCalculerPoint(); }
}

function b2bOuvrirPoint(id) { b2b.pointDepot = id; b2bRendreDepots(); }

function b2bCalculerPoint() {
  const d = b2b.data.B2B_Depots.find((x) => x.ID === b2b.pointDepot);
  if (!d) return;
  const total = b2bProduits(d).reduce((s, l, i) => s + b2bNum(document.getElementById("pt-v-" + i)?.value) * b2bNum(l.prix), 0);
  document.getElementById("pt-total").innerHTML = `Ventes à facturer : <strong>${fmt(total)} FCFA</strong>`;
  const paye = document.getElementById("pt-paye");
  if (paye && !paye.dataset.modifie) paye.value = total;
}

async function b2bValiderPoint(id) {
  const d = b2b.data.B2B_Depots.find((x) => x.ID === id);
  const c = d && b2bClient(d["Client ID"]);
  if (!d) return;
  const lignes = b2bProduits(d);
  const vendus = [], rendus = [];
  for (let i = 0; i < lignes.length; i++) {
    const l = lignes[i];
    const r = b2bNum(l.qte) - b2bNum(l.vendus) - b2bNum(l.retournes);
    const v = b2bNum(document.getElementById("pt-v-" + i).value);
    const ret = b2bNum(document.getElementById("pt-r-" + i).value);
    if (v < 0 || ret < 0 || v + ret > r) return alert(`${l.nom} : vendus + rendus (${v + ret}) dépasse ce qui reste chez eux (${r}).`);
    if (v) vendus.push({ ...l, qte: v });
    if (ret) rendus.push({ ...l, qte: ret });
    l.vendus = b2bNum(l.vendus) + v;
    l.retournes = b2bNum(l.retournes) + ret;
  }
  if (!vendus.length && !rendus.length) return alert("Indique au moins un produit vendu ou rendu.");
  const total = vendus.reduce((s, l) => s + l.qte * b2bNum(l.prix), 0);
  const paye = Math.min(total, b2bNum(document.getElementById("pt-paye").value));
  const mode = document.getElementById("pt-mode").value;
  const restant = lignes.reduce((s, l) => s + b2bNum(l.qte) - b2bNum(l.vendus) - b2bNum(l.retournes), 0);

  const resume = (vendus.length ? `• Vendus : ${vendus.map((l) => l.qte + " × " + l.nom).join(", ")} = ${fmt(total)} FCFA (caisse B2B)\n` : "") +
    (total ? `• Payé maintenant : ${fmt(paye)} FCFA${total - paye > 0 ? ` • reste à payer ${fmt(total - paye)} FCFA` : ""}\n` : "") +
    (rendus.length ? `• Invendus remis en stock : ${rendus.map((l) => l.qte + " × " + l.nom).join(", ")}\n` : "") +
    (restant ? `• Restent chez eux : ${restant} pièce(s)` : "• Dépôt clôturé");
  if (!confirm(`Point du dépôt chez ${d["Établissement"]} :\n\n${resume}`)) return;

  const save = [{ feuille: "B2B_Depots", obj: { ...d, "Produits": JSON.stringify(lignes), "Statut": restant ? "En cours" : "Clôturé", "Mis à jour": b2bNow() } }];
  if (vendus.length) {
    const venteId = b2bId("VTE");
    save.push({ feuille: "B2B_Ventes", obj: {
      ID: venteId, "Date": b2bNow(), "Type": "Dépôt-vente", "Client ID": d["Client ID"], "Établissement": d["Établissement"],
      "Produits": JSON.stringify(vendus.map((l) => ({ productId: l.productId, nom: l.nom, qte: l.qte, prix: l.prix }))),
      "Total": total, "Payé": paye, "Reste": total - paye, "Dépôt ID": d.ID, "Note": "" } });
    if (paye > 0) save.push({ feuille: "B2B_Paiements", obj: {
      ID: b2bId("PAY"), "Date": b2bNow(), "Vente ID": venteId, "Client ID": d["Client ID"], "Établissement": d["Établissement"],
      "Montant": paye, "Mode": mode, "Note": "Point de dépôt" } });
  }
  try {
    await b2bSave(save.concat(b2bDevenirClient(c)));
    if (rendus.length) b2bBougerStock(rendus, +1, `Invendus rendus ${d["Établissement"]} (${d.ID})`);
    b2b.pointDepot = null;
    b2bRendre();
    refreshProIfVisible();
    const venteDuPoint = save.find((x) => x.feuille === "B2B_Ventes");
    if (venteDuPoint) b2bChoisirFormat("vente", venteDuPoint.obj.ID);
    else b2bChoisirFormat("depot", d.ID);
  } catch (e) { alert("⚠️ " + e.message); }
}

// =====================================================================
// COMMANDES (vente en gros directe)
// =====================================================================
function b2bNouvelleCommande(clientId) {
  b2b.vue = "commandes";
  b2bRendre();
  b2bRemplirSelectClients("b2b-cmd-client", clientId);
  b2bRemplirModes("b2b-cmd-mode");
  document.getElementById("b2b-cmd-form").classList.remove("hidden");
  document.getElementById("b2b-cmd-lignes").innerHTML = "";
  document.getElementById("b2b-cmd-note").value = "";
  const paye = document.getElementById("b2b-cmd-paye");
  delete paye.dataset.modifie;
  b2bAjouterLigne("b2b-cmd-lignes");
}

async function b2bEnregistrerCommande() {
  const c = b2bClient(document.getElementById("b2b-cmd-client").value);
  const lignes = b2bLignes("b2b-cmd-lignes");
  if (!c) return alert("Choisis l'établissement.");
  if (!lignes.length) return alert("Ajoute au moins un produit.");
  const err = b2bVerifierStock(lignes);
  if (err) return alert(err);
  const total = lignes.reduce((s, l) => s + l.qte * l.prix, 0);
  const paye = Math.min(total, b2bNum(document.getElementById("b2b-cmd-paye").value));
  const mode = document.getElementById("b2b-cmd-mode").value;
  if (!confirm(`Commande de ${c["Établissement"]} : ${fmt(total)} FCFA\nPayé maintenant : ${fmt(paye)} FCFA (${b2bModeLabel(mode)})${total - paye ? `\nReste à payer : ${fmt(total - paye)} FCFA` : ""}\n\nLe stock sera retiré.`)) return;
  const venteId = b2bId("CMD");
  const save = [{ feuille: "B2B_Ventes", obj: {
    ID: venteId, "Date": b2bNow(), "Type": "Commande", "Client ID": c.ID, "Établissement": c["Établissement"],
    "Produits": JSON.stringify(lignes), "Total": total, "Payé": paye, "Reste": total - paye, "Dépôt ID": "",
    "Note": document.getElementById("b2b-cmd-note").value.trim() } }];
  if (paye > 0) save.push({ feuille: "B2B_Paiements", obj: {
    ID: b2bId("PAY"), "Date": b2bNow(), "Vente ID": venteId, "Client ID": c.ID, "Établissement": c["Établissement"],
    "Montant": paye, "Mode": mode, "Note": "À la commande" } });
  try {
    await b2bSave(save.concat(b2bDevenirClient(c)));
    b2bBougerStock(lignes, -1, `Vente en gros ${c["Établissement"]} (${venteId})`);
    document.getElementById("b2b-cmd-form").classList.add("hidden");
    b2bRendre();
    b2bChoisirFormat("vente", venteId);
  } catch (e) { alert("⚠️ " + e.message); }
}

function b2bRendreCommandes() {
  const box = document.getElementById("b2b-ventes-body");
  const f = document.getElementById("b2b-ventes-filtre")?.value || "";
  const L = b2b.data.B2B_Ventes.filter((v) => !f || (f === "impaye" ? b2bNum(v["Reste"]) > 0 : v["Type"] === f))
    .sort((a, b) => String(b["Date"]).localeCompare(String(a["Date"])));
  box.innerHTML = L.length ? L.slice(0, 300).map((v) => `<tr>
      <td>${b2bDateFr(v["Date"])}</td>
      <td>${proEscape(v["Établissement"])}<br><small class="help-text">${proEscape(v["Type"])} • ${proEscape(v.ID)}</small></td>
      <td>${b2bProduits(v).map((l) => `${l.qte} × ${proEscape(l.nom)}`).join("<br>")}</td>
      <td>${fmt(v["Total"])} FCFA</td>
      <td>${fmt(v["Payé"])} FCFA</td>
      <td class="${b2bNum(v["Reste"]) > 0 ? "text-neg" : "text-pos"}">${b2bNum(v["Reste"]) > 0 ? fmt(v["Reste"]) + " FCFA" : "✅ Payé"}</td>
      <td><button class="small-btn" onclick="b2bTicketVente(${b2bJs(v.ID)})">🧾 Ticket</button>
        <button class="small-btn" onclick="b2bA4Vente(${b2bJs(v.ID)})">📄 A4</button>
        ${b2bNum(v["Reste"]) > 0 ? `<button class="small-btn" onclick="b2bOuvrirPaiement({venteId:${b2bJs(v.ID)}})">💵 Encaisser</button>` : ""}</td>
    </tr>`).join("") : `<tr><td colspan="7">Aucune vente B2B.</td></tr>`;
}

// =====================================================================
// TICKETS B2B (même modèle que le ticket de caisse)
// =====================================================================
function b2bInfosEtab(clientId, nomSecours) {
  const c = b2bClient(clientId) || {};
  return [
    ["Établissement", c["Établissement"] || nomSecours],
    ["Responsable", c["Responsable"]],
    ["Téléphone", c["Téléphone"]],
    ["Adresse", c["Adresse"]]
  ];
}

// Facture d'une vente B2B (commande directe ou point de dépôt)
function b2bTicketVente(venteId) {
  const v = b2b.data.B2B_Ventes.find((x) => String(x.ID) === String(venteId));
  if (!v) return;
  const pays = b2b.data.B2B_Paiements.filter((p) => String(p["Vente ID"]) === String(v.ID))
    .sort((a, b) => String(a["Date"]).localeCompare(String(b["Date"])));
  const reste = b2bNum(v["Reste"]);
  const historique = pays.length
    ? pays.map((p) => `<div class="row small"><span>${b2bDateFr(p["Date"])} • ${proEscape(b2bModeLabel(p["Mode"]))}</span><span>${fmt(p["Montant"])} F</span></div>`).join("")
    : `<div class="small muted">Aucun paiement reçu</div>`;
  openTicketWindow(buildTicketHtml({
    titre: v["Type"] === "Commande" ? "FACTURE – VENTE EN GROS" : "FACTURE – DÉPÔT-VENTE",
    numero: v.ID,
    date: v["Date"],
    infos: [...b2bInfosEtab(v["Client ID"], v["Établissement"]), ["Dépôt", v["Dépôt ID"]], ["Note", v["Note"]]],
    lignes: b2bProduits(v).map((l) => ({ nom: l.nom, qte: l.qte, prix: l.prix })),
    recap: [],
    totalLabel: "TOTAL",
    total: v["Total"],
    apresTotal: `<div class="row"><span>Déjà payé</span><span>${fmt(v["Payé"])} F</span></div>` +
      (reste > 0 ? `<div class="encadre">RESTE À PAYER : ${fmt(reste)} FCFA</div>` : `<div class="encadre">✅ FACTURE RÉGLÉE</div>`),
    bloc: `<div class="small fort">Paiements reçus</div>${historique}`,
    noteBas: `<div class="signature"><div>L'établissement</div><div>BSK</div></div>`,
    pied: `<div class="merci">Merci pour votre confiance 🧡</div>`
  }));
}

// Bon de dépôt-vente : produits laissés chez l'établissement et où on en est
function b2bTicketDepot(depotId) {
  const d = b2b.data.B2B_Depots.find((x) => String(x.ID) === String(depotId));
  if (!d) return;
  const lignes = b2bProduits(d);
  const vendus = lignes.reduce((s, l) => s + b2bNum(l.vendus), 0);
  const rendus = lignes.reduce((s, l) => s + b2bNum(l.retournes), 0);
  const restant = lignes.reduce((s, l) => s + b2bNum(l.qte) - b2bNum(l.vendus) - b2bNum(l.retournes), 0);
  const valeurRestante = lignes.reduce((s, l) => s + (b2bNum(l.qte) - b2bNum(l.vendus) - b2bNum(l.retournes)) * b2bNum(l.prix), 0);
  const detail = (vendus || rendus) ? lignes.map((l) => {
    const r = b2bNum(l.qte) - b2bNum(l.vendus) - b2bNum(l.retournes);
    return `<div class="row small"><span>${proEscape(l.nom)}</span><span>vendu ${b2bNum(l.vendus)} • rendu ${b2bNum(l.retournes)} • reste ${r}</span></div>`;
  }).join("") : "";
  openTicketWindow(buildTicketHtml({
    titre: "BON DE DÉPÔT-VENTE",
    numero: d.ID,
    date: d["Date"],
    infos: [...b2bInfosEtab(d["Client ID"], d["Établissement"]), ["Statut", d["Statut"]], ["Note", d["Note"]]],
    lignes: lignes.map((l) => ({ nom: l.nom, qte: l.qte, prix: l.prix })),
    recap: [],
    totalLabel: "VALEUR",
    total: lignes.reduce((s, l) => s + b2bNum(l.qte) * b2bNum(l.prix), 0),
    apresTotal: `<div class="small muted">Prix professionnels BSK. Les produits vendus sont facturés au point de dépôt, les invendus sont repris.</div>` +
      ((vendus || rendus) ? `<div class="row small"><span>Vendus</span><span>${vendus} pièce(s)</span></div><div class="row small"><span>Rendus</span><span>${rendus} pièce(s)</span></div>` : "") +
      `<div class="encadre">RESTENT CHEZ VOUS : ${restant} pièce(s)<br>${fmt(valeurRestante)} FCFA</div>`,
    bloc: detail ? `<div class="small fort">Détail</div>${detail}` : "",
    noteBas: `<div class="signature"><div>L'établissement</div><div>BSK</div></div>`,
    pied: `<div class="merci">Merci pour votre confiance 🧡</div>`
  }));
}

// =====================================================================
// PAIEMENTS (reste à payer)
// =====================================================================
function b2bOuvrirPaiement(cible) {
  b2b.payCible = cible;
  const ventes = b2bVentesCible(cible);
  const reste = ventes.reduce((s, v) => s + b2bNum(v["Reste"]), 0);
  const nom = ventes[0] ? ventes[0]["Établissement"] : "";
  document.getElementById("b2b-pay-titre").textContent = `💵 Encaisser : ${nom}`;
  document.getElementById("b2b-pay-info").innerHTML = `Reste à payer : <strong>${fmt(reste)} FCFA</strong>` +
    (ventes.length > 1 ? `<br><small>${ventes.length} ventes : le paiement règle d'abord les plus anciennes.</small>` : "");
  document.getElementById("b2b-pay-montant").value = reste;
  document.getElementById("b2b-pay-montant").max = reste;
  b2bRemplirModes("b2b-pay-mode");
  document.getElementById("b2b-pay-note").value = "";
  document.getElementById("b2b-pay-modal").classList.remove("hidden");
}
function b2bVentesCible(cible) {
  return b2b.data.B2B_Ventes.filter((v) => b2bNum(v["Reste"]) > 0 &&
    (cible.venteId ? v.ID === cible.venteId : String(v["Client ID"]) === String(cible.clientId)))
    .sort((a, b) => String(a["Date"]).localeCompare(String(b["Date"])));
}
function b2bFermerPaiement() { document.getElementById("b2b-pay-modal").classList.add("hidden"); }

async function b2bValiderPaiement(e) {
  if (e) e.preventDefault();
  const ventes = b2bVentesCible(b2b.payCible || {});
  const reste = ventes.reduce((s, v) => s + b2bNum(v["Reste"]), 0);
  let montant = b2bNum(document.getElementById("b2b-pay-montant").value);
  const mode = document.getElementById("b2b-pay-mode").value;
  const note = document.getElementById("b2b-pay-note").value.trim();
  if (montant <= 0) return alert("Indique un montant.");
  if (montant > reste) return alert(`Le montant dépasse ce qui reste à payer (${fmt(reste)} FCFA).`);
  const save = [];
  for (const v of ventes) {
    if (montant <= 0) break;
    const part = Math.min(montant, b2bNum(v["Reste"]));
    montant -= part;
    save.push({ feuille: "B2B_Ventes", obj: { ...v, "Payé": b2bNum(v["Payé"]) + part, "Reste": b2bNum(v["Reste"]) - part } });
    save.push({ feuille: "B2B_Paiements", obj: { ID: b2bId("PAY"), "Date": b2bNow(), "Vente ID": v.ID, "Client ID": v["Client ID"],
      "Établissement": v["Établissement"], "Montant": part, "Mode": mode, "Note": note || "Règlement" } });
  }
  try {
    await b2bSave(save);
    b2bFermerPaiement();
    b2bRendre();
  } catch (err) { alert("⚠️ " + err.message); }
}

// =====================================================================
// CAISSE B2B (séparée de la caisse boutique) + dépôt au coffre commun
// =====================================================================
const B2B_COFFRE_TAG = "[B2B]";
function isB2BVaultMove(m) { return String(m.motif || "").indexOf(B2B_COFFRE_TAG) === 0; }

function computeCaisseB2B() {
  const especes = b2b.data.B2B_Paiements.filter((p) => p["Mode"] === "cash").reduce((s, p) => s + b2bNum(p["Montant"]), 0);
  const versements = (vault.moves || []).filter((m) => m.type === "deposit" && isB2BVaultMove(m)).reduce((s, m) => s + b2bNum(m.amount), 0);
  return especes - versements;
}

function b2bDeposerCoffre() {
  const solde = computeCaisseB2B();
  openMoneyModal({
    title: "🔐 Dépôt de la caisse B2B dans le coffre",
    info: `Disponible dans la caisse B2B : <strong>${fmt(solde)} FCFA</strong><br><small>Le coffre est le même que celui de la boutique.</small>`,
    amountLabel: "Montant à déposer (FCFA)",
    defaultAmount: solde > 0 ? solde : "",
    motifLabel: "Note (optionnel)",
    motifPlaceholder: "Ex : encaissements B2B de la semaine",
    confirmLabel: "Déposer",
    onConfirm: ({ amount, motif }) => {
      if (!(amount > 0)) return "Indique un montant valide.";
      if (amount > solde) return `La caisse B2B ne contient que ${fmt(solde)} FCFA.`;
      addVaultMove({ at: b2bNow(), type: "deposit", amount, motif: `${B2B_COFFRE_TAG} ${motif || "Dépôt depuis la caisse B2B"}` });
      b2bRendre();
      refreshProIfVisible();
      alert(`✅ ${fmt(amount)} FCFA de la caisse B2B déposés dans le coffre.`);
      return null;
    }
  });
}

function b2bRendreCaisse() {
  const jour = todayLocalStr();
  const duJour = (iso) => dateKeyOf(iso) === jour;
  const pays = b2b.data.B2B_Paiements.filter((p) => duJour(p["Date"]));
  const ventes = b2b.data.B2B_Ventes.filter((v) => duJour(v["Date"]));
  const parMode = {};
  pays.forEach((p) => { parMode[p["Mode"]] = (parMode[p["Mode"]] || 0) + b2bNum(p["Montant"]); });
  const solde = computeCaisseB2B();
  document.getElementById("b2b-caisse-solde").textContent = fmt(solde);
  document.getElementById("b2b-caisse-solde").parentElement.classList.toggle("negative", solde < 0);
  const creances = b2b.data.B2B_Ventes.reduce((s, v) => s + b2bNum(v["Reste"]), 0);
  // ✅ montant dû : produits encore en dépôt-vente chez les établissements et revendeurs
  const enDepot = b2bEnDepot();
  const totalDepot = enDepot.reduce((t, x) => t + x.valeur, 0);
  document.getElementById("b2b-du-total").textContent = fmt(totalDepot);
  document.getElementById("b2b-du-detail").innerHTML = enDepot.length
    ? `${enDepot.reduce((t, x) => t + x.qte, 0)} pièce(s) en dépôt-vente : ` + enDepot.map((x) => `${proEscape(x.nom)} ${fmt(x.valeur)} F (${x.qte})`).join(" • ")
    : "Aucun produit en dépôt-vente pour le moment.";
  document.getElementById("b2b-caisse-kpis").innerHTML =
    `<div class="card"><div class="label">Ventes B2B du jour</div><div class="value">${fmt(ventes.reduce((s, v) => s + b2bNum(v["Total"]), 0))} FCFA</div><div class="sub">${ventes.length} vente(s)</div></div>` +
    `<div class="card"><div class="label">Encaissé aujourd'hui</div><div class="value">${fmt(pays.reduce((s, p) => s + b2bNum(p["Montant"]), 0))} FCFA</div></div>` +
    B2B_MODES.map((m) => `<div class="card"><div class="label">${m.l}</div><div class="value">${fmt(parMode[m.v] || 0)} FCFA</div></div>`).join("") +
    `<div class="card"><div class="label">Reste à encaisser (tous)</div><div class="value text-neg">${fmt(creances)} FCFA</div></div>`;

  document.getElementById("b2b-caisse-ventes").innerHTML = ventes.length ? ventes.map((v) => `<tr>
      <td>${new Date(v["Date"]).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</td>
      <td>${proEscape(v["Établissement"])}<br><small class="help-text">${proEscape(v["Type"])}</small></td>
      <td>${b2bProduits(v).map((l) => `${l.qte} × ${proEscape(l.nom)}`).join("<br>")}</td>
      <td>${fmt(v["Total"])} FCFA</td>
      <td class="${b2bNum(v["Reste"]) > 0 ? "text-neg" : "text-pos"}">${b2bNum(v["Reste"]) > 0 ? "reste " + fmt(v["Reste"]) : "✅ payé"}</td></tr>`).join("")
    : `<tr><td colspan="5">Aucune vente B2B aujourd'hui.</td></tr>`;

  document.getElementById("b2b-caisse-pays").innerHTML = pays.length ? pays.map((p) => `<tr>
      <td>${new Date(p["Date"]).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</td>
      <td>${proEscape(p["Établissement"])}</td><td>${fmt(p["Montant"])} FCFA</td><td>${b2bModeLabel(p["Mode"])}</td><td>${proEscape(p["Note"])}</td></tr>`).join("")
    : `<tr><td colspan="5">Aucun encaissement aujourd'hui.</td></tr>`;
}

// =====================================================================
// TABLEAU DE BORD B2B (code obligatoire)
// =====================================================================
function b2bDeverrouiller(e) {
  if (e) e.preventDefault();
  const input = document.getElementById("b2b-lock-input");
  if (input.value === PRO_PASSWORD) {
    sessionStorage.setItem(PRO_UNLOCK_KEY, "1");
    input.value = "";
    document.getElementById("b2b-lock-error").classList.add("hidden");
    b2bRendre();
  } else {
    input.value = "";
    document.getElementById("b2b-lock-error").classList.remove("hidden");
  }
}

function b2bSetPeriode(p) { b2b.periode = p; b2bRendreBord(); }

function b2bRendreBord() {
  const ok = isProUnlocked();
  document.getElementById("b2b-lock").classList.toggle("hidden", ok);
  document.getElementById("b2b-bord-contenu").classList.toggle("hidden", !ok);
  if (!ok) return;
  document.querySelectorAll(".b2b-period-btn").forEach((b) => b.classList.toggle("active", b.dataset.period === b2b.periode));
  const { from, to } = getProRange(b2b.periode, todayLocalStr());
  const dans = (iso) => { const k = dateKeyOf(iso); return k && k >= from && k <= to; };
  const ventes = b2b.data.B2B_Ventes.filter((v) => dans(v["Date"]));
  const pays = b2b.data.B2B_Paiements.filter((p) => dans(p["Date"]));
  const ca = ventes.reduce((s, v) => s + b2bNum(v["Total"]), 0);
  const creances = b2b.data.B2B_Ventes.reduce((s, v) => s + b2bNum(v["Reste"]), 0);
  // ✅ montant dû : produits encore en dépôt-vente chez les établissements et revendeurs
  const enDepot = b2bEnDepot();
  const totalDepot = enDepot.reduce((t, x) => t + x.valeur, 0);
  document.getElementById("b2b-du-total").textContent = fmt(totalDepot);
  document.getElementById("b2b-du-detail").innerHTML = enDepot.length
    ? `${enDepot.reduce((t, x) => t + x.qte, 0)} pièce(s) en dépôt-vente : ` + enDepot.map((x) => `${proEscape(x.nom)} ${fmt(x.valeur)} F (${x.qte})`).join(" • ")
    : "Aucun produit en dépôt-vente pour le moment.";
  let depotValeur = 0, depotQte = 0;
  b2b.data.B2B_Depots.filter((d) => d["Statut"] !== "Clôturé").forEach((d) => b2bProduits(d).forEach((l) => {
    const r = b2bNum(l.qte) - b2bNum(l.vendus) - b2bNum(l.retournes);
    depotQte += r; depotValeur += r * b2bNum(l.prix);
  }));
  // marge (coût de revient de l'onglet Pro)
  let cout = 0;
  ventes.forEach((v) => b2bProduits(v).forEach((l) => { cout += (getUnitCost(l.nom) || 0) * b2bNum(l.qte); }));
  const fiches = b2b.data.B2B_Clients;
  const nb = (s) => fiches.filter((c) => c["Statut"] === s).length;
  const card = (l, v, sub = "") => `<div class="card"><div class="label">${l}</div><div class="value">${v}</div>${sub ? `<div class="sub">${sub}</div>` : ""}</div>`;
  document.getElementById("b2b-bord-kpis").innerHTML =
    card("CA B2B", fmt(ca) + " FCFA", `${ventes.length} vente(s)`) +
    card("dont commandes", fmt(ventes.filter((v) => v["Type"] === "Commande").reduce((s, v) => s + b2bNum(v["Total"]), 0)) + " FCFA") +
    card("dont dépôts-ventes", fmt(ventes.filter((v) => v["Type"] === "Dépôt-vente").reduce((s, v) => s + b2bNum(v["Total"]), 0)) + " FCFA") +
    card("Marge brute", fmt(ca - cout) + " FCFA", ca ? `${Math.round(((ca - cout) / ca) * 100)}% (coûts de l'onglet Pro)` : "") +
    card("Encaissé", fmt(pays.reduce((s, p) => s + b2bNum(p["Montant"]), 0)) + " FCFA") +
    card("Reste à encaisser (tous)", `<span class="text-neg">${fmt(creances)} FCFA</span>`) +
    card("Marchandise en dépôt", `${fmt(depotQte)} pièce(s)`, `${fmt(depotValeur)} FCFA au prix pro`) +
    card("Caisse B2B", fmt(computeCaisseB2B()) + " FCFA");
  document.getElementById("b2b-bord-funnel").innerHTML =
    B2B_STATUTS.map((s) => card(s, fmt(nb(s)))).join("") +
    card("Taux de conversion", fiches.length ? Math.round((nb("Client") / fiches.length) * 100) + "%" : "—", "prospects devenus clients");

  const parClient = {};
  ventes.forEach((v) => { const k = v["Établissement"]; parClient[k] = parClient[k] || { ca: 0, n: 0 }; parClient[k].ca += b2bNum(v["Total"]); parClient[k].n++; });
  const topC = Object.entries(parClient).sort((a, b) => b[1].ca - a[1].ca).slice(0, 10);
  document.getElementById("b2b-bord-clients").innerHTML = topC.length ? topC.map(([k, v], i) => {
    const c = fiches.find((x) => x["Établissement"] === k);
    return `<tr><td>${i + 1}</td><td>${proEscape(k)}</td><td>${v.n}</td><td>${fmt(v.ca)} FCFA</td><td class="text-neg">${c ? fmt(b2bStatsClient(c.ID).reste) : "—"}</td></tr>`;
  }).join("") : `<tr><td colspan="5">Aucune vente sur la période.</td></tr>`;

  const parProd = {};
  ventes.forEach((v) => b2bProduits(v).forEach((l) => { parProd[l.nom] = parProd[l.nom] || { q: 0, ca: 0 }; parProd[l.nom].q += b2bNum(l.qte); parProd[l.nom].ca += b2bNum(l.qte) * b2bNum(l.prix); }));
  const topP = Object.entries(parProd).sort((a, b) => b[1].q - a[1].q).slice(0, 10);
  document.getElementById("b2b-bord-produits").innerHTML = topP.length ? topP.map(([k, v]) =>
    `<tr><td>${proEscape(k)}</td><td>${v.q}</td><td>${fmt(v.ca)} FCFA</td></tr>`).join("") : `<tr><td colspan="3">—</td></tr>`;
}

// =====================================================================
// TARIFS B2B
// =====================================================================
function b2bRendreTarifs() {
  document.getElementById("b2b-tarifs-body").innerHTML = products.filter((p) => !isServiceProduct(p)).map((p) => {
    const t = b2b.data.B2B_Tarifs.find((x) => String(x.ID) === String(p.id));
    const v = t ? t["Prix B2B"] : "";
    const remise = v !== "" && p.price ? Math.round((1 - Number(v) / p.price) * 100) : null;
    return `<tr><td>${proEscape(p.name)}</td><td>${fmt(p.price)} FCFA</td>
      <td><input type="number" min="0" step="100" value="${v}" placeholder="${p.price}" onchange="b2bEnregistrerTarif(${p.id}, this.value)" /></td>
      <td>${remise !== null ? remise + "%" : `<small class="help-text">prix boutique</small>`}</td><td>${p.stock}</td></tr>`;
  }).join("");
}

async function b2bEnregistrerTarif(productId, valeur) {
  const p = products.find((x) => x.id === productId);
  if (!p) return;
  try {
    await b2bSave([{ feuille: "B2B_Tarifs", obj: { ID: String(p.id), "Produit": p.name, "Prix B2B": valeur === "" ? "" : b2bNum(valeur), "Mis à jour": b2bNow() } }]);
    b2bRendreTarifs();
  } catch (e) { alert("⚠️ " + e.message); }
}

// ---------- Démarrage ----------
document.addEventListener("DOMContentLoaded", () => {
  b2bLireCache();
  b2bCharger(true);
  document.getElementById("b2b-f-tel")?.addEventListener("input", b2bVerifTel);
  document.getElementById("b2b-rech")?.addEventListener("input", b2bRendreFiches);
  document.getElementById("b2b-cmd-paye")?.addEventListener("input", (e) => { e.target.dataset.modifie = "1"; });
  document.getElementById("b2b-pay-modal")?.addEventListener("keydown", (e) => { if (e.key === "Escape") b2bFermerPaiement(); });
  setInterval(() => {
    const v = document.getElementById("view-b2b");
    if (v && !v.classList.contains("hidden")) b2bCharger(true);
  }, 60000);
});

// =====================================================================
// ✅ VENTE EN GROS DEPUIS LA CAISSE : fiche B2B obligatoire (01/12)
// =====================================================================
// En cochant « Vente en gros » dans la caisse, une fenêtre s'ouvre : on choisit l'établissement
// (fiche B2B existante) ou on crée sa fiche. Sans fiche complète, pas de vente en gros.
// La vente reste une vente de la caisse (argent dans la caisse, ventes du jour) mais porte
// le nom de l'établissement ; la fiche passe en statut « Client ».
const GROS_CHAMPS = [
  ["Établissement", "gros-etab"],
  ["Responsable", "gros-resp"],
  ["Téléphone", "gros-tel"],
  ["Adresse", "gros-adresse"]
];
// ✅ seuls le nom de l'établissement et le téléphone sont obligatoires
const GROS_OBLIGATOIRES = ["Établissement", "Téléphone"];
let grosClient = null; // fiche B2B choisie pour la vente en gros en cours

function grosCase() { return document.getElementById("wholesale-mode"); }

function grosBascule(coche) {
  if (coche) grosOuvrir();
  else { grosClient = null; grosMajBandeau(); if (typeof renderCart === "function") renderCart(); }
}

function grosOuvrir() {
  const $ = (i) => document.getElementById(i);
  $("gros-recherche").value = "";
  $("gros-erreur").classList.add("hidden");
  grosRemplirForm(null);
  $("gros-form").classList.add("hidden");
  $("gros-choix").classList.remove("hidden");
  grosChercher();
  $("gros-modal").classList.remove("hidden");
  setTimeout(() => $("gros-recherche").focus(), 50);
}

function grosAnnuler() {
  document.getElementById("gros-modal").classList.add("hidden");
  if (!grosClient) {
    const c = grosCase();
    if (c) c.checked = false;
    if (typeof renderCart === "function") renderCart();
  }
  grosMajBandeau();
}

function grosChercher() {
  const q = sansAccent(document.getElementById("gros-recherche").value.trim());
  const qTel = clientPhoneKey(q);
  const L = (b2b.data.B2B_Clients || [])
    .filter((c) => !q || sansAccent(c["Établissement"]).includes(q) || sansAccent(c["Responsable"]).includes(q) ||
      (qTel.length >= 3 && clientPhoneKey(c["Téléphone"]).includes(qTel)))
    .sort((a, b) => (a["Statut"] === "Client" ? 0 : 1) - (b["Statut"] === "Client" ? 0 : 1) ||
      String(a["Établissement"]).localeCompare(String(b["Établissement"]), "fr"))
    .slice(0, 8);
  const box = document.getElementById("gros-liste");
  box.innerHTML = L.map((c) => {
    const manque = GROS_OBLIGATOIRES.filter((k) => !String(c[k] || "").trim()).map((k) => k.toLowerCase());
    return `<button type="button" onclick="grosChoisir(${b2bJs(c.ID)})">
      <strong>${proEscape(c["Établissement"])}</strong> <small>${proEscape(c["Responsable"] || "")} ${proEscape(c["Téléphone"] || "")}</small>
      ${manque.length ? `<br><small class="text-neg">fiche à compléter : ${manque.join(", ")}</small>` : ""}</button>`;
  }).join("") || `<div class="help-text" style="padding:6px 8px;">${q ? "Aucun établissement trouvé." : "Aucune fiche B2B pour l'instant."}</div>`;
}

function grosRemplirForm(c) {
  const $ = (i) => document.getElementById(i);
  $("gros-id").value = c ? c.ID : "";
  GROS_CHAMPS.forEach(([k, id]) => { $(id).value = c ? c[k] || "" : ""; });
  $("gros-form-titre").textContent = c ? `Fiche de ${c["Établissement"]}` : "Nouvelle fiche B2B";
}

// fiche existante : on l'ouvre pour vérifier / compléter
function grosChoisir(id) {
  const c = b2bClient(id);
  if (!c) return;
  grosRemplirForm(c);
  document.getElementById("gros-choix").classList.add("hidden");
  document.getElementById("gros-form").classList.remove("hidden");
  const vide = GROS_CHAMPS.find(([k]) => GROS_OBLIGATOIRES.includes(k) && !String(c[k] || "").trim());
  setTimeout(() => document.getElementById(vide ? vide[1] : "gros-etab").focus(), 50);
}

function grosNouvelle() {
  const q = document.getElementById("gros-recherche").value.trim();
  grosRemplirForm(null);
  if (q) {
    if (clientPhoneKey(q).length >= 7 && !/[a-zA-Z]/.test(q)) document.getElementById("gros-tel").value = q;
    else document.getElementById("gros-etab").value = q;
  }
  document.getElementById("gros-choix").classList.add("hidden");
  document.getElementById("gros-form").classList.remove("hidden");
  setTimeout(() => document.getElementById("gros-etab").focus(), 50);
}

function grosRetourListe() {
  document.getElementById("gros-form").classList.add("hidden");
  document.getElementById("gros-choix").classList.remove("hidden");
  document.getElementById("gros-erreur").classList.add("hidden");
  grosChercher();
}

async function grosValider(e) {
  if (e) e.preventDefault();
  const $ = (i) => document.getElementById(i);
  const err = (m) => { $("gros-erreur").textContent = m; $("gros-erreur").classList.remove("hidden"); };
  const v = {};
  GROS_CHAMPS.forEach(([k, id]) => { v[k] = $(id).value.trim().replace(/\s+/g, " "); });
  const manque = GROS_OBLIGATOIRES.filter((k) => !v[k]).map((k) => k.toLowerCase());
  if (manque.length) return err(`À remplir obligatoirement : ${manque.join(", ")}.`);
  if (clientPhoneKey(v["Téléphone"]).length < 9) return err("Numéro de téléphone incomplet.");
  const id = $("gros-id").value || b2bId("B2B");
  const doublon = b2b.data.B2B_Clients.find((c) => String(c.ID) !== String(id) && clientPhoneKey(c["Téléphone"]) === clientPhoneKey(v["Téléphone"]));
  if (doublon) return err(`Ce numéro est déjà celui de ${doublon["Établissement"]} : retourne à la liste et choisis cette fiche.`);

  const ex = b2bClient(id);
  const obj = {
    ...(ex || {}),
    ID: id,
    "Établissement": v["Établissement"],
    "Responsable": v["Responsable"],
    "Téléphone": formatClientPhone(v["Téléphone"]),
    "Adresse": v["Adresse"],
    "Statut": "Client",
    "Note": ex ? ex["Note"] || "" : "Créé depuis la caisse (vente en gros)",
    "Créé le": ex ? ex["Créé le"] : b2bNow(),
    "Mis à jour": b2bNow()
  };
  const btn = $("gros-valider");
  btn.disabled = true;
  btn.textContent = "⏳ Enregistrement…";
  try {
    await b2bSave([{ feuille: "B2B_Clients", obj }]);
  } catch (er) {
    btn.disabled = false;
    btn.textContent = "✅ Valider et vendre en gros";
    return err("⚠️ Fiche non enregistrée : " + er.message);
  }
  btn.disabled = false;
  btn.textContent = "✅ Valider et vendre en gros";
  grosClient = b2bClient(id);
  $("gros-modal").classList.add("hidden");
  const c = grosCase();
  if (c) c.checked = true;
  grosMajBandeau();
  if (typeof renderCart === "function") renderCart();
}

function grosMajBandeau() {
  const box = document.getElementById("gros-bandeau");
  if (!box) return;
  if (!grosClient || !grosCase()?.checked) { box.classList.add("hidden"); box.innerHTML = ""; return; }
  box.classList.remove("hidden");
  box.innerHTML = `🏢 Vente en gros pour <strong>${proEscape(grosClient["Établissement"])}</strong>
    <small>(${[grosClient["Responsable"], grosClient["Téléphone"]].filter(Boolean).map(proEscape).join(" • ")})</small>
    <button type="button" class="secondary-btn small-btn" onclick="grosOuvrir()">Changer</button>`;
}

// prix de gros proposé : tarif B2B du produit (onglet B2B → Tarifs), sinon prix boutique
function grosPrixPropose(product) {
  return typeof b2bTarif === "function" ? b2bTarif(product) : Number(product.price) || 0;
}

// une vente en gros n'est possible qu'avec une fiche B2B choisie
function grosPret() {
  if (!grosCase()?.checked) return true;
  if (grosClient) return true;
  alert("🏢 Vente en gros : choisis ou crée d'abord la fiche B2B de l'établissement.");
  grosOuvrir();
  return false;
}

// après la vente : on revient en vente normale pour le client suivant
function grosApresVente() {
  const c = grosCase();
  if (c) c.checked = false;
  grosClient = null;
  grosMajBandeau();
}

document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("gros-recherche")?.addEventListener("input", grosChercher);
  document.getElementById("gros-modal")?.addEventListener("keydown", (e) => { if (e.key === "Escape") grosAnnuler(); });
  // une case restée cochée par le navigateur après un rechargement n'a pas de fiche : on la décoche
  const c = grosCase();
  if (c) c.checked = false;
});


// =====================================================================
// ✅ 05/12 : ÉTABLISSEMENTS (carte de Dakar) et REVENDEURS
// =====================================================================
// Type d'une fiche : « Établissement » (lieu physique, sur la carte) ou « Revendeur » (sans boutique).
// Les anciennes fiches sans type sont des établissements.
const b2bType = (c) => (c && c["Type"] === "Revendeur" ? "Revendeur" : "Établissement");
const B2B_DAKAR = [14.7167, -17.4677];
const B2B_COULEURS = { "À contacter": "#6b7280", "Contacté": "#2563eb", "Intéressé": "#d97706", "Client": "#16a34a", "Pas intéressé": "#dc2626" };

function b2bPos(c) {
  const lat = parseFloat(String(c["Latitude"] || "").replace(",", "."));
  const lng = parseFloat(String(c["Longitude"] || "").replace(",", "."));
  return isFinite(lat) && isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && (lat || lng) ? [lat, lng] : null;
}

// Leaflet (carte OpenStreetMap), chargé seulement quand on ouvre une carte
let b2bLeafletPromesse = null;
function b2bLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (b2bLeafletPromesse) return b2bLeafletPromesse;
  b2bLeafletPromesse = new Promise((ok, ko) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css";
    document.head.appendChild(css);
    const js = document.createElement("script");
    js.src = "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js";
    js.onload = () => ok(window.L);
    js.onerror = () => { b2bLeafletPromesse = null; ko(new Error("Carte indisponible (pas d'internet ?)")); };
    document.head.appendChild(js);
  });
  return b2bLeafletPromesse;
}
function b2bFondCarte(L, carte) {
  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19, attribution: "© OpenStreetMap"
  }).addTo(carte);
}

// ---------- vue carte ----------
const b2bCarteEtat = { carte: null, couche: null, filtre: "", marqueurs: {} };
async function b2bRendreCarte() {
  const etabs = b2b.data.B2B_Clients.filter((c) => b2bType(c) === "Établissement");
  const f = b2bCarteEtat.filtre;
  const compte = (st) => etabs.filter((c) => !st || c["Statut"] === st).length;
  document.getElementById("b2b-carte-seg").innerHTML = ["", ...B2B_STATUTS].map((st) =>
    `<button class="secondary-btn small-btn ${st === f ? "active" : ""}" onclick="b2bCarteEtat.filtre=${b2bJs(st)};b2bRendreCarte()">${st || "Tous"} (${compte(st)})</button>`).join("");
  document.getElementById("b2b-carte-legende").innerHTML = B2B_STATUTS.map((st) =>
    `<span><i style="background:${B2B_COULEURS[st]}"></i>${proEscape(st)}</span>`).join("");
  const visibles = etabs.filter((c) => !f || c["Statut"] === f);
  const avecPos = visibles.filter(b2bPos);
  const sansPos = visibles.filter((c) => !b2bPos(c));
  document.getElementById("b2b-sans-pos").innerHTML = sansPos.length ? `<div class="payment-section" style="margin-top:10px;">
      <h4 style="margin-top:0;">📍 ${sansPos.length} établissement(s) pas encore placé(s) sur la carte</h4>
      <div class="b2b-sans-pos-liste">${sansPos.map((c) => `<div><strong>${proEscape(c["Établissement"])}</strong> <small>${proEscape(c["Adresse"] || "")}</small>
        <button class="secondary-btn small-btn" onclick="b2bOuvrirFiche(${b2bJs(c.ID)})">📍 Placer</button></div>`).join("")}</div>
    </div>` : "";

  let L;
  try { L = await b2bLeaflet(); }
  catch (e) { document.getElementById("b2b-carte").innerHTML = `<div class="task-empty">⚠️ ${proEscape(e.message)}</div>`; return; }
  const div = document.getElementById("b2b-carte");
  if (!b2bCarteEtat.carte || b2bCarteEtat.carte.getContainer() !== div) {
    div.innerHTML = "";
    b2bCarteEtat.carte = L.map(div, { scrollWheelZoom: true }).setView(B2B_DAKAR, 12);
    b2bFondCarte(L, b2bCarteEtat.carte);
    b2bCarteEtat.couche = L.layerGroup().addTo(b2bCarteEtat.carte);
  }
  setTimeout(() => b2bCarteEtat.carte.invalidateSize(), 50); // l'onglet vient d'apparaître
  b2bCarteEtat.couche.clearLayers();
  b2bCarteEtat.marqueurs = {};
  avecPos.forEach((c) => {
    const st = b2bStatsClient(c.ID);
    const pos = b2bPos(c);
    const m = L.circleMarker(pos, { radius: 10, color: "#ffffff", weight: 2, fillColor: B2B_COULEURS[c["Statut"]] || "#6b7280", fillOpacity: 0.95 })
      .bindPopup(`<div class="b2b-popup">
        <strong>${proEscape(c["Établissement"])}</strong><br>
        <span style="color:${B2B_COULEURS[c["Statut"]] || "#6b7280"};font-weight:600;">● ${proEscape(c["Statut"])}</span><br>
        ${c["Responsable"] ? "👤 " + proEscape(c["Responsable"]) + "<br>" : ""}
        ${c["Téléphone"] ? `📞 <a href="tel:${proEscape(clientPhoneKey(c["Téléphone"]))}">${proEscape(c["Téléphone"])}</a><br>` : ""}
        ${c["Adresse"] ? "📍 " + proEscape(c["Adresse"]) + "<br>" : ""}
        ${st.ca ? `Acheté : ${fmt(st.ca)} F<br>` : ""}${st.enDepotQte ? `📦 En dépôt : ${st.enDepotQte} pièce(s)<br>` : ""}${st.reste ? `<span style="color:#b91c1c;">Doit : ${fmt(st.reste)} F</span><br>` : ""}
        <div class="b2b-popup-btns">
          <a href="https://www.google.com/maps/dir/?api=1&destination=${pos[0]},${pos[1]}" target="_blank" rel="noopener">🧭 Itinéraire</a>
          ${b2bWa(c["Téléphone"]) ? `<a href="https://wa.me/${b2bWa(c["Téléphone"])}" target="_blank" rel="noopener">💬 WhatsApp</a>` : ""}
          <a href="#" onclick="b2bVoirFiche(${proEscape(b2bJs(c.ID))});return false;">📋 Fiche</a>
        </div></div>`);
    m.addTo(b2bCarteEtat.couche);
    b2bCarteEtat.marqueurs[c.ID] = m;
  });
  if (b2bCarteEtat.focus && b2bCarteEtat.marqueurs[b2bCarteEtat.focus]) {
    const m = b2bCarteEtat.marqueurs[b2bCarteEtat.focus];
    b2bCarteEtat.carte.setView(m.getLatLng(), 16);
    m.openPopup();
    b2bCarteEtat.focus = null;
  }
}
function b2bVoirSurCarte(id) {
  b2bCarteEtat.filtre = "";
  b2bCarteEtat.focus = id;
  b2bNav("etabs");
}

// ---------- position dans le formulaire ----------
function b2bTypeChange() {
  const rev = document.getElementById("b2b-f-type").value === "Revendeur";
  // catégorie : type d'établissement, ou façon de vendre pour un revendeur
  const sel = document.getElementById("b2b-f-cat");
  const garde = b2b.catAOuvrir !== undefined ? b2b.catAOuvrir : sel.value;
  b2b.catAOuvrir = undefined;
  const L = rev ? B2B_CANAUX : B2B_CATEGORIES;
  sel.innerHTML = `<option value="">—</option>` + L.map((x) => `<option ${x === garde ? "selected" : ""}>${proEscape(x)}</option>`).join("") +
    (garde && !L.includes(garde) ? `<option selected>${proEscape(garde)}</option>` : "");
  document.getElementById("b2b-f-cat-lib").textContent = rev ? "Où vend-il / elle ?" : "Type d'établissement";
  document.getElementById("b2b-f-adresse-lib").textContent = rev ? "Zone / lieu de vente" : "Adresse précise / repère";
  document.getElementById("b2b-f-res-lib").textContent = rev ? "Compte Instagram / TikTok / Snap" : "Instagram / TikTok / page";
  document.getElementById("b2b-quartiers").innerHTML = [...new Set(b2b.data.B2B_Clients.map((c) => c["Quartier"]).filter(Boolean))].sort().map((q) => `<option value="${proEscape(q)}">`).join("");
  document.getElementById("b2b-f-etab-lib").textContent = rev ? "Nom du revendeur *" : "Établissement *";
  document.getElementById("b2b-f-etab").placeholder = rev ? "Ex : Awa Diop (revend sur Instagram)" : "Ex : Salon Beauté Divine";
  document.getElementById("b2b-f-pos-bloc").classList.toggle("hidden", rev);
}
function b2bPosAfficher() {
  const lat = document.getElementById("b2b-f-lat").value, lng = document.getElementById("b2b-f-lng").value;
  document.getElementById("b2b-f-pos-txt").innerHTML = lat && lng
    ? `✅ placé (${Number(lat).toFixed(5)}, ${Number(lng).toFixed(5)}) – <a href="https://www.google.com/maps?q=${lat},${lng}" target="_blank" rel="noopener">vérifier</a>`
    : "pas encore placé";
}
function b2bPosMettre(lat, lng) {
  document.getElementById("b2b-f-lat").value = Number(lat).toFixed(6);
  document.getElementById("b2b-f-lng").value = Number(lng).toFixed(6);
  b2bPosAfficher();
  if (b2bMini.marqueur) b2bMini.marqueur.setLatLng([lat, lng]);
}
function b2bPosEffacer() {
  document.getElementById("b2b-f-lat").value = "";
  document.getElementById("b2b-f-lng").value = "";
  if (b2bMini.marqueur) { b2bMini.marqueur.remove(); b2bMini.marqueur = null; }
  b2bPosAfficher();
}
function b2bPosIci() {
  if (!navigator.geolocation) return alert("Ce téléphone ne donne pas la position.");
  const txt = document.getElementById("b2b-f-pos-txt");
  txt.textContent = "⏳ recherche de la position…";
  navigator.geolocation.getCurrentPosition(
    (p) => { b2bPosMettre(p.coords.latitude, p.coords.longitude); if (p.coords.accuracy > 100) alert(`Position trouvée, mais peu précise (± ${Math.round(p.coords.accuracy)} m). Vérifie-la sur la carte.`); },
    () => { b2bPosAfficher(); alert("Position refusée ou introuvable. Autorise la localisation, ou choisis sur la carte."); },
    { enableHighAccuracy: true, timeout: 15000 }
  );
}
// lien Google Maps / position partagée WhatsApp → coordonnées
function b2bPosLien(t) {
  const v = String(t || "");
  const m = v.match(/@(-?\d+\.\d+),\s*(-?\d+\.\d+)/) || v.match(/[?&](?:q|query|ll|destination)=(-?\d+\.\d+),\s*(-?\d+\.\d+)/) ||
    v.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) || v.match(/^\s*(-?\d{1,2}\.\d+)\s*[,; ]\s*(-?\d{1,3}\.\d+)\s*$/);
  if (m) { b2bPosMettre(parseFloat(m[1]), parseFloat(m[2])); return; }
  if (/goo\.gl|maps\.app/.test(v)) document.getElementById("b2b-f-pos-txt").textContent = "⚠️ lien raccourci : ouvre-le, puis copie le lien complet (ou utilise « Choisir sur la carte »)";
}
const b2bMini = { carte: null, marqueur: null };
async function b2bPosCarte() {
  const div = document.getElementById("b2b-f-carte");
  div.classList.remove("hidden");
  let L;
  try { L = await b2bLeaflet(); } catch (e) { div.innerHTML = `<div class="task-empty">⚠️ ${proEscape(e.message)}</div>`; return; }
  const lat = parseFloat(document.getElementById("b2b-f-lat").value), lng = parseFloat(document.getElementById("b2b-f-lng").value);
  const pos = isFinite(lat) && isFinite(lng) ? [lat, lng] : null;
  if (!b2bMini.carte || b2bMini.carte.getContainer() !== div) {
    div.innerHTML = "";
    b2bMini.carte = L.map(div).setView(pos || B2B_DAKAR, pos ? 16 : 12);
    b2bFondCarte(L, b2bMini.carte);
    b2bMini.carte.on("click", (e) => {
      if (!b2bMini.marqueur) b2bMini.marqueur = L.marker(e.latlng, { draggable: true }).addTo(b2bMini.carte)
        .on("dragend", (ev) => b2bPosMettre(ev.target.getLatLng().lat, ev.target.getLatLng().lng));
      b2bPosMettre(e.latlng.lat, e.latlng.lng);
    });
  } else b2bMini.carte.setView(pos || B2B_DAKAR, pos ? 16 : 12);
  if (b2bMini.marqueur) { b2bMini.marqueur.remove(); b2bMini.marqueur = null; }
  if (pos) b2bMini.marqueur = L.marker(pos, { draggable: true }).addTo(b2bMini.carte)
    .on("dragend", (ev) => b2bPosMettre(ev.target.getLatLng().lat, ev.target.getLatLng().lng));
  setTimeout(() => b2bMini.carte.invalidateSize(), 60);
  const aide = document.getElementById("b2b-f-pos-txt");
  if (!pos) aide.textContent = "touche l'emplacement de l'établissement sur la carte (zoome d'abord)";
}

// ---------- vue revendeurs ----------
function b2bRendreRevendeurs() {
  const box = document.getElementById("b2b-rev-liste");
  if (!box) return;
  const R = b2b.data.B2B_Clients.filter((c) => b2bType(c) === "Revendeur");
  const q = (document.getElementById("b2b-rev-rech").value || "").trim().toLowerCase();
  const qTel = clientPhoneKey(q);
  const stats = R.map((c) => ({ c, st: b2bStatsClient(c.ID) }));
  const tot = stats.reduce((t, x) => ({ ca: t.ca + x.st.ca, reste: t.reste + x.st.reste, dep: t.dep + x.st.enDepotValeur }), { ca: 0, reste: 0, dep: 0 });
  const carte = (l, v, sub = "") => `<div class="card"><div class="label">${l}</div><div class="value">${v}</div>${sub ? `<div class="sub">${sub}</div>` : ""}</div>`;
  document.getElementById("b2b-rev-resume").innerHTML = R.length
    ? carte("Revendeurs", R.length, `${R.filter((c) => c["Statut"] === "Client").length} client(s) actif(s)`) + carte("Ont acheté", fmt(tot.ca) + " F") +
      carte("En dépôt chez eux", fmt(tot.dep) + " F") + carte("Reste à payer", fmt(tot.reste) + " F")
    : "";
  const liste = stats.filter(({ c }) => !q || [c["Établissement"], c["Responsable"], c["Adresse"], c["Quartier"], c["Catégorie"], c["Réseaux"], c["Note"]].join(" ").toLowerCase().includes(q) ||
      (qTel.length >= 3 && clientPhoneKey(c["Téléphone"]).includes(qTel)))
    .sort((a, b) => b.st.reste - a.st.reste || b.st.ca - a.st.ca || String(a.c["Établissement"]).localeCompare(String(b.c["Établissement"]), "fr"));
  box.innerHTML = liste.length ? liste.map(({ c, st }) => b2bCarteHtml(c, st)).join("")
    : `<div class="task-empty">${R.length ? "Aucun revendeur trouvé." : "Aucun revendeur : ajoute les personnes qui revendent tes produits sans boutique (Instagram, WhatsApp, bureau, quartier…)."}</div>`;
}

// =====================================================================
// ✅ 07/12 : « Montant dû » de la caisse B2B = valeur des produits encore en dépôt-vente
// =====================================================================
function b2bEnDepot() {
  const par = new Map();
  b2b.data.B2B_Depots.filter((d) => d["Statut"] !== "Clôturé").forEach((d) => {
    let qte = 0, val = 0;
    b2bProduits(d).forEach((l) => { const r = b2bNum(l.qte) - b2bNum(l.vendus) - b2bNum(l.retournes); if (r > 0) { qte += r; val += r * b2bNum(l.prix); } });
    if (qte <= 0) return;
    const k = String(d["Client ID"] || d["Établissement"]);
    if (!par.has(k)) { const c = b2bClient(d["Client ID"]); par.set(k, { nom: c ? c["Établissement"] : d["Établissement"], qte: 0, valeur: 0 }); }
    const x = par.get(k); x.qte += qte; x.valeur += val;
  });
  return [...par.values()].sort((a, b) => b.valeur - a.valeur);
}


// =====================================================================
// ✅ 07/12 : fiches enrichies (catégorie, quartier, réseaux, relance) + fiche complète
// =====================================================================
const B2B_CATEGORIES = ["Salon de coiffure", "Institut de beauté", "Boutique de cosmétiques", "Boutique de vêtements", "Pharmacie", "Supermarché / alimentation", "Hôtel / restaurant", "Bureau / entreprise", "Autre"];
const B2B_CANAUX = ["Instagram", "TikTok", "WhatsApp (statuts)", "Snapchat", "Bureau / collègues", "Quartier / porte-à-porte", "Marché", "Université / école", "Autre"];

// relance prévue : en retard, aujourd'hui, bientôt
function b2bRelance(c) {
  const j = String(c["Relance"] || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(j)) return null;
  const auj = todayLocalStr();
  const diff = Math.round((new Date(j + "T12:00:00") - new Date(auj + "T12:00:00")) / 86400000);
  if (diff < 0) return { cls: "retard", txt: `relance en retard (${fmtDateFr(j)})`, diff };
  if (diff === 0) return { cls: "auj", txt: "à relancer aujourd'hui", diff };
  return { cls: "", txt: `relance le ${fmtDateFr(j)}`, diff };
}

// fiche complète d'un établissement / revendeur
function b2bVoirFiche(id) {
  const c = b2bClient(id);
  if (!c) return;
  const esc = proEscape;
  const st = b2bStatsClient(id);
  const rev = b2bType(c) === "Revendeur";
  const ventes = b2b.data.B2B_Ventes.filter((v) => String(v["Client ID"]) === String(id));
  const depots = b2b.data.B2B_Depots.filter((d) => String(d["Client ID"]) === String(id));
  const pays = b2b.data.B2B_Paiements.filter((p) => String(p["Client ID"]) === String(id));
  const paye = pays.reduce((t, p) => t + b2bNum(p["Montant"]), 0);
  // produits préférés (ventes)
  const prod = new Map();
  ventes.forEach((v) => b2bProduits(v).forEach((l) => { const k = proKey(l.nom); const x = prod.get(k) || { nom: l.nom, qte: 0 }; x.qte += b2bNum(l.qte); prod.set(k, x); }));
  const top = [...prod.values()].sort((a, b) => b.qte - a.qte).slice(0, 5);
  // historique
  const evts = [
    ...ventes.map((v) => ({ d: v["Date"], ico: v["Type"] === "Dépôt-vente" ? "🧮" : "🧾", txt: `${v["Type"] === "Dépôt-vente" ? "Point de dépôt facturé" : "Commande"} : ${fmt(v["Total"])} F${b2bNum(v["Reste"]) > 0 ? ` <span class="text-neg">(reste ${fmt(v["Reste"])} F)</span>` : " ✅"}`, det: b2bProduits(v).map((l) => `${l.qte} × ${esc(l.nom)}`).join(", "), btn: `<button class="secondary-btn small-btn" title="Ticket" onclick="b2bTicketVente(${b2bJs(v.ID)})">🧾</button> <button class="secondary-btn small-btn" title="PDF A4" onclick="b2bA4Vente(${b2bJs(v.ID)})">📄</button>` })),
    ...depots.map((d) => {
      const tot = b2bProduits(d).reduce((t, l) => t + b2bNum(l.qte), 0);
      const reste = b2bProduits(d).reduce((t, l) => t + b2bNum(l.qte) - b2bNum(l.vendus) - b2bNum(l.retournes), 0);
      return { d: d["Date"], ico: "📦", txt: `Dépôt de ${tot} pièce(s)${d["Statut"] === "Clôturé" ? " (clôturé)" : reste > 0 ? ` – encore ${reste} chez ${rev ? "lui/elle" : "eux"}` : ""}`, det: b2bProduits(d).map((l) => `${l.qte} × ${esc(l.nom)}`).join(", "), btn: `<button class="secondary-btn small-btn" title="Ticket" onclick="b2bTicketDepot(${b2bJs(d.ID)})">🧾</button> <button class="secondary-btn small-btn" title="PDF A4" onclick="b2bA4Depot(${b2bJs(d.ID)})">📄</button>` };
    }),
    ...pays.map((p) => ({ d: p["Date"], ico: "💵", txt: `Paiement de ${fmt(p["Montant"])} F (${esc(b2bModeLabel(p["Mode"]))})`, det: esc(p["Note"] || ""), btn: "" }))
  ].sort((a, b) => String(b.d).localeCompare(String(a.d)));
  const rel = b2bRelance(c);
  const lieu = [c["Quartier"], c["Adresse"]].filter(Boolean).join(" – ");
  const pos = !rev && b2bPos(c);
  const wa = b2bWa(c["Téléphone"]);
  const carte = (l, v, s = "", cls = "") => `<div class="card"><div class="label">${l}</div><div class="value ${cls}" style="font-size:19px;">${v}</div>${s ? `<div class="sub">${s}</div>` : ""}</div>`;
  const ident = b2bJs(id);

  document.getElementById("b2b-fiche-modal")?.remove();
  const m = document.createElement("div");
  m.id = "b2b-fiche-modal";
  m.className = "modal";
  m.onclick = (e) => { if (e.target === m) m.remove(); };
  m.innerHTML = `<div class="modal-content b2b-fiche-complete">
    <div class="b2b-fc-tete">
      <div>
        <h3 style="margin:0;">${rev ? "🧑‍💼" : "🏪"} ${esc(c["Établissement"])}</h3>
        <div class="b2b-chips" style="margin-top:6px;">
          <span class="badge liv-st-${B2B_STATUT_CLS[c["Statut"]] || "attente"}">${esc(c["Statut"])}</span>
          <span class="b2b-chip">${rev ? "Revendeur" : "Établissement"}</span>
          ${c["Catégorie"] ? `<span class="b2b-chip">${esc(c["Catégorie"])}</span>` : ""}
          ${rel ? `<span class="b2b-chip ${rel.cls}">📅 ${rel.txt}</span>` : ""}
        </div>
      </div>
      <button type="button" class="secondary-btn small-btn" onclick="document.getElementById('b2b-fiche-modal').remove()" aria-label="Fermer">✕</button>
    </div>
    <div class="b2b-fc-contact">
      ${c["Responsable"] ? `<div>👤 ${esc(c["Responsable"])}</div>` : ""}
      ${c["Téléphone"] ? `<div>📞 ${esc(c["Téléphone"])}</div>` : ""}
      ${c["Réseaux"] ? `<div>📱 ${esc(c["Réseaux"])}</div>` : ""}
      ${lieu ? `<div>📍 ${esc(lieu)}</div>` : ""}
      <div class="help-text" style="margin:0;">Fiche créée le ${esc(c["Créé le"] ? new Date(c["Créé le"]).toLocaleDateString("fr-FR") : "—")}</div>
      ${c["Note"] ? `<div class="b2b-fc-note">📝 ${esc(c["Note"])}</div>` : ""}
    </div>
    <div class="b2b-fc-btns">
      ${c["Téléphone"] ? `<a class="secondary-btn small-btn" href="tel:${esc(clientPhoneKey(c["Téléphone"]))}">📞 Appeler</a>` : ""}
      ${wa ? `<a class="secondary-btn small-btn" href="https://wa.me/${wa}" target="_blank" rel="noopener">💬 WhatsApp</a>` : ""}
      ${pos ? `<a class="secondary-btn small-btn" href="https://www.google.com/maps/dir/?api=1&destination=${pos[0]},${pos[1]}" target="_blank" rel="noopener">🧭 Itinéraire</a>
        <button class="secondary-btn small-btn" onclick="document.getElementById('b2b-fiche-modal').remove();b2bVoirSurCarte(${ident})">🗺️ Sur la carte</button>` : ""}
      <button class="secondary-btn small-btn" onclick="document.getElementById('b2b-fiche-modal').remove();b2bOuvrirFiche(${ident})">✏️ Modifier</button>
    </div>
    <div class="dashboard-summary" style="margin:12px 0;">
      ${carte("Acheté au total", fmt(st.ca) + " F", `${st.nbVentes} facture(s)${st.nbVentes ? " • panier moyen " + fmt(Math.round(st.ca / st.nbVentes)) + " F" : ""}`)}
      ${carte("Déjà payé", fmt(paye) + " F", pays.length ? `${pays.length} paiement(s)` : "")}
      ${carte("Reste à payer", fmt(st.reste) + " F", "", st.reste ? "text-neg" : "")}
      ${carte("En dépôt chez " + (rev ? "lui / elle" : "eux"), st.enDepotQte + " pièce(s)", fmt(st.enDepotValeur) + " F")}
    </div>
    <div class="b2b-fc-btns">
      <button class="primary-btn small-btn" onclick="document.getElementById('b2b-fiche-modal').remove();b2bNouveauDepot(${ident})">📦 Nouveau dépôt</button>
      <button class="primary-btn small-btn" onclick="document.getElementById('b2b-fiche-modal').remove();b2bNouvelleCommande(${ident})">🧾 Nouvelle commande</button>
      ${st.reste ? `<button class="primary-btn small-btn" onclick="document.getElementById('b2b-fiche-modal').remove();b2bOuvrirPaiement({clientId:${ident}})">💵 Encaisser</button>` : ""}
      ${st.depotsOuverts ? depots.filter((d) => d["Statut"] !== "Clôturé").map((d) => `<button class="secondary-btn small-btn" onclick="document.getElementById('b2b-fiche-modal').remove();b2bNav('depots');b2bOuvrirPoint(${b2bJs(d.ID)})">📋 Faire le point (${esc(new Date(d["Date"]).toLocaleDateString("fr-FR"))})</button>`).join("") : ""}
    </div>
    <div class="b2b-fc-relance">
      <label>📅 Prochaine relance <input type="date" id="b2b-fc-relance" value="${esc(String(c["Relance"] || "").slice(0, 10))}"></label>
      <input type="text" id="b2b-fc-note" placeholder="Ajouter une note (ex : veut des brumes, rappeler après Tabaski)">
      <button class="secondary-btn small-btn" onclick="b2bFicheNoteRelance(${ident})">💾 Enregistrer</button>
    </div>
    ${top.length ? `<p style="margin:10px 0 4px;"><strong>❤️ Ses produits préférés :</strong> ${top.map((p) => `${esc(p.nom)} (${p.qte})`).join(", ")}</p>` : ""}
    <h4 style="margin:14px 0 6px;">🕘 Historique</h4>
    ${evts.length ? `<div class="b2b-fc-histo">${evts.map((e) => `<div class="b2b-fc-evt">
        <span class="b2b-fc-ico">${e.ico}</span>
        <div style="flex:1;min-width:0;"><div><strong>${esc(new Date(e.d).toLocaleDateString("fr-FR"))}</strong> – ${e.txt}</div>${e.det ? `<div class="help-text" style="margin:0;">${e.det}</div>` : ""}</div>
        ${e.btn}
      </div>`).join("")}</div>` : `<div class="task-empty">Pas encore d'achat ni de dépôt.</div>`}
  </div>`;
  document.body.appendChild(m);
}

// note + date de relance depuis la fiche complète
async function b2bFicheNoteRelance(id) {
  const c = b2bClient(id);
  if (!c) return;
  const note = document.getElementById("b2b-fc-note").value.trim();
  const relance = document.getElementById("b2b-fc-relance").value;
  const jour = new Date().toLocaleDateString("fr-FR", { day: "2-digit", month: "2-digit" });
  const obj = { ...c, "Relance": relance, "Mis à jour": b2bNow() };
  if (note) obj["Note"] = `${jour} : ${note}` + (c["Note"] ? " | " + c["Note"] : "");
  try {
    await b2bSave([{ feuille: "B2B_Clients", obj }]);
    b2bRendre();
    b2bVoirFiche(id);
  } catch (e) { alert("⚠️ " + e.message); }
}

// relances du jour / en retard (bandeau en haut des fiches)
function b2bRelancesHtml() {
  const L = b2b.data.B2B_Clients.map((c) => ({ c, r: b2bRelance(c) })).filter((x) => x.r && x.r.diff <= 0)
    .sort((a, b) => a.r.diff - b.r.diff);
  if (!L.length) return "";
  return `<div class="b2b-relances">📅 <strong>${L.length} relance(s) à faire</strong> :
    ${L.map(({ c, r }) => `<button type="button" class="b2b-chip ${r.cls}" onclick="b2bVoirFiche(${b2bJs(c.ID)})">${b2bType(c) === "Revendeur" ? "🧑‍💼" : "🏪"} ${proEscape(c["Établissement"])}${r.diff < 0 ? " (" + -r.diff + " j de retard)" : ""}</button>`).join(" ")}</div>`;
}

// =====================================================================
// 📄 DOCUMENTS A4 EN PDF (08/12) : facture et bon de dépôt-vente
// Au choix avec le ticket 80 mm. Le PDF se télécharge, se partage (WhatsApp…) ou s'imprime.
// =====================================================================
const B2B_HTML2PDF = "https://cdnjs.cloudflare.com/ajax/libs/html2pdf.js/0.10.1/html2pdf.bundle.min.js";

// petite fenêtre « Ticket ou A4 ? » (après un enregistrement)
function b2bChoisirFormat(type, id) {
  document.getElementById("b2b-format-modal")?.remove();
  const quoi = type === "depot" ? "le bon de dépôt" : "la facture";
  const m = document.createElement("div");
  m.id = "b2b-format-modal";
  m.className = "modal";
  m.innerHTML = `<div class="modal-content" style="max-width:380px;text-align:center;">
      <h3>Générer ${quoi}</h3>
      <div class="b2b-format-choix">
        <button type="button" class="secondary-btn" data-f="ticket">🧾<br>Ticket 80 mm</button>
        <button type="button" class="primary-btn" data-f="a4">📄<br>PDF A4</button>
      </div>
      <button type="button" class="link-btn" style="color:#555;margin-top:10px;" data-f="non">Plus tard</button>
    </div>`;
  document.body.appendChild(m);
  m.querySelectorAll("[data-f]").forEach((b) => b.onclick = () => {
    m.remove();
    const f = b.dataset.f;
    if (f === "ticket") (type === "depot" ? b2bTicketDepot : b2bTicketVente)(id);
    if (f === "a4") (type === "depot" ? b2bA4Depot : b2bA4Vente)(id);
  });
}

function b2bA4Page(o) {
  const esc = (v) => proEscape(v == null ? "" : v);
  const d = new Date(o.date || Date.now());
  const dateStr = isNaN(d.getTime()) ? "" : d.toLocaleDateString("fr-FR", { day: "2-digit", month: "long", year: "numeric" });
  const logo = new URL("logo.png", window.location.href).href;
  const client = (o.client || []).filter(([, v]) => v != null && String(v).trim() !== "")
    .map(([l, v]) => `<div><span class="lbl">${esc(l)}</span> ${esc(v)}</div>`).join("");
  const th = o.colonnes.map((c) => `<th class="${c.num ? "num" : ""}">${esc(c.titre)}</th>`).join("");
  const tr = o.lignes.map((l) => `<tr>${o.colonnes.map((c, i) => `<td class="${c.num ? "num" : ""}">${l[i]}</td>`).join("")}</tr>`).join("");
  const totaux = (o.totaux || []).map(([l, v, cls]) => `<tr class="${cls || ""}"><td>${esc(l)}</td><td class="num">${v}</td></tr>`).join("");
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="UTF-8"><title>${esc(o.titre)} ${esc(o.numero)} - BSK</title>
<style>
  @page { size: A4; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #e5e7eb; font-family: Helvetica, Arial, sans-serif; color: #1f2937; font-size: 11.5pt; }
  .page { width: 210mm; min-height: 297mm; margin: 0 auto; background: #fff; padding: 16mm 16mm 14mm; position: relative; }
  .entete { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 3px solid #111; padding-bottom: 10px; }
  .marque { display: flex; gap: 12px; align-items: center; }
  .marque img { width: 62px; height: 62px; border-radius: 12px; object-fit: cover; }
  .marque .nom { font-size: 24pt; font-weight: 800; letter-spacing: 4px; }
  .marque .coord { font-size: 9.5pt; color: #4b5563; line-height: 1.45; }
  .doc { text-align: right; }
  .doc .titre { font-size: 17pt; font-weight: 800; letter-spacing: 1px; }
  .doc .num { font-size: 10.5pt; color: #374151; margin-top: 4px; line-height: 1.5; }
  .blocs { display: flex; gap: 14px; margin: 18px 0 14px; }
  .bloc { flex: 1; border: 1px solid #d1d5db; border-radius: 8px; padding: 10px 12px; font-size: 10.5pt; line-height: 1.55; }
  .bloc h4 { margin: 0 0 4px; font-size: 9pt; text-transform: uppercase; letter-spacing: 1px; color: #6b7280; }
  .lbl { color: #6b7280; }
  table.lignes { width: 100%; border-collapse: collapse; margin-top: 6px; }
  table.lignes th { background: #111; color: #fff; font-size: 9.5pt; text-align: left; padding: 7px 8px; }
  table.lignes td { padding: 7px 8px; border-bottom: 1px solid #e5e7eb; font-size: 10.5pt; }
  table.lignes tr:nth-child(even) td { background: #f9fafb; }
  .num, table.lignes th.num { text-align: right; white-space: nowrap; }
  .bas { display: flex; justify-content: space-between; gap: 18px; margin-top: 14px; align-items: flex-start; }
  .bas .gauche { flex: 1; font-size: 10pt; }
  table.totaux { width: 46%; border-collapse: collapse; }
  table.totaux td { padding: 6px 8px; font-size: 10.5pt; border-bottom: 1px solid #e5e7eb; }
  table.totaux tr.fort td { font-weight: 800; font-size: 12.5pt; border-top: 2px solid #111; border-bottom: none; }
  table.totaux tr.reste td { font-weight: 800; color: #b91c1c; font-size: 12pt; }
  table.totaux tr.ok td { font-weight: 800; color: #047857; }
  .encadre { margin-top: 14px; border: 2px solid #111; border-radius: 8px; padding: 10px 12px; text-align: center; font-weight: 800; font-size: 12.5pt; }
  .note { font-size: 9.5pt; color: #4b5563; margin-top: 10px; line-height: 1.5; }
  .paiements { margin-top: 4px; }
  .paiements div { display: flex; justify-content: space-between; border-bottom: 1px dotted #d1d5db; padding: 3px 0; }
  .signatures { display: flex; justify-content: space-between; margin-top: 34px; }
  .signatures div { width: 44%; border-top: 1px solid #111; padding-top: 6px; text-align: center; font-size: 10pt; height: 70px; }
  .pied { position: absolute; left: 16mm; right: 16mm; bottom: 10mm; text-align: center; font-size: 8.5pt; color: #6b7280; border-top: 1px solid #e5e7eb; padding-top: 6px; }
  @media print { body { background: #fff; } .page { margin: 0; } }
</style></head><body><div class="page" id="page">
  <div class="entete">
    <div class="marque"><img src="${logo}" alt="" crossorigin="anonymous">
      <div><div class="nom">${BOUTIQUE.nom}</div>
        <div class="coord">${esc(BOUTIQUE.adresse)}<br>Tél. / WhatsApp : ${esc(BOUTIQUE.telephone)}<br>${esc(BOUTIQUE.site)}</div></div></div>
    <div class="doc"><div class="titre">${esc(o.titre)}</div>
      <div class="num">N° <strong>${esc(o.numero)}</strong><br>Date : ${esc(dateStr)}${o.sousTitre ? `<br>${esc(o.sousTitre)}` : ""}</div></div>
  </div>
  <div class="blocs">
    <div class="bloc"><h4>${esc(o.clientTitre || "Client")}</h4>${client}</div>
    ${o.blocDroit ? `<div class="bloc"><h4>${esc(o.blocDroit.titre)}</h4>${o.blocDroit.html}</div>` : ""}
  </div>
  <table class="lignes"><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table>
  <div class="bas"><div class="gauche">${o.gauche || ""}</div><table class="totaux">${totaux}</table></div>
  ${o.encadre ? `<div class="encadre">${o.encadre}</div>` : ""}
  ${o.note ? `<div class="note">${o.note}</div>` : ""}
  <div class="signatures"><div>${esc(o.signeGauche || "Le client")}<br><small>(signature)</small></div><div>${BOUTIQUE.nom}<br><small>(signature et cachet)</small></div></div>
  <div class="pied">${BOUTIQUE.nom} • ${esc(BOUTIQUE.adresse)} • ${esc(BOUTIQUE.telephone)} • ${esc(BOUTIQUE.site)} — Merci pour votre confiance</div>
</div></body></html>`;
}

function b2bA4Vente(venteId) {
  const v = b2b.data.B2B_Ventes.find((x) => String(x.ID) === String(venteId));
  if (!v) return;
  const c = b2bClient(v["Client ID"]) || {};
  const pays = b2b.data.B2B_Paiements.filter((p) => String(p["Vente ID"]) === String(v.ID))
    .sort((a, b) => String(a["Date"]).localeCompare(String(b["Date"])));
  const reste = b2bNum(v["Reste"]);
  const lignes = b2bProduits(v);
  const nb = lignes.reduce((s, l) => s + b2bNum(l.qte), 0);
  const html = b2bA4Page({
    titre: "FACTURE",
    sousTitre: v["Type"] === "Commande" ? "Vente en gros" : "Dépôt-vente : produits vendus",
    numero: v.ID,
    date: v["Date"],
    client: [["", c["Établissement"] || v["Établissement"]], ["Responsable :", c["Responsable"]], ["Tél. :", c["Téléphone"]], ["Adresse :", [c["Quartier"], c["Adresse"]].filter(Boolean).join(" – ")]],
    blocDroit: { titre: "Règlement", html: pays.length
      ? `<div class="paiements">${pays.map((p) => `<div><span>${b2bDateFr(p["Date"])} • ${proEscape(b2bModeLabel(p["Mode"]))}</span><strong>${fmt(p["Montant"])} F</strong></div>`).join("")}</div>`
      : `<span class="lbl">Aucun paiement reçu pour l'instant.</span>` },
    colonnes: [{ titre: "Désignation" }, { titre: "Qté", num: 1 }, { titre: "Prix unitaire", num: 1 }, { titre: "Montant", num: 1 }],
    lignes: lignes.map((l) => [proEscape(l.nom), fmt(b2bNum(l.qte)), fmt(b2bNum(l.prix)) + " F", fmt(b2bNum(l.qte) * b2bNum(l.prix)) + " F"]),
    gauche: `<span class="lbl">${nb} article(s)</span>${v["Dépôt ID"] ? `<br><span class="lbl">Dépôt :</span> ${proEscape(v["Dépôt ID"])}` : ""}${v["Note"] ? `<br><span class="lbl">Note :</span> ${proEscape(v["Note"])}` : ""}`,
    totaux: [["Total", fmt(v["Total"]) + " FCFA", "fort"], ["Déjà payé", fmt(v["Payé"]) + " FCFA"],
      reste > 0 ? ["Reste à payer", fmt(reste) + " FCFA", "reste"] : ["Facture réglée", "✓", "ok"]],
    note: "Prix professionnels BSK. Paiement en espèces, Wave ou Orange Money.",
    signeGauche: "L'établissement"
  });
  b2bA4Ouvrir(html, `Facture-BSK-${v.ID}-${proKey(c["Établissement"] || v["Établissement"] || "").replace(/[^a-z0-9]+/g, "-")}.pdf`);
}

function b2bA4Depot(depotId) {
  const d = b2b.data.B2B_Depots.find((x) => String(x.ID) === String(depotId));
  if (!d) return;
  const c = b2bClient(d["Client ID"]) || {};
  const lignes = b2bProduits(d);
  const S = (f) => lignes.reduce((s, l) => s + f(l), 0);
  const reste = (l) => b2bNum(l.qte) - b2bNum(l.vendus) - b2bNum(l.retournes);
  const valeur = S((l) => b2bNum(l.qte) * b2bNum(l.prix));
  const valeurVendue = S((l) => b2bNum(l.vendus) * b2bNum(l.prix));
  const valeurRestante = S((l) => reste(l) * b2bNum(l.prix));
  const html = b2bA4Page({
    titre: "BON DE DÉPÔT-VENTE",
    sousTitre: `Statut : ${d["Statut"] || "En cours"}`,
    numero: d.ID,
    date: d["Date"],
    clientTitre: "Dépositaire",
    client: [["", c["Établissement"] || d["Établissement"]], ["Responsable :", c["Responsable"]], ["Tél. :", c["Téléphone"]], ["Adresse :", [c["Quartier"], c["Adresse"]].filter(Boolean).join(" – ")]],
    blocDroit: { titre: "Situation au " + new Date().toLocaleDateString("fr-FR"), html:
      `<div><span class="lbl">Déposé :</span> ${S((l) => b2bNum(l.qte))} pièce(s)</div>
       <div><span class="lbl">Vendu :</span> ${S((l) => b2bNum(l.vendus))} pièce(s)</div>
       <div><span class="lbl">Rendu :</span> ${S((l) => b2bNum(l.retournes))} pièce(s)</div>
       <div><strong>Reste en dépôt : ${S(reste)} pièce(s)</strong></div>` },
    colonnes: [{ titre: "Produit" }, { titre: "Prix pro", num: 1 }, { titre: "Déposé", num: 1 }, { titre: "Vendu", num: 1 }, { titre: "Rendu", num: 1 }, { titre: "Reste", num: 1 }, { titre: "Valeur du reste", num: 1 }],
    lignes: lignes.map((l) => [proEscape(l.nom), fmt(b2bNum(l.prix)) + " F", b2bNum(l.qte), b2bNum(l.vendus), b2bNum(l.retournes), `<strong>${reste(l)}</strong>`, fmt(reste(l) * b2bNum(l.prix)) + " F"]),
    gauche: d["Note"] ? `<span class="lbl">Note :</span> ${proEscape(d["Note"])}` : "",
    totaux: [["Valeur déposée", fmt(valeur) + " FCFA"], ["Valeur vendue", fmt(valeurVendue) + " FCFA"], ["Valeur restant en dépôt", fmt(valeurRestante) + " FCFA", "fort"]],
    encadre: `RESTENT EN DÉPÔT : ${S(reste)} pièce(s) — ${fmt(valeurRestante)} FCFA`,
    note: "Les produits restent la propriété de BSK jusqu'à leur paiement. Les produits vendus sont facturés lors de chaque point de dépôt ; les invendus sont repris par BSK. Le dépositaire est responsable des produits confiés (perte, casse, vol).",
    signeGauche: "Le dépositaire"
  });
  b2bA4Ouvrir(html, `Depot-BSK-${d.ID}-${proKey(c["Établissement"] || d["Établissement"] || "").replace(/[^a-z0-9]+/g, "-")}.pdf`);
}

// aperçu dans l'app + boutons Télécharger / Partager / Imprimer
function b2bA4Ouvrir(html, nomFichier) {
  document.getElementById("b2b-a4-overlay")?.remove();
  const box = document.createElement("div");
  box.id = "b2b-a4-overlay";
  box.className = "modal";
  const partage = !!(navigator.canShare && window.File);
  box.innerHTML = `<div class="modal-content b2b-a4-content">
      <div class="ticket-overlay-actions">
        <button class="primary-btn" type="button" data-a="pdf">⬇️ Télécharger le PDF</button>
        ${partage ? `<button class="secondary-btn" type="button" data-a="share">📤 Partager (WhatsApp…)</button>` : ""}
        <button class="secondary-btn" type="button" data-a="print">🖨️ Imprimer</button>
        <button class="secondary-btn" type="button" data-a="close">Fermer</button>
      </div>
      <p class="help-text b2b-a4-etat" style="margin:4px 0;"></p>
      <iframe class="b2b-a4-frame" title="Document A4"></iframe>
    </div>`;
  document.body.appendChild(box);
  const frame = box.querySelector("iframe");
  frame.srcdoc = html;
  const etat = box.querySelector(".b2b-a4-etat");
  const occupe = (on, txt) => { box.querySelectorAll("[data-a]").forEach((b) => { if (b.dataset.a !== "close") b.disabled = on; }); etat.textContent = txt || ""; };
  box.querySelector('[data-a="close"]').onclick = () => box.remove();
  box.querySelector('[data-a="print"]').onclick = () => { try { frame.contentWindow.focus(); frame.contentWindow.print(); } catch (e) { const w = window.open("", "_blank"); if (w) { w.document.write(html); w.document.close(); setTimeout(() => w.print(), 400); } } };
  box.querySelector('[data-a="pdf"]').onclick = async () => {
    occupe(true, "⏳ Création du PDF…");
    try { const blob = await b2bA4Blob(frame); b2bTelecharger(blob, nomFichier); occupe(false, "✅ PDF téléchargé : " + nomFichier); }
    catch (e) { occupe(false, "⚠️ PDF impossible (" + e.message + "). Utilise 🖨️ Imprimer → « Enregistrer en PDF »."); }
  };
  const bShare = box.querySelector('[data-a="share"]');
  if (bShare) bShare.onclick = async () => {
    occupe(true, "⏳ Création du PDF…");
    try {
      const blob = await b2bA4Blob(frame);
      const file = new File([blob], nomFichier, { type: "application/pdf" });
      if (navigator.canShare({ files: [file] })) { occupe(false, ""); await navigator.share({ files: [file], title: nomFichier }); }
      else { b2bTelecharger(blob, nomFichier); occupe(false, "Partage non disponible ici : PDF téléchargé."); }
    } catch (e) { occupe(false, e.name === "AbortError" ? "" : "⚠️ " + e.message); }
  };
}

// l'outil PDF est chargé DANS l'aperçu (iframe) : il garde ainsi la mise en page du document
function b2bChargerHtml2pdf(win) {
  if (win.html2pdf) return Promise.resolve(win.html2pdf);
  return new Promise((ok, ko) => {
    const s = win.document.createElement("script");
    s.src = B2B_HTML2PDF;
    s.onload = () => (win.html2pdf ? ok(win.html2pdf) : ko(new Error("outil PDF non chargé")));
    s.onerror = () => ko(new Error("pas d'internet"));
    win.document.head.appendChild(s);
  });
}

async function b2bA4Blob(frame) {
  const win = frame.contentWindow, doc = frame.contentDocument;
  const h2p = await b2bChargerHtml2pdf(win);
  await Promise.all([...doc.images].map((im) => im.complete ? 0 : new Promise((r) => { im.onload = im.onerror = r; })));
  const page = doc.getElementById("page");
  // la page est centrée dans l'aperçu : on la colle en haut à gauche le temps de la capture
  const avant = [doc.body.style.cssText, page.style.cssText, frame.style.width];
  frame.style.width = "794px"; // largeur exacte d'une page A4 : l'outil PDF ne décale plus le document
  doc.body.style.cssText = "margin:0;background:#fff;";
  page.style.cssText = "margin:0;width:794px;min-height:1118px;"; // 1 page A4 pile (sinon une 2e page blanche)
  win.scrollTo(0, 0);
  try {
    return await h2p().set({
      margin: 0,
      image: { type: "jpeg", quality: 0.95 },
      html2canvas: { scale: 2, useCORS: true, backgroundColor: "#ffffff", windowWidth: 794 },
      jsPDF: { unit: "mm", format: "a4", orientation: "portrait" },
      pagebreak: { mode: ["css", "legacy"] }
    }).from(page).outputPdf("blob");
  } finally {
    doc.body.style.cssText = avant[0];
    page.style.cssText = avant[1];
    frame.style.width = avant[2];
  }
}

function b2bTelecharger(blob, nom) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = nom;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
