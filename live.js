// =====================================================================
// ================== LIVE TIKTOK (onglet « Live 🎥 ») ==================
// =====================================================================
// • Un live = une soirée (lundi → samedi, 19h → 22h), avec une liveuse principale et une assistante
// • « ▶️ Démarrer le live » / « ⏹️ Terminer le live » (likes, objectif 20K, gagnant, parfum offert)
// • Les ventes du live NE sont PAS saisies à la main : ce sont les vraies ventes
//     – en caisse : case « 🎥 Vente du live » (visible seulement pendant un live)
//     – en livraison : source « Live » + choix du live → comptée quand la commande est « Livrée »
//     – un remboursement d'une vente du live est retiré du total du live
// • Primes : par mois, X FCFA par million vendu pendant les lives, partagés principale / assistante
// • Données : feuilles « Lives » et « Live_Reglages » du Google Sheets de la caisse (actions « live_… »)

const LIVE_CACHE_KEY = "bsk_live_cache";
const LIVE_DEFAUTS = {
  salairePrincipale: 70000,
  salaireAssistante: 30000,
  primeParMillion: 50000,
  partPrincipale: 70,      // % de la prime pour la principale (le reste pour l'assistante)
  objectifLikes: 20000
};
const LIVE_REGLAGES_LABELS = {
  salairePrincipale: "Salaire de la principale (FCFA / mois)",
  salaireAssistante: "Salaire de l'assistante (FCFA / mois)",
  primeParMillion: "Prime par million vendu (FCFA, à partager)",
  partPrincipale: "Part de la prime pour la principale (%)",
  objectifLikes: "Objectif de likes pour le tirage au sort"
};

const live = {
  lives: [],
  reglages: {},
  vue: "soir",           // soir | historique | primes
  mois: "",              // AAAA-MM affiché dans Primes & bilan
  statut: "loading",     // loading | ok | offline
  chargement: false
};

// ---------- Connexion (JSONP, même script Google que la caisse) ----------
function liveApi(action, payload) {
  return new Promise((resolve, reject) => {
    const cb = "onLive_" + action + "_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
    const script = document.createElement("script");
    let fini = false;
    const finir = (fn, val) => { if (fini) return; fini = true; clearTimeout(t); delete window[cb]; script.remove(); fn(val); };
    const t = setTimeout(() => finir(reject, new Error("Google Sheets ne répond pas (internet ?)")), 25000);
    window[cb] = (res) => {
      if (res && res.ok) finir(resolve, res.data);
      else if (res && /unknown action/.test(res.error || "")) finir(reject, new Error("Le script Google de la caisse n'a pas encore la partie Live : colle le nouveau Code.gs puis « Nouvelle version »."));
      else finir(reject, new Error((res && res.error) || "Réponse invalide"));
    };
    script.onerror = () => finir(reject, new Error("Google Sheets injoignable. Vérifie internet et le déploiement du script."));
    let url = `${SHEET_URL}?action=live_${encodeURIComponent(action)}&callback=${cb}`;
    if (payload) url += `&payload=${encodeURIComponent(JSON.stringify(payload))}`;
    script.src = url;
    document.body.appendChild(script);
  });
}

function liveLireCache() {
  try {
    const c = JSON.parse(localStorage.getItem(LIVE_CACHE_KEY) || "null");
    if (c && Array.isArray(c.lives)) { live.lives = c.lives; live.reglages = c.reglages || {}; }
  } catch (e) {}
}
function liveEcrireCache() {
  try { localStorage.setItem(LIVE_CACHE_KEY, JSON.stringify({ lives: live.lives, reglages: live.reglages })); } catch (e) {}
}

async function liveCharger(silencieux) {
  if (live.chargement) return;
  live.chargement = true;
  liveEtat("⏳ Mise à jour…");
  try {
    const d = await liveApi("getAll");
    live.lives = (d.lives || []).map((l) => { const x = { ...l }; delete x._ligne; return x; });
    live.reglages = d.reglages || {};
    live.statut = "ok";
    liveEcrireCache();
  } catch (e) {
    live.statut = "offline";
    if (!silencieux) alert("⚠️ " + e.message);
  } finally {
    live.chargement = false;
    liveRafraichirTout();
  }
}

function liveEtat(txt) {
  const el = document.getElementById("live-etat");
  if (!el) return;
  el.innerHTML = txt || (live.statut === "ok" ? `<span class="text-pos">☁️ À jour</span>`
    : live.statut === "offline" ? `<span class="text-neg">⚠️ Hors ligne : dernières données de cet appareil</span>` : "⏳");
}

