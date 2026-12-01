// =====================================================================
// ================== PROMOS & RÈGLES DE REMISE (Pro → 🏷️ Promos & remises) ==================
// =====================================================================
// • Promos : un nouveau prix (ou un % de réduction) sur des produits, entre 2 dates
// • Règles de remise par quantité : ex. « 1 à 8 000 F, 2 à 15 000 F »
// • Réglées dans Pro (code 0507), appliquées toutes seules en caisse
// • Enregistrées dans Google Sheets (feuille « Promos », actions promo_get / promo_save du fichier Promos.gs)
//   → les mêmes promos sur tous les appareils. Copie de secours dans ce navigateur.

const PROMO_CACHE_KEY = "bsk_promos_config";

// Règles qui existaient déjà dans la caisse (reprises telles quelles au premier lancement)
const PROMO_CONFIG_DEFAUT = {
  promos: [],
  regles: [
    {
      id: "r-8000", nom: "2 produits à 8 000 F = 15 000 F", actif: true,
      cible: { type: "prix", prix: 8000 }, qte: 2, prixLot: 15000, cumulPromo: false
    },
    {
      id: "r-thiouraye", nom: "2 Thiouraye = 5 000 F", actif: true,
      cible: { type: "nom", texte: "thiouraye", prix: 3000 }, qte: 2, prixLot: 5000, cumulPromo: true
    }
  ]
};

const promoState = {
  config: null,          // { promos: [], regles: [] }
  source: "defaut",      // defaut | local | sheets
  serveur: "inconnu",    // inconnu | ok | absent (Promos.gs pas installé) | hors-ligne
  edition: null          // { genre: "promo" | "regle", id | null }
};

// ---------- Chargement / enregistrement ----------
function promoConfigInitiale() {
  try {
    const c = JSON.parse(localStorage.getItem(PROMO_CACHE_KEY) || "null");
    if (c && Array.isArray(c.promos) && Array.isArray(c.regles)) { promoState.source = "local"; return c; }
  } catch (e) {}
  const config = JSON.parse(JSON.stringify(PROMO_CONFIG_DEFAUT));
  // ancienne promo réglée dans la caisse (gardée seulement sur l'appareil) → reprise
  try {
    const old = JSON.parse(localStorage.getItem("promo") || "{}");
    if (old.start && old.end) {
      if (old.new8000 && Number(old.new8000) !== 8000) config.promos.push({ id: "p-ancienne-8000", nom: "Promo produits à 8 000 F", actif: true, debut: old.start, fin: old.end, cible: { type: "prix", prix: 8000 }, mode: "prix", valeur: Number(old.new8000) });
      if (old.new5000 && Number(old.new5000) !== 5000) config.promos.push({ id: "p-ancienne-5000", nom: "Promo produits à 5 000 F", actif: true, debut: old.start, fin: old.end, cible: { type: "prix", prix: 5000 }, mode: "prix", valeur: Number(old.new5000) });
    }
  } catch (e) {}
  return config;
}

function promoGarderLocal() {
  try { localStorage.setItem(PROMO_CACHE_KEY, JSON.stringify(promoState.config)); } catch (e) {}
}

function promoConfig() {
  if (!promoState.config) promoState.config = promoConfigInitiale();
  return promoState.config;
}

function promoApi(action, payload) {
  return stockJsonp(action, payload, 20000);
}

async function fetchPromosFromSheet() {
  try {
    const r = await promoApi("promo_get", null);
    if (r && r.ok) {
      promoState.serveur = "ok";
      if (r.config && Array.isArray(r.config.promos) && Array.isArray(r.config.regles)) {
        promoState.config = r.config;
        promoState.source = "sheets";
        promoGarderLocal();
      } else if (promoState.source !== "sheets") {
        // feuille vide : on y met la configuration actuelle (règles existantes + ancienne promo de cet appareil)
        promoConfig();
        promoEnregistrer();
        return;
      }
    } else if (r && /unknown action/i.test(r.error || "")) {
      promoState.serveur = "absent";
    }
  } catch (e) {
    promoState.serveur = "hors-ligne";
  }
  promoRafraichirTout();
}

async function promoEnregistrer() {
  promoGarderLocal();
  promoRafraichirTout();
  try {
    const r = await promoApi("promo_save", { code: PRO_PASSWORD, config: promoState.config });
    if (r && r.ok) { promoState.serveur = "ok"; promoState.source = "sheets"; }
    else if (r && /unknown action/i.test(r.error || "")) promoState.serveur = "absent";
    else alert("⚠️ Promos non enregistrées dans Google Sheets : " + ((r && r.error) || "erreur inconnue"));
  } catch (e) {
    promoState.serveur = "hors-ligne";
  }
  promoRafraichirTout();
}

function promoRafraichirTout() {
  if (typeof renderProductsForSale === "function") renderProductsForSale();
  if (typeof renderCart === "function") renderCart();
  renderPromoBandeau();
  if (document.getElementById("view-promos") && !document.getElementById("view-promos").classList.contains("hidden")) renderPromosView();
}

// ---------- Règles de calcul ----------
function promoEnCours(p, quand = new Date()) {
  if (!p.actif || !p.debut || !p.fin) return false;
  const debut = new Date(p.debut + "T00:00:00");
  const fin = new Date(p.fin + "T23:59:59");
  return quand >= debut && quand <= fin;
}

function promoEtat(p) {
  if (!p.actif) return { cls: "off", txt: "⏸️ Arrêtée" };
  const t = todayLocalStr();
  if (p.fin && t > p.fin) return { cls: "fini", txt: "Terminée" };
  if (p.debut && t < p.debut) return { cls: "avenir", txt: "📅 À venir" };
  return { cls: "on", txt: "✅ En cours" };
}

// le produit est-il concerné ? produit = { id, name, price } (prix catalogue)
function promoCibleOk(cible, produit) {
  if (!cible || !produit) return false;
  if (proKey(produit.name) === "couture") return false;
  const prix = Number(produit.price ?? produit.basePrice) || 0;
  if (cible.type === "tous") return true;
  if (cible.type === "prix") return prix === Number(cible.prix);
  if (cible.type === "nom") {
    const okNom = sansAccent(produit.name).includes(sansAccent(cible.texte || "").trim());
    return okNom && (!Number(cible.prix) || prix === Number(cible.prix));
  }
  if (cible.type === "produits") return (cible.ids || []).map(String).includes(String(produit.id ?? produit.productId));
  return false;
}

function promoCibleTexte(cible) {
  if (!cible) return "";
  if (cible.type === "tous") return "tous les produits";
  if (cible.type === "prix") return `produits à ${fmt(cible.prix)} F`;
  if (cible.type === "nom") return `produits dont le nom contient « ${cible.texte} »${Number(cible.prix) ? ` (à ${fmt(cible.prix)} F)` : ""}`;
  if (cible.type === "produits") {
    const noms = (cible.ids || []).map((id) => (products || []).find((p) => String(p.id) === String(id))?.name).filter(Boolean);
    return noms.length ? noms.join(", ") : "aucun produit choisi";
  }
  return "";
}

// promo active pour ce produit (la plus avantageuse si plusieurs)
function promoPourProduit(produit) {
  const base = Number(produit.price) || 0;
  let meilleure = null;
  promoConfig().promos.forEach((p) => {
    if (!promoEnCours(p) || !promoCibleOk(p.cible, produit)) return;
    const prix = promoPrixAvec(p, base);
    if (prix < base && (!meilleure || prix < meilleure.prix)) meilleure = { promo: p, prix };
  });
  return meilleure;
}

function promoPrixAvec(p, base) {
  if (p.mode === "pourcent") return Math.max(0, Math.round((base * (100 - (Number(p.valeur) || 0))) / 100));
  return Math.max(0, Number(p.valeur) || 0);
}

// ✅ appelée par la caisse et les livraisons : prix du produit aujourd'hui
// (avant : seulement les produits à 8 000 et 5 000 F)
function getPromoPrice(basePrice, produit) {
  const p = produit || (products || []).find((x) => Number(x.price) === Number(basePrice) && !isServiceProduct(x));
  if (!p) return basePrice;
  const m = promoPourProduit({ ...p, price: basePrice });
  return m ? m.prix : basePrice;
}

function isPromoActiveNow() {
  return promoConfig().promos.some((p) => promoEnCours(p));
}