// ---------- Utilitaires ----------
const liveJs = (s) => proEscape(JSON.stringify(String(s ?? "")));
const liveNum = (v) => Number(v) || 0;
const liveR = (k) => {
  const v = live.reglages[k];
  return v === undefined || v === "" || isNaN(Number(v)) ? LIVE_DEFAUTS[k] : Number(v);
};
const liveParId = (id) => live.lives.find((l) => String(l["ID"]) === String(id));
const liveEnCours = () => live.lives.find((l) => l["Statut"] === "En cours") || null;
const liveTrie = () => [...live.lives].sort((a, b) => String(b["Début"] || b["Date"]).localeCompare(String(a["Début"] || a["Date"])));
const liveHeure = (iso) => { const d = new Date(iso); return isNaN(d.getTime()) ? "" : d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }); };
const liveMaj = (t) => String(t).charAt(0).toUpperCase() + String(t).slice(1);
const liveJour = (ymd) => {
  const d = new Date(String(ymd) + "T12:00:00");
  return isNaN(d.getTime()) ? String(ymd || "") : d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
};
const liveDuree = (debut, fin) => {
  const ms = (fin ? new Date(fin) : new Date()) - new Date(debut);
  if (!(ms > 0)) return "";
  const m = Math.round(ms / 60000);
  return m >= 60 ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}` : `${m} min`;
};
const liveObjectifAtteint = (l) => l["Likes"] !== "" && liveNum(l["Likes"]) >= liveR("objectifLikes");
const liveCommandesDispo = () => (typeof liv !== "undefined" && Array.isArray(liv.commandes)) ? liv.commandes : [];
const liveMontantCommande = (c) => (typeof livMontantBoutique === "function" ? livMontantBoutique(c) : liveNum(c["Sous-total"]));

// Ce qu'a rapporté un live : vraies ventes (caisse + livraisons livrées − remboursements)
function liveStats(id) {
  const ventes = (sales || []).filter((s) => String(s.liveId || "") === String(id));
  const estLivraison = (s) => /^Livraison CMD-/.test(String(s.discountReason || ""));
  const rembourse = (s) => typeof isRefundSale === "function" && isRefundSale(s);
  let ca = 0, cout = 0, caCaisse = 0, caLivraisons = 0, remboursements = 0, nbCaisse = 0, nbLivrees = 0;
  ventes.forEach((s) => {
    const t = liveNum(s.total);
    ca += t;
    if (rembourse(s)) remboursements += -t;
    else if (estLivraison(s)) { caLivraisons += t; nbLivrees++; }
    else { caCaisse += t; nbCaisse++; }
    (s.items || []).forEach((i) => {
      if (PRO_NON_PRODUCT_ITEMS.includes(proKey(i.name))) return;
      cout += liveNum(i.qty) * (getUnitCost(i.name) || 0);
    });
  });
  const commandes = liveCommandesDispo().filter((c) => String(c["Live ID"] || "") === String(id) && !["Annulée", "Retournée"].includes(c["Statut"]));
  const enAttente = commandes.filter((c) => c["Statut"] !== "Livrée");
  return {
    ca, cout, caCaisse, caLivraisons, remboursements, nbCaisse, nbLivrees,
    nbCommandes: commandes.length,
    nbAttente: enAttente.length,
    montantAttente: enAttente.reduce((s, c) => s + liveMontantCommande(c), 0),
    nbVentesLiees: ventes.length
  };
}

// ---------- Utilisé par la caisse (app.js) et les livraisons (livraisons.js) ----------
function liveIdVenteCaisse() {
  const l = liveEnCours();
  return l && document.getElementById("live-caisse")?.checked ? String(l["ID"]) : "";
}
function liveApresVenteCaisse() {
  const cb = document.getElementById("live-caisse");
  if (cb) cb.checked = false;
  liveRendreSiVisible();
}
function liveMajCaisse() {
  const wrap = document.getElementById("live-caisse-wrap");
  if (!wrap) return;
  const l = liveEnCours();
  wrap.classList.toggle("hidden", !l);
  if (!l) { const cb = document.getElementById("live-caisse"); if (cb) cb.checked = false; return; }
  const info = document.getElementById("live-caisse-info");
  if (info) info.textContent = `(${l["ID"]} • ${l["Principale"]}${l["Assistante"] ? " & " + l["Assistante"] : ""})`;
}
function liveParDefautCommande() {
  const l = liveEnCours();
  if (l) return String(l["ID"]);
  const duJour = liveTrie().find((x) => x["Date"] === todayLocalStr());
  return duJour ? String(duJour["ID"]) : "";
}
function liveOptionsCommande(choisi) {
  const L = liveTrie().slice(0, 15);
  if (choisi && !L.some((l) => String(l["ID"]) === String(choisi))) {
    const c = liveParId(choisi);
    L.push(c || { ID: choisi, Date: "", Principale: "" });
  }
  return `<option value="">— Aucun live —</option>` + L.map((l) =>
    `<option value="${proEscape(l["ID"])}" ${String(l["ID"]) === String(choisi) ? "selected" : ""}>${l["Statut"] === "En cours" ? "🔴 EN DIRECT • " : ""}${proEscape(l["ID"])}${l["Date"] ? " • " + proEscape(liveJour(l["Date"])) : ""}${l["Principale"] ? " • " + proEscape(l["Principale"]) : ""}</option>`).join("");
}

// ---------- Navigation ----------
function renderLiveView() {
  liveRendre();
  liveCharger(true);
}
function liveNav(vue) { live.vue = vue; liveRendre(); }
// mise à jour automatique (toutes les 30-60 s) : pas pendant qu'on remplit Primes & bilan (réglages)
function liveRendreSiVisible() {
  const v = document.getElementById("view-live");
  if (!v || v.classList.contains("hidden")) return;
  if (live.vue === "primes") { liveEtat(); liveMajBadge(); return; }
  liveRendre();
}
function liveRafraichirTout() {
  liveMajCaisse();
  liveMajBadge();
  liveRendreSiVisible();
  if (typeof livRemplirLive === "function") livRemplirLive();
}
function liveMajBadge() {
  const btn = document.querySelector(`nav button[onclick="showView('live')"]`);
  if (!btn) return;
  btn.innerHTML = "Live 🎥" + (liveEnCours() ? ` <span class="nav-badge live-direct">EN DIRECT</span>` : "");
}

function liveRendre() {
  liveEtat();
  liveMajBadge();
  if (!document.getElementById("view-live")) return;
  document.querySelectorAll(".live-sub-btn").forEach((b) => b.classList.toggle("active", b.dataset.vue === live.vue));
  ["soir", "historique", "primes"].forEach((v) => document.getElementById("live-" + v)?.classList.toggle("hidden", live.vue !== v));
  if (live.vue === "soir") liveRendreSoir();
  if (live.vue === "historique") liveRendreHistorique();
  if (live.vue === "primes") liveRendrePrimes();
}

const liveCard = (label, value, sub = "") =>
  `<div class="card"><div class="label">${label}</div><div class="value">${value}</div>${sub ? `<div class="sub">${sub}</div>` : ""}</div>`;

// =====================================================================
// LIVE DU SOIR
// =====================================================================
function liveRendreSoir() {
  const box = document.getElementById("live-soir");
  if (!box) return;
  const l = liveEnCours();

  if (l) {
    const st = liveStats(l["ID"]);
    const ancien = l["Date"] !== todayLocalStr();
    box.innerHTML = `
      <div class="live-direct-box">
        <div class="live-direct-titre"><span class="live-point"></span> EN DIRECT • ${proEscape(l["ID"])}</div>
        <div class="liv-mut">Commencé ${ancien ? "le " + proEscape(liveJour(l["Date"])) + " " : ""}à ${liveHeure(l["Début"])} • depuis ${liveDuree(l["Début"])}</div>
        <div class="liv-mut">🎤 ${proEscape(l["Principale"])}${l["Assistante"] ? " • 🤝 " + proEscape(l["Assistante"]) : ""}</div>
        ${ancien ? `<div class="conditions-rappel" style="margin-top:8px;">⚠️ Ce live a commencé un autre jour : pense à le terminer.</div>` : ""}
      </div>
      <div class="dashboard-summary">
        ${liveCard("Commandes prises", fmt(st.nbCommandes), st.nbAttente ? `${st.nbAttente} pas encore livrée(s) : ${fmt(st.montantAttente)} F` : "")}
        ${liveCard("Ventes caisse du live", fmt(st.caCaisse) + " F", `${st.nbCaisse} vente(s)`)}
        ${liveCard("Livraisons livrées", fmt(st.caLivraisons) + " F", `${st.nbLivrees} commande(s)`)}
        ${liveCard("Total encaissé du live", fmt(st.ca) + " F", "compte pour les primes")}
      </div>
      <div class="cash-actions" style="margin-top:12px;">
        <button class="primary-btn" onclick="liveNouvelleCommande()">➕ Commande du live (livraison)</button>
        <button class="secondary-btn" onclick="showView('caisse')">🛒 Vente en caisse</button>
        <button class="danger-btn" onclick="liveOuvrirFin(${liveJs(l["ID"])})">⏹️ Terminer le live</button>
      </div>
      <p class="help-text">🎯 Objectif : <strong>${fmt(liveR("objectifLikes"))} likes</strong> → un parfum tiré au sort. Les likes et le gagnant sont notés en terminant le live.<br>
        En caisse, coche « 🎥 Vente du live » seulement pour un client qui achète grâce au live.</p>`;
    return;
  }

  // pas de live en cours : formulaire pour démarrer (ce qui est déjà tapé est gardé)
  const dernier = liveTrie()[0];
  const tape = (id, defaut) => { const el = document.getElementById(id); return el ? el.value : defaut; };
  const valPrincipale = tape("live-principale", dernier ? dernier["Principale"] : "");
  const valAssistante = tape("live-assistante", dernier ? dernier["Assistante"] : "");
  const focus = document.activeElement && document.activeElement.id;
  const noms = (k) => [...new Set(live.lives.map((x) => x[k]).filter(Boolean))];
  const duJour = live.lives.filter((x) => x["Date"] === todayLocalStr() && x["Statut"] === "Terminé");
  const jourSemaine = new Date().getDay(); // 0 = dimanche
  box.innerHTML = `
    <div class="payment-section">
      <h3 style="margin-top:0;">▶️ Démarrer le live</h3>
      <p class="help-text" style="margin-top:0;">Lundi → samedi, 19h → 22h.${jourSemaine === 0 ? " <strong>Aujourd'hui c'est dimanche : pas de live prévu.</strong>" : ""}</p>
      <div class="form-grid">
        <label>🎤 Liveuse principale *
          <input type="text" id="live-principale" list="live-dl-principale" value="${proEscape(valPrincipale)}" autocomplete="off" />
        </label>
        <label>🤝 Assistante
          <input type="text" id="live-assistante" list="live-dl-assistante" value="${proEscape(valAssistante)}" autocomplete="off" />
        </label>
      </div>
      <datalist id="live-dl-principale">${noms("Principale").map((n) => `<option value="${proEscape(n)}">`).join("")}</datalist>
      <datalist id="live-dl-assistante">${noms("Assistante").map((n) => `<option value="${proEscape(n)}">`).join("")}</datalist>
      <button class="primary-btn" id="live-btn-demarrer" onclick="liveDemarrer()">▶️ Démarrer le live</button>
    </div>
    ${duJour.length ? `<h3>Live${duJour.length > 1 ? "s" : ""} terminé${duJour.length > 1 ? "s" : ""} aujourd'hui</h3>` + duJour.map(liveCarte).join("") : ""}`;
  if (focus === "live-principale" || focus === "live-assistante") document.getElementById(focus)?.focus();
}

async function liveDemarrer() {
  const principale = document.getElementById("live-principale").value.trim().replace(/\s+/g, " ");
  const assistante = document.getElementById("live-assistante").value.trim().replace(/\s+/g, " ");
  if (!principale) return alert("Indique le nom de la liveuse principale.");
  const btn = document.getElementById("live-btn-demarrer");
  btn.disabled = true;
  btn.textContent = "⏳ Démarrage…";
  try {
    const r = await liveApi("demarrer", { jour: todayLocalStr(), debut: new Date().toISOString(), principale, assistante });
    if (r.deja) alert(`Un live est déjà en cours (${r.live["ID"]}, démarré par un autre appareil).`);
    await liveCharger(true);
  } catch (e) {
    alert("⚠️ " + e.message);
    btn.disabled = false;
    btn.textContent = "▶️ Démarrer le live";
  }
}

function liveNouvelleCommande() {
  showView("livraisons");
  livNav("form");
  liv.liveId = liveParDefautCommande();
  livChoisirSource("Live");
}

// =====================================================================
// TERMINER / CORRIGER UN LIVE (likes, gagnant, parfum offert)
// =====================================================================
function liveOuvrirFin(id) {
  const l = liveParId(id);
  if (!l) return;
  const termine = l["Statut"] !== "En cours";
  const dejaOffert = l["Parfum offert"];
  const produitsEnStock = (products || []).filter((p) => !isServiceProduct(p) && (Number(p.stock) || 0) > 0)
    .sort((a, b) => String(a.name).localeCompare(String(b.name), "fr"));
  document.getElementById("live-fin-modal")?.remove();
  const box = document.createElement("div");
  box.id = "live-fin-modal";
  box.className = "modal";
  box.innerHTML = `<div class="modal-content" style="max-width:480px; max-height:94vh; overflow-y:auto;">
    <h3 style="margin-top:0;">${termine ? "✏️ Résultat du live" : "⏹️ Terminer le live"} ${proEscape(l["ID"])}</h3>
    <p class="help-text">${proEscape(liveJour(l["Date"]))} • début ${liveHeure(l["Début"])}${termine && l["Fin"] ? " • fin " + liveHeure(l["Fin"]) : ""}</p>
    <label>🎤 Liveuse principale</label>
    <input type="text" id="lf-principale" value="${proEscape(l["Principale"])}" />
    <label>🤝 Assistante</label>
    <input type="text" id="lf-assistante" value="${proEscape(l["Assistante"])}" />
    <label>❤️ Likes atteints</label>
    <input type="number" id="lf-likes" min="0" inputmode="numeric" value="${proEscape(l["Likes"])}" placeholder="Ex : 21500" />
    <div id="lf-objectif" class="liv-client-info"></div>
    <div id="lf-gagnant-zone">
      <label>🏆 Gagnant du tirage au sort</label>
      <input type="text" id="lf-gagnant" value="${proEscape(l["Gagnant"])}" placeholder="Nom ou pseudo TikTok" />
      <label>📞 Téléphone du gagnant</label>
      <input type="tel" id="lf-tel" inputmode="tel" value="${proEscape(l["Téléphone gagnant"])}" placeholder="77 123 45 67" />
      <label>🎁 Parfum offert</label>
      ${dejaOffert
        ? `<div class="testeur-produit">${proEscape(dejaOffert)} <small>(déjà retiré du stock)</small></div>`
        : `<select id="lf-parfum"><option value="">— Pas encore choisi —</option>${produitsEnStock.map((p) =>
            `<option value="${p.id}">${proEscape(p.name)} (stock ${p.stock})</option>`).join("")}</select>
           <p class="help-text" style="margin:4px 0 0;">Le parfum choisi est retiré du stock (motif « [LIVE] cadeau ») et son coût est compté dans Pro.</p>`}
    </div>
    <label>📝 Note</label>
    <input type="text" id="lf-note" value="${proEscape(l["Note"])}" placeholder="Ex : coupure internet à 20h30" />
    <p id="lf-erreur" class="pro-error hidden"></p>
    <div class="modal-actions">
      <button type="button" class="primary-btn" id="lf-ok" style="margin-top:0;">${termine ? "💾 Enregistrer" : "⏹️ Terminer le live"}</button>
      <button type="button" class="secondary-btn" style="margin-top:0;" onclick="document.getElementById('live-fin-modal').remove()">Annuler</button>
    </div>
  </div>`;
  document.body.appendChild(box);
  const majObjectif = () => {
    const v = document.getElementById("lf-likes").value;
    const el = document.getElementById("lf-objectif");
    if (v === "") { el.className = "liv-client-info hidden"; return; }
    const ok = liveNum(v) >= liveR("objectifLikes");
    el.className = "liv-client-info " + (ok ? "existe" : "nouveau");
    el.innerHTML = ok
      ? `✅ Objectif de ${fmt(liveR("objectifLikes"))} likes atteint : tirage au sort d'un parfum.`
      : `Objectif de ${fmt(liveR("objectifLikes"))} likes pas atteint (il manquait ${fmt(liveR("objectifLikes") - liveNum(v))}).`;
  };
  document.getElementById("lf-likes").addEventListener("input", majObjectif);
  majObjectif();
  document.getElementById("lf-ok").onclick = () => liveValiderFin(id, box);
}

async function liveValiderFin(id, box) {
  const l = liveParId(id);
  if (!l) return;
  const $ = (i) => document.getElementById(i);
  const err = (m) => { $("lf-erreur").textContent = m; $("lf-erreur").classList.remove("hidden"); };
  const likesTxt = $("lf-likes").value.trim();
  const likes = likesTxt === "" ? "" : Math.max(0, Math.round(liveNum(likesTxt)));
  const atteint = likes !== "" && likes >= liveR("objectifLikes");
  const gagnant = $("lf-gagnant").value.trim();
  const tel = $("lf-tel").value.trim();
  const principale = $("lf-principale").value.trim();
  if (!principale) return err("Nom de la liveuse principale obligatoire.");
  const parfumId = $("lf-parfum") ? $("lf-parfum").value : "";
  const parfum = parfumId ? (products || []).find((p) => String(p.id) === String(parfumId)) : null;

  if (l["Statut"] === "En cours" && likes === "" && !confirm("Les likes ne sont pas notés. Terminer quand même ? (tu pourras les ajouter plus tard dans l'historique)")) return;
  if (parfum) {
    if (!stockPret()) return;
    if ((Number(parfum.stock) || 0) < 1) return err(`Plus de stock pour ${parfum.name}.`);
    if (!atteint && !confirm(`L'objectif de ${fmt(liveR("objectifLikes"))} likes n'est pas atteint. Offrir quand même ${parfum.name} ?`)) return;
    if (!gagnant) return err("Indique le nom du gagnant pour le parfum offert.");
  }

  const champs = {
    "Principale": principale,
    "Assistante": $("lf-assistante").value.trim(),
    "Likes": likes,
    "Objectif atteint": likes === "" ? "" : (atteint ? "Oui" : "Non"),
    "Gagnant": gagnant,
    "Téléphone gagnant": tel ? (typeof formatClientPhone === "function" ? formatClientPhone(tel) : tel) : "",
    "Note": $("lf-note").value.trim()
  };
  if (parfum) champs["Parfum offert"] = parfum.name;

  $("lf-ok").disabled = true;
  $("lf-ok").textContent = "⏳ Enregistrement…";
  try {
    await liveApi("terminer", { id, fin: new Date().toISOString(), champs });
  } catch (e) {
    $("lf-ok").disabled = false;
    $("lf-ok").textContent = "Réessayer";
    return err("⚠️ " + e.message);
  }

  // 🎁 parfum offert : retiré du stock (une seule fois)
  if (parfum) {
    const old = Number(parfum.stock) || 0;
    parfum.stock = Math.max(0, old - 1);
    saveProducts(products);
    sendStockToSheet(products);
    const change = {
      date: new Date().toISOString(), productId: parfum.id, productName: parfum.name,
      oldStock: old, newStock: parfum.stock, delta: -1,
      reason: `[LIVE] Cadeau ${id} – gagnant : ${gagnant}`
    };
    logStockChangeToSheet(change);
    if (Array.isArray(stockHistory)) stockHistory.push(change);
    renderProductsForSale();
    if (typeof renderProductsTable === "function") renderProductsTable();
    updateNavBadges();
    refreshProIfVisible();
  }

  box.remove();
  await liveCharger(true);
  if (parfum && tel && confirm(`🎁 Envoyer un message WhatsApp à ${gagnant} pour annoncer son cadeau ?`)) liveWhatsappGagnant(id);
}