// Remises par quantité sur le panier → { total, detail: [{ nom, montant }] }
function calculerReglesRemise(panier) {
  const detail = [];
  let total = 0;
  const pris = new Set(); // une pièce ne compte que pour une seule règle
  promoConfig().regles.forEach((r) => {
    if (!r.actif || !(Number(r.qte) >= 2)) return;
    const unites = [];
    panier.forEach((item, i) => {
      if (item.wholesale) return;
      const produit = { id: item.productId, name: item.name, price: item.basePrice ?? item.price };
      if (!promoCibleOk(r.cible, produit)) return;
      const enPromo = Number(item.price) < Number(item.basePrice ?? item.price);
      if (enPromo && !r.cumulPromo) return;
      for (let u = 0; u < (Number(item.qty) || 0); u++) {
        const k = i + ":" + u;
        if (!pris.has(k)) unites.push({ k, prix: Number(item.price) || 0 });
      }
    });
    unites.sort((a, b) => b.prix - a.prix);
    const n = Math.floor(unites.length / Number(r.qte));
    let remise = 0;
    for (let g = 0; g < n; g++) {
      const lot = unites.slice(g * r.qte, (g + 1) * r.qte);
      const somme = lot.reduce((s, x) => s + x.prix, 0);
      const gain = Math.max(0, somme - (Number(r.prixLot) || 0));
      if (gain > 0) { remise += gain; lot.forEach((x) => pris.add(x.k)); }
    }
    if (remise > 0) { detail.push({ nom: r.nom || regleResume(r), montant: remise }); total += remise; }
  });
  return { total, detail };
}

function regleResume(r) {
  const prixUnit = r.cible?.type === "prix" || (r.cible?.type === "nom" && Number(r.cible.prix)) ? Number(r.cible.prix) : 0;
  return `${r.qte} pour ${fmt(r.prixLot)} F` + (prixUnit ? ` (au lieu de ${fmt(prixUnit * r.qte)} F)` : "");
}

// ---------- Caisse : bandeau des promos du jour ----------
function renderPromoBandeau() {
  const box = document.getElementById("promo-bandeau");
  if (!box) return;
  const c = promoConfig();
  const promos = c.promos.filter((p) => promoEnCours(p));
  const regles = c.regles.filter((r) => r.actif);
  if (!promos.length && !regles.length) { box.innerHTML = `<span class="help-text">Aucune promo en cours.</span>`; return; }
  box.innerHTML =
    promos.map((p) => `<span class="promo-chip on">🏷️ ${proEscape(p.nom)} <small>jusqu'au ${fmtDateFr(p.fin)}</small></span>`).join("") +
    regles.map((r) => `<span class="promo-chip">🛍️ ${proEscape(r.nom || regleResume(r))}</span>`).join("") +
    (promoState.serveur === "absent" ? `<div class="help-text text-neg">⚠️ Promos gardées seulement sur cet appareil : installe Promos.gs dans Apps Script.</div>` : "");
}