function liveMessageGagnant(l) {
  return `Bonjour ${l["Gagnant"]} 🎉\nFélicitations ! Tu as gagné le tirage au sort du live TikTok BSK du ${liveJour(l["Date"])} 🎁\nTon cadeau : ${l["Parfum offert"]}.\nPasse le récupérer à la boutique (ou dis-nous si tu préfères être livré).\nMerci de nous suivre ! 🧡`;
}
function liveWhatsappGagnant(id) {
  const l = liveParId(id);
  if (!l) return;
  const k = typeof clientPhoneKey === "function" ? clientPhoneKey(l["Téléphone gagnant"]) : String(l["Téléphone gagnant"]).replace(/\D/g, "");
  if (k.length < 9) return alert("Numéro du gagnant manquant.");
  window.open(`https://wa.me/221${k.slice(-9)}?text=${encodeURIComponent(liveMessageGagnant(l))}`, "_blank");
}

// =====================================================================
// HISTORIQUE
// =====================================================================
function liveCarte(l) {
  const st = liveStats(l["ID"]);
  const enCours = l["Statut"] === "En cours";
  const id = liveJs(l["ID"]);
  const likes = l["Likes"] === "" ? `<span class="badge warn">likes à noter</span>`
    : `<span class="badge ${liveObjectifAtteint(l) ? "pos" : "neutral"}">❤️ ${fmt(l["Likes"])}${liveObjectifAtteint(l) ? " ✅" : ""}</span>`;
  return `<div class="liv-card ${enCours ? "liv-b-route" : "liv-b-livree"}">
    <div class="liv-top">
      <div>
        <div class="help-text" style="margin:0">${proEscape(l["ID"])} • ${liveHeure(l["Début"])}${l["Fin"] ? " → " + liveHeure(l["Fin"]) : ""}${l["Fin"] ? " (" + liveDuree(l["Début"], l["Fin"]) + ")" : ""}</div>
        <div class="liv-nom">${proEscape(liveMaj(liveJour(l["Date"])))}</div>
        <div class="liv-mut">🎤 ${proEscape(l["Principale"])}${l["Assistante"] ? " • 🤝 " + proEscape(l["Assistante"]) : ""}</div>
        ${l["Gagnant"] ? `<div class="liv-mut">🏆 ${proEscape(l["Gagnant"])}${l["Parfum offert"] ? " • 🎁 " + proEscape(l["Parfum offert"]) : " • 🎁 parfum à choisir"}</div>` : ""}
        ${l["Note"] ? `<div class="liv-mut">📝 ${proEscape(l["Note"])}</div>` : ""}
      </div>
      <div class="liv-prix">${fmt(st.ca)} FCFA
        <div class="liv-mut">${st.nbCommandes} commande(s) • ${st.nbCaisse} vente(s) caisse</div>
        ${st.nbAttente ? `<div class="liv-mut">⏳ ${st.nbAttente} à livrer : ${fmt(st.montantAttente)} F</div>` : ""}
        <div style="margin-top:4px">${enCours ? `<span class="badge liv-st-route">🔴 En direct</span>` : likes}</div>
      </div>
    </div>
    <div class="liv-actions">
      ${enCours ? `<button class="danger-btn small-btn" onclick="liveOuvrirFin(${id})">⏹️ Terminer</button>`
        : `<button class="secondary-btn small-btn" onclick="liveOuvrirFin(${id})">✏️ Likes / gagnant</button>`}
      ${l["Gagnant"] && l["Téléphone gagnant"] ? `<button class="secondary-btn small-btn" onclick="liveWhatsappGagnant(${id})">💬 Gagnant</button>` : ""}
      <button class="small-btn del-row" onclick="liveSupprimer(${id})">🗑️</button>
    </div>
  </div>`;
}

function liveRendreHistorique() {
  const box = document.getElementById("live-historique");
  if (!box) return;
  const L = liveTrie();
  box.innerHTML = L.length ? L.slice(0, 120).map(liveCarte).join("")
    : `<div class="task-empty">Aucun live pour l'instant. Démarre le premier dans « 🎥 Live du soir ».</div>`;
}

async function liveSupprimer(id) {
  const l = liveParId(id);
  if (!l) return;
  const st = liveStats(id);
  if (st.nbVentesLiees || st.nbCommandes) {
    return alert(`Impossible : ${st.nbVentesLiees} vente(s) et ${st.nbCommandes} commande(s) sont rattachées à ce live. Il compte pour les primes.`);
  }
  if (l["Parfum offert"]) return alert("Impossible : un parfum a été offert (retiré du stock) pour ce live.");
  if (!(await requireDeletePassword(`Supprimer le live ${proEscape(id)} du ${proEscape(liveJour(l["Date"]))} ?`, true))) return;
  try {
    await liveApi("supprimer", { id, code: DELETE_PASSWORD });
    await liveCharger(true);
  } catch (e) { alert("⚠️ " + e.message); }
}

// =====================================================================
// PRIMES & BILAN (code obligatoire)
// =====================================================================
function liveDeverrouiller(e) {
  if (e) e.preventDefault();
  const input = document.getElementById("lock-live-input");
  if (input.value === PRO_PASSWORD) {
    sessionStorage.setItem(PRO_UNLOCK_KEY, "1");
    input.value = "";
    document.getElementById("lock-live-error").classList.add("hidden");
    liveRendre();
  } else {
    input.value = "";
    document.getElementById("lock-live-error").classList.remove("hidden");
  }
}