// =====================================================================
// ================== PRO → 🏷️ PROMOS & REMISES ==================
// =====================================================================
function renderPromosView() {
  const box = document.getElementById("promos-content");
  if (!box) return;
  const c = promoConfig();

  // remises « promo / règles » accordées ce mois (enregistrées sur les ventes)
  const { from, to } = getProRange("month", todayLocalStr());
  const ventesMois = (sales || []).filter((s) => { const k = dateKeyOf(s.date); return k && k >= from && k <= to && !isRefundSale(s); });
  const remisesMois = ventesMois.reduce((s, v) => s + (Number(v.promoDiscount) || 0), 0);
  const nbVentesRemise = ventesMois.filter((v) => Number(v.promoDiscount) > 0).length;

  const statut = promoState.serveur === "ok"
    ? `<span class="text-pos">☁️ Enregistré dans Google Sheets (le même sur tous les appareils)</span>`
    : promoState.serveur === "absent"
      ? `<span class="text-neg">⚠️ Promos.gs n'est pas encore installé dans Apps Script : les promos sont gardées seulement sur cet appareil.</span>`
      : promoState.serveur === "hors-ligne"
        ? `<span class="text-neg">⚠️ Google Sheets ne répond pas : promos gardées sur cet appareil, envoyées au prochain enregistrement.</span>`
        : `<span>⏳ Chargement…</span>`;

  const carte = (label, valeur, sub = "") => `<div class="card"><div class="label">${label}</div><div class="value">${valeur}</div>${sub ? `<div class="label">${sub}</div>` : ""}</div>`;

  document.getElementById("promos-kpis").innerHTML =
    carte("Promos en cours", fmt(c.promos.filter((p) => promoEnCours(p)).length), `${c.promos.length} au total`) +
    carte("Règles de remise actives", fmt(c.regles.filter((r) => r.actif).length), `${c.regles.length} au total`) +
    carte("Remises « 2 pour… » ce mois", fmt(remisesMois) + " FCFA", `${nbVentesRemise} vente(s)`);
  document.getElementById("promos-statut").innerHTML = statut;

  // ----- Promos -----
  const ordre = { on: 0, avenir: 1, off: 2, fini: 3 };
  const promos = c.promos.slice().sort((a, b) => ordre[promoEtat(a).cls] - ordre[promoEtat(b).cls] || String(b.debut).localeCompare(String(a.debut)));
  document.getElementById("promos-liste").innerHTML = promos.length ? promos.map((p) => {
    const e = promoEtat(p);
    const exemples = (products || []).filter((x) => !isServiceProduct(x) && promoCibleOk(p.cible, x)).slice(0, 3)
      .map((x) => `${proEscape(x.name)} : <s>${fmt(x.price)}</s> → <strong>${fmt(promoPrixAvec(p, Number(x.price) || 0))} F</strong>`);
    return `<div class="promo-carte ${e.cls}">
      <div class="promo-carte-haut">
        <strong>${proEscape(p.nom)}</strong>
        <span class="promo-etat ${e.cls}">${e.txt}</span>
      </div>
      <div class="help-text">Du ${p.debut ? fmtDateFr(p.debut) : "?"} au ${p.fin ? fmtDateFr(p.fin) : "?"} • ${proEscape(promoCibleTexte(p.cible))}</div>
      <div>${p.mode === "pourcent" ? `<strong>−${fmt(p.valeur)} %</strong>` : `Nouveau prix : <strong>${fmt(p.valeur)} F</strong>`}</div>
      ${exemples.length ? `<div class="help-text">${exemples.join(" • ")}</div>` : `<div class="help-text text-neg">Aucun produit concerné.</div>`}
      <div class="promo-actions">
        <button class="small-btn" onclick="promoBasculer('promo','${p.id}')">${p.actif ? "⏸️ Arrêter" : "▶️ Activer"}</button>
        <button class="small-btn" onclick="promoOuvrirForm('promo','${p.id}')">✏️ Modifier</button>
        <button class="small-btn danger-btn" onclick="promoSupprimer('promo','${p.id}')">🗑️</button>
      </div>
    </div>`;
  }).join("") : `<p class="help-text">Aucune promo. Clique sur « ➕ Nouvelle promo ».</p>`;

  // ----- Règles -----
  document.getElementById("regles-liste").innerHTML = c.regles.length ? c.regles.map((r) => `
    <div class="promo-carte ${r.actif ? "on" : "off"}">
      <div class="promo-carte-haut">
        <strong>${proEscape(r.nom || regleResume(r))}</strong>
        <span class="promo-etat ${r.actif ? "on" : "off"}">${r.actif ? "✅ Active" : "⏸️ Arrêtée"}</span>
      </div>
      <div class="help-text">${proEscape(promoCibleTexte(r.cible))} • <strong>${r.qte} pour ${fmt(r.prixLot)} F</strong>${regleExempleTexte(r)}</div>
      <div class="help-text">${r.cumulPromo ? "Compte aussi les produits déjà en promo." : "Ne s'applique pas aux produits déjà en promo."}</div>
      <div class="promo-actions">
        <button class="small-btn" onclick="promoBasculer('regle','${r.id}')">${r.actif ? "⏸️ Arrêter" : "▶️ Activer"}</button>
        <button class="small-btn" onclick="promoOuvrirForm('regle','${r.id}')">✏️ Modifier</button>
        <button class="small-btn danger-btn" onclick="promoSupprimer('regle','${r.id}')">🗑️</button>
      </div>
    </div>`).join("") : `<p class="help-text">Aucune règle. Clique sur « ➕ Nouvelle règle ».</p>`;

  renderPromoForm();
}