function liveSetMois(v) { if (v) { live.mois = v; liveRendrePrimes(); } }

// Primes d'un mois : par tranche complète d'un million vendu pendant les lives du mois
function liveCalculMois(mois) {
  const lives = live.lives.filter((l) => String(l["Date"]).slice(0, 7) === mois)
    .sort((a, b) => String(a["Date"]).localeCompare(String(b["Date"])));
  const parLive = lives.map((l) => ({ l, st: liveStats(l["ID"]) }));
  const ca = parLive.reduce((s, x) => s + x.st.ca, 0);
  const cout = parLive.reduce((s, x) => s + x.st.cout, 0);
  const attente = parLive.reduce((s, x) => s + x.st.montantAttente, 0);
  const millions = Math.max(0, Math.floor(ca / 1000000));
  const prime = millions * liveR("primeParMillion");
  const part = Math.min(100, Math.max(0, liveR("partPrincipale")));
  const primePrincipale = Math.round((prime * part) / 100);
  const primeAssistante = prime - primePrincipale;
  const cadeaux = lives.filter((l) => l["Parfum offert"]);
  const coutCadeaux = cadeaux.reduce((s, l) => s + (getUnitCost(l["Parfum offert"]) || 0), 0);
  const salaires = lives.length ? liveR("salairePrincipale") + liveR("salaireAssistante") : 0;
  return {
    lives, parLive, ca, cout, attente, millions, prime, primePrincipale, primeAssistante,
    cadeaux, coutCadeaux, salaires,
    resteProchainMillion: (millions + 1) * 1000000 - ca,
    resultat: ca - cout - salaires - prime - coutCadeaux,
    objectifsAtteints: lives.filter(liveObjectifAtteint).length
  };
}