function regleExempleTexte(r) {
  const ex = (products || []).find((x) => !isServiceProduct(x) && promoCibleOk(r.cible, x));
  if (!ex) return "";
  const avant = (Number(ex.price) || 0) * r.qte;
  return avant > r.prixLot ? ` <small>(ex. ${r.qte} × ${proEscape(ex.name)} : ${fmt(avant)} → ${fmt(r.prixLot)} F, −${fmt(avant - r.prixLot)} F)</small>` : "";
}

// ---------- Formulaire (ajout / modification) ----------
function promoOuvrirForm(genre, id = null) {
  promoState.edition = { genre, id };
  renderPromoForm();
  setTimeout(() => document.getElementById("promo-form")?.scrollIntoView?.({ behavior: "smooth", block: "start" }), 50);
}

function promoFermerForm() {
  promoState.edition = null;
  renderPromoForm();
}

function renderPromoForm() {
  const box = document.getElementById("promo-form");
  if (!box) return;
  const ed = promoState.edition;
  if (!ed) { box.classList.add("hidden"); box.innerHTML = ""; return; }
  const c = promoConfig();
  const liste = ed.genre === "promo" ? c.promos : c.regles;
  const x = ed.id ? liste.find((o) => o.id === ed.id) : null;
  const aujourd = todayLocalStr();
  const fin7 = toLocalDateStr(new Date(Date.now() + 7 * 86400000));
  const cible = x?.cible || { type: "prix", prix: 8000 };
  const prixCatalogue = [...new Set((products || []).filter((p) => !isServiceProduct(p)).map((p) => Number(p.price) || 0))].sort((a, b) => b - a);
  const choisis = (cible.ids || []).map(String);

  box.classList.remove("hidden");
  box.innerHTML = `
    <h3 style="margin-top:0;">${x ? "✏️ Modifier" : "➕ Nouvelle"} ${ed.genre === "promo" ? "promo" : "règle de remise"}</h3>
    <label>Nom <input type="text" id="pf-nom" value="${proEscape(x?.nom || "")}" placeholder="${ed.genre === "promo" ? "Ex : Tabaski, Black Friday…" : "Ex : 2 brumes = 15 000 F"}" /></label>

    <div class="pf-bloc">
      <div class="pf-titre">Produits concernés</div>
      <select id="pf-cible" onchange="promoFormCible()">
        <option value="prix" ${cible.type === "prix" ? "selected" : ""}>Tous les produits à un même prix</option>
        <option value="nom" ${cible.type === "nom" ? "selected" : ""}>Produits dont le nom contient…</option>
        <option value="produits" ${cible.type === "produits" ? "selected" : ""}>Produits choisis un par un</option>
        <option value="tous" ${cible.type === "tous" ? "selected" : ""}>Toute la boutique</option>
      </select>
      <div id="pf-cible-prix" class="pf-sous">
        <label>Prix catalogue
          <select id="pf-prix">${prixCatalogue.map((v) => `<option value="${v}" ${Number(cible.prix) === v ? "selected" : ""}>${fmt(v)} F</option>`).join("")}</select>
        </label>
      </div>
      <div id="pf-cible-nom" class="pf-sous">
        <label>Le nom contient <input type="text" id="pf-texte" value="${proEscape(cible.texte || "")}" placeholder="Ex : brume, musc, thiouraye" /></label>
      </div>
      <div id="pf-cible-produits" class="pf-sous pf-produits">
        ${(products || []).filter((p) => !isServiceProduct(p)).map((p) => `
          <label class="pf-produit"><input type="checkbox" value="${proEscape(String(p.id))}" ${choisis.includes(String(p.id)) ? "checked" : ""} onchange="promoFormApercu()" /> ${proEscape(p.name)} <small>${fmt(p.price)} F</small></label>`).join("")}
      </div>
    </div>

    ${ed.genre === "promo" ? `
      <div class="pf-bloc">
        <div class="pf-titre">Réduction</div>
        <div class="pay-modes pf-modes">
          <button type="button" class="pay-mode ${x?.mode !== "pourcent" ? "active" : ""}" data-mode="prix" onclick="promoFormMode('prix')">Nouveau prix</button>
          <button type="button" class="pay-mode ${x?.mode === "pourcent" ? "active" : ""}" data-mode="pourcent" onclick="promoFormMode('pourcent')">% de réduction</button>
        </div>
        <input type="hidden" id="pf-mode" value="${x?.mode === "pourcent" ? "pourcent" : "prix"}" />
        <label><span id="pf-valeur-label">${x?.mode === "pourcent" ? "Réduction (%)" : "Nouveau prix (FCFA)"}</span>
          <input type="number" id="pf-valeur" min="0" step="${x?.mode === "pourcent" ? 1 : 500}" value="${x ? x.valeur : 7000}" inputmode="numeric" oninput="promoFormApercu()" /></label>
      </div>
      <div class="pf-bloc pf-dates">
        <label>Du <input type="date" id="pf-debut" value="${x?.debut || aujourd}" /></label>
        <label>Au <input type="date" id="pf-fin" value="${x?.fin || fin7}" /></label>
      </div>` : `
      <div class="pf-bloc">
        <div class="pf-titre">Remise par quantité</div>
        <div class="pf-dates">
          <label>Nombre d'articles <input type="number" id="pf-qte" min="2" step="1" value="${x ? x.qte : 2}" inputmode="numeric" oninput="promoFormApercu()" /></label>
          <label>Prix pour ce nombre (FCFA) <input type="number" id="pf-lot" min="0" step="500" value="${x ? x.prixLot : 15000}" inputmode="numeric" oninput="promoFormApercu()" /></label>
        </div>
        <label class="pf-check"><input type="checkbox" id="pf-cumul" ${x?.cumulPromo ? "checked" : ""} /> Compter aussi les produits déjà en promo</label>
        <p class="help-text">Exemple : 1 à 8 000 F, 2 à 15 000 F → « 2 » articles pour « 15 000 ». Avec 3 articles : 15 000 + 8 000. Avec 4 : 2 × 15 000.</p>
      </div>`}
    <div id="pf-apercu" class="pf-apercu"></div>
    <p id="pf-erreur" class="pro-error hidden"></p>
    <div class="modal-actions">
      <button type="button" class="primary-btn" style="margin-top:0;" onclick="promoValiderForm()">Enregistrer</button>
      <button type="button" class="secondary-btn" style="margin-top:0;" onclick="promoFermerForm()">Annuler</button>
    </div>`;
  ["pf-prix", "pf-texte", "pf-cible"].forEach((id) => document.getElementById(id)?.addEventListener("input", promoFormApercu));
  promoFormCible();
}

function promoFormMode(mode) {
  document.getElementById("pf-mode").value = mode;
  document.querySelectorAll(".pf-modes .pay-mode").forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
  const lab = document.getElementById("pf-valeur-label");
  const inp = document.getElementById("pf-valeur");
  lab.textContent = mode === "pourcent" ? "Réduction (%)" : "Nouveau prix (FCFA)";
  inp.step = mode === "pourcent" ? 1 : 500;
  if (mode === "pourcent" && Number(inp.value) > 100) inp.value = 10;
  promoFormApercu();
}

function promoFormCible() {
  const t = document.getElementById("pf-cible")?.value;
  ["prix", "nom", "produits"].forEach((k) => document.getElementById("pf-cible-" + k)?.classList.toggle("hidden", t !== k));
  promoFormApercu();
}

function promoFormLireCible() {
  const type = document.getElementById("pf-cible").value;
  if (type === "prix") return { type, prix: Number(document.getElementById("pf-prix").value) || 0 };
  if (type === "nom") return { type, texte: document.getElementById("pf-texte").value.trim() };
  if (type === "produits") return { type, ids: [...document.querySelectorAll("#pf-cible-produits input:checked")].map((i) => i.value) };
  return { type: "tous" };
}

function promoFormApercu() {
  const out = document.getElementById("pf-apercu");
  if (!out || !promoState.edition) return;
  const cible = promoFormLireCible();
  const concernes = (products || []).filter((p) => !isServiceProduct(p) && promoCibleOk(cible, p));
  if (!concernes.length) { out.innerHTML = `<span class="text-neg">Aucun produit concerné pour l'instant.</span>`; return; }
  if (promoState.edition.genre === "promo") {
    const p = { mode: document.getElementById("pf-mode").value, valeur: Number(document.getElementById("pf-valeur").value) || 0 };
    out.innerHTML = `<strong>${concernes.length} produit(s) :</strong> ` + concernes.slice(0, 6).map((x) =>
      `${proEscape(x.name)} <s>${fmt(x.price)}</s> → <strong>${fmt(promoPrixAvec(p, Number(x.price) || 0))} F</strong>`).join(" • ") + (concernes.length > 6 ? " …" : "");
  } else {
    const qte = Number(document.getElementById("pf-qte").value) || 0;
    const lot = Number(document.getElementById("pf-lot").value) || 0;
    const ex = concernes[0];
    const avant = (Number(ex.price) || 0) * qte;
    out.innerHTML = `<strong>${concernes.length} produit(s)</strong> (${concernes.slice(0, 4).map((x) => proEscape(x.name)).join(", ")}${concernes.length > 4 ? "…" : ""})` +
      (qte >= 2 ? `<br>${qte} × ${proEscape(ex.name)} : ${fmt(avant)} F → <strong>${fmt(lot)} F</strong>${avant > lot ? ` (économie ${fmt(avant - lot)} F)` : ` <span class="text-neg">(pas moins cher !)</span>`}` : "");
  }
}