function liveRendrePrimes() {
  const ok = isProUnlocked();
  document.getElementById("lock-live")?.classList.toggle("hidden", ok);
  const box = document.getElementById("live-primes-contenu");
  if (!box) return;
  box.classList.toggle("hidden", !ok);
  if (!ok) return;
  if (!live.mois) live.mois = todayLocalStr().slice(0, 7);
  const r = liveCalculMois(live.mois);
  const [y, m] = live.mois.split("-").map(Number);
  const nomMois = new Date(y, m - 1, 1).toLocaleDateString("fr-FR", { month: "long", year: "numeric" });
  const pct = Math.min(100, ((r.ca % 1000000) / 1000000) * 100);
  const sansCout = [...new Set(r.cadeaux.map((l) => l["Parfum offert"]).filter((n) => getUnitCost(n) === null))];

  box.innerHTML = `
    <div class="dashboard-filters">
      <div>
        <label>Mois : <input type="month" id="live-mois" value="${live.mois}" onchange="liveSetMois(this.value)" /></label>
        <button class="secondary-btn" onclick="liveSetMois(todayLocalStr().slice(0, 7))">Ce mois</button>
        <button class="secondary-btn" onclick="lockPro();liveRendre()">🔒 Verrouiller</button>
      </div>
    </div>

    <h3>💰 Primes de ${proEscape(nomMois)}</h3>
    <div class="dashboard-summary">
      ${liveCard("Ventes des lives", fmt(r.ca) + " FCFA", `${r.lives.length} live(s)${r.attente ? ` • + ${fmt(r.attente)} F à livrer` : ""}`)}
      ${liveCard("Millions atteints", fmt(r.millions), `${fmt(liveR("primeParMillion"))} F par million`)}
      ${liveCard("Prime totale", fmt(r.prime) + " FCFA")}
      ${liveCard("🎤 Principale", fmt(liveR("salairePrincipale") + r.primePrincipale) + " F", `salaire ${fmt(liveR("salairePrincipale"))} + prime ${fmt(r.primePrincipale)}`)}
      ${liveCard("🤝 Assistante", fmt(liveR("salaireAssistante") + r.primeAssistante) + " F", `salaire ${fmt(liveR("salaireAssistante"))} + prime ${fmt(r.primeAssistante)}`)}
    </div>
    <div class="breakeven">
      <div class="breakeven-head"><strong>Vers le prochain million</strong><span>${fmt(r.ca % 1000000)} / 1 000 000 F</span></div>
      <div class="breakeven-bar"><div class="breakeven-fill ${pct >= 100 ? "reached" : ""}" style="width:${pct}%"></div></div>
      <p class="help-text">Encore <strong>${fmt(r.resteProchainMillion)} FCFA</strong> de ventes du live pour la prochaine prime de ${fmt(liveR("primeParMillion"))} F.
        Seules les ventes <strong>encaissées</strong> comptent (commandes livrées, ventes caisse cochées « live », moins les remboursements). Les primes repartent de zéro chaque mois.</p>
    </div>

    <h3>📈 Le live est-il rentable ?</h3>
    <div class="dashboard-summary">
      ${liveCard("Marge sur les ventes", fmt(r.ca - r.cout) + " F", "ventes − coût des produits (onglet Pro)")}
      ${liveCard("Salaires", fmt(r.salaires) + " F")}
      ${liveCard("Primes", fmt(r.prime) + " F")}
      ${liveCard("🎁 Parfums offerts", fmt(r.cadeaux.length), `coût ${fmt(r.coutCadeaux)} F • objectif atteint ${r.objectifsAtteints}/${r.lives.length}`)}
      <div class="card pro-net ${r.resultat >= 0 ? "pos" : "neg"}"><div class="label">Ce que rapporte le live</div><div class="value">${fmt(r.resultat)} FCFA</div><div class="sub">marge − salaires − primes − cadeaux</div></div>
    </div>
    ${sansCout.length ? `<p class="help-text">⚠️ Coût de revient manquant (compté 0) : ${sansCout.map(proEscape).join(", ")}. À remplir dans Pro → Résultat.</p>` : ""}
    <p class="help-text">Les salaires et primes des liveuses ne sont pas déduits automatiquement du résultat de Pro : ajoute « Liveuses » dans les charges fixes de Pro si ce n'est pas déjà dans « Salaires ». Le coût des parfums offerts, lui, est déjà compté dans Pro.</p>

    <h3>Détail par live</h3>
    <table class="cards-mobile">
      <thead><tr><th>Date</th><th>Équipe</th><th>Likes</th><th>Gagnant</th><th>Commandes</th><th>Ventes</th><th>À livrer</th></tr></thead>
      <tbody>${r.parLive.length ? r.parLive.map(({ l, st }) => `<tr>
        <td data-label="Date">${proEscape(liveMaj(liveJour(l["Date"])))}<br><small class="help-text">${proEscape(l["ID"])}</small></td>
        <td data-label="Équipe">${proEscape(l["Principale"])}${l["Assistante"] ? "<br><small>" + proEscape(l["Assistante"]) + "</small>" : ""}</td>
        <td data-label="Likes">${l["Likes"] === "" ? "—" : fmt(l["Likes"]) + (liveObjectifAtteint(l) ? " ✅" : "")}</td>
        <td data-label="Gagnant">${proEscape(l["Gagnant"] || "—")}${l["Parfum offert"] ? "<br><small>🎁 " + proEscape(l["Parfum offert"]) + "</small>" : ""}</td>
        <td data-label="Commandes">${st.nbCommandes}</td>
        <td data-label="Ventes"><strong>${fmt(st.ca)} F</strong>${st.remboursements ? `<br><small class="text-neg">dont −${fmt(st.remboursements)} remb.</small>` : ""}</td>
        <td data-label="À livrer">${st.montantAttente ? fmt(st.montantAttente) + " F" : "—"}</td>
      </tr>`).join("") : `<tr><td colspan="7">Aucun live ce mois-ci.</td></tr>`}</tbody>
    </table>

    <details class="payment-section" style="margin-top:16px;">
      <summary style="cursor:pointer; font-weight:600;">⚙️ Réglages (salaires, prime, objectif)</summary>
      <div class="form-grid" style="margin-top:10px;">
        ${Object.keys(LIVE_DEFAUTS).map((k) => `<label>${LIVE_REGLAGES_LABELS[k]}
          <input type="number" min="0" id="live-reg-${k}" value="${liveR(k)}" inputmode="numeric" /></label>`).join("")}
      </div>
      <button class="primary-btn" onclick="liveEnregistrerReglages()">💾 Enregistrer les réglages</button>
      <p class="help-text">Enregistrés dans Google Sheets : les mêmes sur tous les appareils.</p>
    </details>`;
}