function promoValiderForm() {
  const ed = promoState.edition;
  if (!ed) return;
  const err = (m) => { const e = document.getElementById("pf-erreur"); e.textContent = m; e.classList.remove("hidden"); };
  const nom = document.getElementById("pf-nom").value.trim();
  const cible = promoFormLireCible();
  if (cible.type === "nom" && !cible.texte) return err("Indique le mot que doit contenir le nom du produit.");
  if (cible.type === "produits" && !cible.ids.length) return err("Coche au moins un produit.");
  const c = promoConfig();

  if (ed.genre === "promo") {
    const mode = document.getElementById("pf-mode").value;
    const valeur = Number(document.getElementById("pf-valeur").value);
    const debut = document.getElementById("pf-debut").value;
    const fin = document.getElementById("pf-fin").value;
    if (!(valeur > 0)) return err(mode === "pourcent" ? "Indique le pourcentage de réduction." : "Indique le nouveau prix.");
    if (mode === "pourcent" && valeur >= 100) return err("La réduction doit être inférieure à 100 %.");
    if (!debut || !fin) return err("Indique la date de début et la date de fin.");
    if (fin < debut) return err("La date de fin est avant la date de début.");
    const data = { nom: nom || (mode === "pourcent" ? `−${valeur} % ${promoCibleTexte(cible)}` : `Promo ${promoCibleTexte(cible)}`), cible, mode, valeur, debut, fin };
    if (ed.id) Object.assign(c.promos.find((p) => p.id === ed.id), data);
    else c.promos.push({ id: "p-" + Date.now(), actif: true, ...data });
  } else {
    const qte = parseInt(document.getElementById("pf-qte").value, 10);
    const prixLot = Number(document.getElementById("pf-lot").value);
    if (!(qte >= 2)) return err("Le nombre d'articles doit être au moins 2.");
    if (!(prixLot > 0)) return err("Indique le prix pour ce nombre d'articles.");
    const data = { nom: nom || `${qte} pour ${fmt(prixLot)} F`, cible, qte, prixLot, cumulPromo: document.getElementById("pf-cumul").checked };
    if (ed.id) Object.assign(c.regles.find((r) => r.id === ed.id), data);
    else c.regles.push({ id: "r-" + Date.now(), actif: true, ...data });
  }
  promoState.edition = null;
  promoEnregistrer();
}

function promoBasculer(genre, id) {
  const c = promoConfig();
  const x = (genre === "promo" ? c.promos : c.regles).find((o) => o.id === id);
  if (!x) return;
  x.actif = !x.actif;
  promoEnregistrer();
}

async function promoSupprimer(genre, id) {
  const c = promoConfig();
  const liste = genre === "promo" ? c.promos : c.regles;
  const x = liste.find((o) => o.id === id);
  if (!x) return;
  if (!(await requireDeletePassword(`Supprimer ${genre === "promo" ? "la promo" : "la règle"} « ${x.nom} » ?`))) return;
  if (genre === "promo") c.promos = c.promos.filter((o) => o.id !== id);
  else c.regles = c.regles.filter((o) => o.id !== id);
  promoEnregistrer();
}

document.addEventListener("DOMContentLoaded", () => {
  promoConfig();
  renderPromoBandeau();
  fetchPromosFromSheet();
  // promos modifiées sur un autre appareil
  setInterval(() => { if (!document.hidden && promoState.serveur !== "absent") fetchPromosFromSheet(); }, 120000);
});