async function liveEnregistrerReglages() {
  const valeurs = {};
  for (const k of Object.keys(LIVE_DEFAUTS)) {
    const v = document.getElementById("live-reg-" + k).value;
    if (v === "" || isNaN(Number(v)) || Number(v) < 0) return alert(`Valeur invalide : ${LIVE_REGLAGES_LABELS[k]}`);
    valeurs[k] = Number(v);
  }
  if (valeurs.partPrincipale > 100) return alert("La part de la principale ne peut pas dépasser 100 %.");
  try {
    live.reglages = await liveApi("reglages", { code: PRO_PASSWORD, valeurs });
    liveEcrireCache();
    liveRendre();
    alert("✅ Réglages enregistrés.");
  } catch (e) { alert("⚠️ " + e.message); }
}

// ---------- Démarrage ----------
document.addEventListener("DOMContentLoaded", () => {
  liveLireCache();
  liveMajCaisse();
  liveMajBadge();
  liveCharger(true);
  // un live démarré sur un téléphone apparaît dans la caisse en moins d'une minute
  setInterval(() => { if (!document.hidden) liveCharger(true); }, 60000);
  // les ventes (rechargées toutes les 30 s) mettent à jour les chiffres affichés
  setInterval(liveRendreSiVisible, 30000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) liveCharger(true); });
});
