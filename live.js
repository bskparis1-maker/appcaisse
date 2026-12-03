// =====================================================================
// ================== LIVE TIKTOK (onglet « Live 🎥 ») ==================
// =====================================================================
// • Un live = une soirée (lundi → samedi, 19h → 22h), avec une liveuse principale et une assistante
// • « ▶️ Démarrer le live » / « ⏹️ Terminer le live » (likes, un gagnant par palier de 20K, parfums offerts)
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
  objectifLikes: "Palier de likes pour un tirage au sort (20 000 = un gagnant à 20K, 40K, 60K…)"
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
// live du jour ouvert (un live d'un autre jour resté « En cours » est ignoré, puis fermé automatiquement)
const liveEnCours = () => live.lives.find((l) => l["Statut"] === "En cours" && l["Date"] === todayLocalStr()) || null;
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

// ✅ 02/12 : toute commande de source « Live » compte pour les liveuses, même sans live démarré.
// Elle va dans son live si on l'a choisi, sinon dans « hors live » (comptée dans le mois de la livraison).
const LIVE_HORS = "HORS-LIVE";
// ✅ 03/12 : exception décidée par la patronne : les ventes live depuis le 28/11 comptent pour décembre 2026
// (mois : premier jour compté). Pour un autre mois exceptionnel, ajouter une ligne ici ET dans equipe-live.html.
const LIVE_MOIS_EXCEPTIONS = { "2026-12": "2026-11-28" };
// mois (AAAA-MM) auquel compte un jour (AAAA-MM-JJ) pour les primes
function liveMoisDe(ymd) {
  const j = String(ymd || "").slice(0, 10);
  for (const [mois, debut] of Object.entries(LIVE_MOIS_EXCEPTIONS)) {
    if (j >= debut && j < mois + "-01") return mois;
  }
  return j.slice(0, 7);
}
function liveYmd(iso) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return String(iso || "").slice(0, 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
// index reconstruit à chaque calcul (rapide) : jamais de données périmées
let liveIndex = null;
function liveIndexer(neuf) {
  if (neuf || !liveIndex) {
    liveIndex = {
      cmd: new Map(liveCommandesDispo().map((c) => [String(c["ID"]), c])),
      venteParDate: new Map((sales || []).map((v) => [String(v.date), v]))
    };
  }
  return liveIndex;
}
// live auquel compte une vente : case « vente du live », commande « Live » (avec ou sans live), ou remboursement de l'une d'elles
function liveIdDeVente(s, profondeur) {
  if (s.liveId) return String(s.liveId);
  const raison = String(s.discountReason || "");
  const m = /^Livraison (CMD-[\w-]+)/.exec(raison);
  if (m) {
    const c = liveIndexer().cmd.get(m[1]);
    if (c && c["Source"] === "Live") return String(c["Live ID"] || "") || LIVE_HORS;
    return "";
  }
  if (!profondeur && typeof isRefundSale === "function" && isRefundSale(s)) {
    const r = /\[ref:([^\]]+)\]\s*$/.exec(raison);
    const orig = r && liveIndexer().venteParDate.get(r[1]);
    if (orig) return liveIdDeVente(orig, 1);
  }
  return "";
}
const liveCommandeDuLive = (c, id) => c["Source"] === "Live" && (String(c["Live ID"] || "") || LIVE_HORS) === String(id);

// Ce qu'a rapporté un live : vraies ventes (caisse + livraisons livrées − remboursements)
// mois (AAAA-MM) : seulement pour « hors live », compté au mois de la vente / de la commande
function liveStats(id, mois) {
  liveIndexer(true);
  const dansMois = (iso) => !mois || liveMoisDe(liveYmd(iso)) === mois;
  const ventes = (sales || []).filter((s) => liveIdDeVente(s) === String(id) && dansMois(s.date));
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
  const commandes = liveCommandesDispo().filter((c) => (liveCommandeDuLive(c, id) || String(c["Live ID"] || "") === String(id)) &&
    !["Annulée", "Retournée"].includes(c["Statut"]) &&
    (!mois || liveMoisDe(String(c["Statut"] === "Livrée" && c["Livrée le"] ? c["Livrée le"] : c["Créée le"])) === mois));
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
  return `<option value="">— Aucun live choisi (compte quand même pour les liveuses) —</option>` + L.map((l) =>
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
  btn.innerHTML = "Live 🎥" + (liveEnCours() ? ` <span class="nav-badge live-direct">AUJOURD'HUI</span>` : "");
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
  // ✅ 03/12 : plus de bouton « Démarrer » : le live du jour se crée tout seul au premier enregistrement,
  // à la première commande, au premier gagnant ou à la première vente en caisse
  const auj = todayLocalStr();
  const l = liveDuJour();
  const dernier = liveTrie()[0];
  const tape = (id, defaut) => { const el = document.getElementById(id); return el && el.dataset.live === String(l ? l["ID"] : "") ? el.value : defaut; };
  const valPrincipale = tape("live-principale", l ? l["Principale"] : (dernier ? dernier["Principale"] : ""));
  const valAssistante = tape("live-assistante", l ? l["Assistante"] : (dernier ? dernier["Assistante"] : ""));
  const valLikes = tape("live-likes", l ? l["Likes"] : "");
  const focus = document.activeElement && document.activeElement.id;
  const noms = (k) => [...new Set(live.lives.map((x) => x[k]).filter(Boolean))];
  const dl = String(l ? l["ID"] : "");
  const st = l ? liveStats(l["ID"]) : null;
  const dimanche = new Date().getDay() === 0;
  box.innerHTML = `
    <div class="payment-section">
      <h3 style="margin-top:0;">🎥 Live du ${proEscape(liveJour(auj))}${l ? ` <small class="help-text">• ${proEscape(l["ID"])}</small>` : ""}</h3>
      ${dimanche ? `<p class="help-text" style="margin-top:0;"><strong>Aujourd'hui c'est dimanche : pas de live prévu.</strong></p>` : ""}
      <div class="form-grid">
        <label>🎤 Liveuse principale *
          <input type="text" id="live-principale" data-live="${proEscape(dl)}" list="live-dl-principale" value="${proEscape(valPrincipale)}" autocomplete="off" />
        </label>
        <label>🤝 Assistante
          <input type="text" id="live-assistante" data-live="${proEscape(dl)}" list="live-dl-assistante" value="${proEscape(valAssistante)}" autocomplete="off" />
        </label>
        <label>❤️ Likes
          <input type="number" id="live-likes" data-live="${proEscape(dl)}" min="0" inputmode="numeric" value="${proEscape(valLikes)}" placeholder="Ex : 43000" />
        </label>
      </div>
      <datalist id="live-dl-principale">${noms("Principale").map((n) => `<option value="${proEscape(n)}">`).join("")}</datalist>
      <datalist id="live-dl-assistante">${noms("Assistante").map((n) => `<option value="${proEscape(n)}">`).join("")}</datalist>
      <div class="cash-actions" style="margin-top:8px;">
        <button class="primary-btn" id="live-btn-enreg" onclick="liveEnregistrerSoir()">💾 Enregistrer</button>
        <button class="primary-btn" onclick="liveAction('commande')">➕ Commande du live</button>
        <button class="primary-btn" onclick="liveAction('gagnant')">🏆 Gagnant</button>
        <button class="secondary-btn" onclick="liveAction('caisse')">🛒 Vente en caisse</button>
      </div>
      <p class="help-text">🎯 Un parfum tiré au sort à chaque palier de <strong>${fmt(liveR("objectifLikes"))} likes</strong>. Rien à démarrer ni à terminer : remplis les noms, puis utilise les boutons. Les likes et les gagnants peuvent être complétés à tout moment.<br>
        En caisse, coche « 🎥 Vente du live » seulement pour un client qui achète grâce au live (la case est visible toute la journée du live).</p>
    </div>
    ${l ? `<div class="dashboard-summary">
        ${liveCard("Commandes prises", fmt(st.nbCommandes), st.nbAttente ? `${st.nbAttente} pas encore livrée(s) : ${fmt(st.montantAttente)} F` : "")}
        ${liveCard("Ventes caisse du live", fmt(st.caCaisse) + " F", `${st.nbCaisse} vente(s)`)}
        ${liveCard("Livraisons livrées", fmt(st.caLivraisons) + " F", `${st.nbLivrees} commande(s)`)}
        ${liveCard("Total encaissé du live", fmt(st.ca) + " F", "compte pour les primes")}
      </div>
      ${liveBlocGagnantsEnDirect(l)}` : `<p class="help-text">Le live du jour sera créé automatiquement dès que tu enregistres ou que tu utilises un bouton.</p>`}`;
  if (["live-principale", "live-assistante", "live-likes"].includes(focus)) document.getElementById(focus)?.focus();
}

// live du jour (celui « En cours » d'aujourd'hui en priorité)
function liveDuJour() {
  const auj = todayLocalStr();
  return live.lives.find((x) => x["Date"] === auj && x["Statut"] === "En cours") || liveTrie().find((x) => x["Date"] === auj) || null;
}

// crée le live du jour s'il n'existe pas encore (et ferme un live d'un autre jour resté ouvert)
let liveCreation = null;
async function liveAssurerDuJour() {
  const $ = (i) => document.getElementById(i);
  const principale = ($("live-principale")?.value || "").trim().replace(/\s+/g, " ");
  const assistante = ($("live-assistante")?.value || "").trim().replace(/\s+/g, " ");
  let l = liveDuJour();
  if (l) return l;
  if (!principale) { alert("Indique le nom de la liveuse principale."); $("live-principale")?.focus(); return null; }
  if (liveCreation) return liveCreation;
  liveCreation = (async () => {
    const auj = todayLocalStr();
    for (const vieux of live.lives.filter((x) => x["Statut"] === "En cours" && x["Date"] !== auj)) {
      await liveApi("terminer", { id: vieux["ID"], fin: new Date(vieux["Date"] + "T22:00:00").toISOString() });
      vieux["Statut"] = "Terminé";
    }
    const r = await liveApi("demarrer", { jour: auj, debut: new Date().toISOString(), principale, assistante });
    const nouveau = r.live;
    if (nouveau && !liveParId(nouveau["ID"])) live.lives.push(nouveau);
    liveEcrireCache();
    liveRafraichirTout();
    liveCharger(true);
    return liveParId(nouveau["ID"]) || nouveau;
  })();
  try { return await liveCreation; }
  catch (e) { alert("⚠️ " + e.message); return null; }
  finally { liveCreation = null; }
}

// 💾 noms + likes du live du jour
async function liveEnregistrerSoir() {
  const btn = document.getElementById("live-btn-enreg");
  const $ = (i) => document.getElementById(i);
  const champs = {
    Principale: $("live-principale").value.trim().replace(/\s+/g, " "),
    Assistante: $("live-assistante").value.trim().replace(/\s+/g, " "),
    Likes: $("live-likes").value.trim()
  };
  if (!champs.Principale) return alert("Indique le nom de la liveuse principale.");
  if (btn) { btn.disabled = true; btn.textContent = "⏳ Enregistrement…"; }
  try {
    const l = await liveAssurerDuJour();
    if (!l) return;
    await liveApi("terminer", { id: l["ID"], champs, garderOuvert: true });
    Object.assign(l, champs);
    liveEcrireCache();
    await liveCharger(true);
    alert("✅ Live du jour enregistré." + (liveNbPaliers(champs.Likes) > liveGagnants(l).length ? "\n\n🏆 Un palier de likes est atteint : note le gagnant avec « 🏆 Gagnant »." : ""));
  } catch (e) {
    alert("⚠️ " + e.message);
  } finally {
    const b = document.getElementById("live-btn-enreg");
    if (b) { b.disabled = false; b.textContent = "💾 Enregistrer"; }
  }
}

// boutons du live du soir : le live du jour est créé si besoin, puis on ouvre la bonne fenêtre
async function liveAction(quoi) {
  const l = await liveAssurerDuJour();
  if (!l) return;
  if (quoi === "commande") liveNouvelleCommande();
  else if (quoi === "gagnant") liveOuvrirFin(l["ID"], true);
  else if (quoi === "caisse") {
    showView("caisse");
    liveMajCaisse();
    const cb = document.getElementById("live-caisse");
    if (cb) cb.checked = true;
  }
}

// gagnants déjà notés pendant le live en cours
function liveBlocGagnantsEnDirect(l) {
  const G = liveGagnants(l);
  const nb = liveNbPaliers(l["Likes"]);
  const id = liveJs(l["ID"]);
  if (!G.length && l["Likes"] === "") return "";
  return `<div class="payment-section" style="margin-top:12px;">
    <h3 style="margin:0 0 6px;">🏆 Gagnants de ce live${l["Likes"] !== "" ? ` <small class="help-text">• ❤️ ${fmt(l["Likes"])} likes notés${nb ? ` (${nb} palier${nb > 1 ? "s" : ""})` : ""}</small>` : ""}</h3>
    ${G.length ? G.map((g, i) => `<div class="testeur-ligne">🏆 <strong>${proEscape(g.nom)}</strong>${g.palier ? ` <small>(${fmt(g.palier)} likes)</small>` : ""} • ${g.parfum ? "🎁 " + proEscape(g.parfum) : "🎁 parfum à choisir"}
        ${g.tel ? `<button class="secondary-btn small-btn" onclick="liveWhatsappGagnant(${id}, ${i})">💬</button>` : ""}</div>`).join("")
      : `<div class="help-text">Aucun gagnant noté pour l'instant.</div>`}
  </div>`;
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
// TERMINER / CORRIGER UN LIVE (likes, gagnants, parfums offerts)
// =====================================================================
// Plusieurs gagnants possibles : un tirage à chaque palier de likes (20K, 40K, 60K…).
// Colonne « Gagnants » (JSON) : [{ palier, nom, tel, parfum, productId, le }]
// Les anciennes colonnes « Gagnant » / « Parfum offert » restent remplies (lecture facile dans Sheets).
function liveGagnants(l) {
  let L = [];
  try { L = JSON.parse(l["Gagnants"] || "[]"); } catch (e) { L = []; }
  if (!Array.isArray(L)) L = [];
  // live enregistré avant les gagnants multiples
  if (!L.length && (l["Gagnant"] || l["Parfum offert"])) {
    L = [{ palier: liveR("objectifLikes"), nom: l["Gagnant"] || "", tel: l["Téléphone gagnant"] || "", parfum: l["Parfum offert"] || "", productId: "" }];
  }
  return L;
}
const liveNbPaliers = (likes) => likes === "" || likes == null ? 0 : Math.floor(liveNum(likes) / liveR("objectifLikes"));
const livePalierTexte = (p) => p ? `palier ${fmt(p)} likes` : "gagnant en plus";

// pendant = true : noter un gagnant PENDANT le live (le live continue)
function liveOuvrirFin(id, pendant = false) {
  const l = liveParId(id);
  if (!l) return;
  const termine = l["Statut"] !== "En cours";
  if (termine) pendant = false;
  document.getElementById("live-fin-modal")?.remove();
  const box = document.createElement("div");
  box.id = "live-fin-modal";
  box.className = "modal";
  box.innerHTML = `<div class="modal-content" style="max-width:560px; max-height:94vh; overflow-y:auto;">
    <h3 style="margin-top:0;">${pendant ? "🏆 Gagnants du live" : termine ? "✏️ Résultat du live" : "⏹️ Terminer le live"} ${proEscape(l["ID"])}</h3>
    ${pendant ? `<p class="liv-client-info existe" style="margin:0 0 6px;">🔴 Le live continue : tu peux noter les likes du moment et le gagnant tout de suite. Tu pourras en ajouter d'autres plus tard.</p>` : ""}
    <p class="help-text">${proEscape(liveJour(l["Date"]))} • début ${liveHeure(l["Début"])}${termine && l["Fin"] ? " • fin " + liveHeure(l["Fin"]) : ""}</p>
    <label>🎤 Liveuse principale</label>
    <input type="text" id="lf-principale" value="${proEscape(l["Principale"])}" />
    <label>🤝 Assistante</label>
    <input type="text" id="lf-assistante" value="${proEscape(l["Assistante"])}" />
    <label>❤️ ${pendant ? "Likes en ce moment" : "Likes atteints"}</label>
    <input type="number" id="lf-likes" min="0" inputmode="numeric" value="${proEscape(l["Likes"])}" placeholder="Ex : 43000" />
    <div id="lf-objectif" class="liv-client-info"></div>
    <div class="liv-qui-titre" style="margin-top:12px;">🏆 Gagnants (un tirage par palier de ${fmt(liveR("objectifLikes"))} likes)</div>
    <div id="lf-gagnants"></div>
    <button type="button" class="secondary-btn small-btn" onclick="liveAjouterLigneGagnant()">➕ Ajouter un gagnant</button>
    <p class="help-text" style="margin:4px 0 0;">Chaque parfum choisi est retiré du stock (motif « [LIVE] cadeau ») et son coût est compté dans Pro. Un parfum déjà donné ne peut plus être changé.</p>
    <label>📝 Note</label>
    <input type="text" id="lf-note" value="${proEscape(l["Note"])}" placeholder="Ex : coupure internet à 20h30" />
    <p id="lf-erreur" class="pro-error hidden"></p>
    <div class="modal-actions">
      <button type="button" class="primary-btn" id="lf-ok" style="margin-top:0;">${pendant ? "💾 Enregistrer (le live continue)" : termine ? "💾 Enregistrer" : "⏹️ Terminer le live"}</button>
      <button type="button" class="secondary-btn" style="margin-top:0;" onclick="document.getElementById('live-fin-modal').remove()">Annuler</button>
    </div>
  </div>`;
  document.body.appendChild(box);
  // gagnants déjà enregistrés
  liveGagnants(l).forEach((g) => liveAjouterLigneGagnant(g));
  const majObjectif = () => {
    const v = document.getElementById("lf-likes").value;
    const el = document.getElementById("lf-objectif");
    const n = liveNbPaliers(v);
    // une ligne par palier atteint (sans jamais retirer une ligne remplie)
    const lignes = () => [...document.querySelectorAll("#lf-gagnants .live-gagnant")];
    const paliersPris = lignes().map((d) => Number(d.dataset.palier)).filter(Boolean);
    for (let i = 1; i <= n; i++) {
      const p = i * liveR("objectifLikes");
      if (!paliersPris.includes(p)) liveAjouterLigneGagnant({ palier: p });
    }
    lignes().forEach((d) => {
      const vide = !d.dataset.donne && !d.querySelector(".lg-nom").value.trim() && !d.querySelector(".lg-parfum")?.value;
      if (vide && Number(d.dataset.palier) > n * liveR("objectifLikes")) d.remove();
    });
    if (v === "") { el.className = "liv-client-info hidden"; return; }
    const prochain = (n + 1) * liveR("objectifLikes");
    el.className = "liv-client-info " + (n ? "existe" : "nouveau");
    el.innerHTML = n
      ? `✅ ${n} palier${n > 1 ? "s" : ""} atteint${n > 1 ? "s" : ""} : <strong>${n} tirage${n > 1 ? "s" : ""} au sort</strong>. Prochain palier : ${fmt(prochain)} likes.`
      : `Objectif de ${fmt(liveR("objectifLikes"))} likes pas atteint (il manquait ${fmt(liveR("objectifLikes") - liveNum(v))}).`;
  };
  document.getElementById("lf-likes").addEventListener("input", majObjectif);
  majObjectif();
  document.getElementById("lf-ok").onclick = () => liveValiderFin(id, box, pendant);
}

function liveAjouterLigneGagnant(g = {}) {
  const box = document.getElementById("lf-gagnants");
  if (!box) return;
  const donne = !!g.parfum;
  const produitsEnStock = (products || []).filter((p) => !isServiceProduct(p) && (Number(p.stock) || 0) > 0)
    .sort((a, b) => String(a.name).localeCompare(String(b.name), "fr"));
  const d = document.createElement("div");
  d.className = "live-gagnant";
  d.dataset.palier = g.palier || "";
  if (donne) d.dataset.donne = "1";
  d.innerHTML = `
    <div class="live-gagnant-titre">🏆 ${livePalierTexte(g.palier)}
      ${!donne ? `<button type="button" class="small-btn del-row" onclick="this.closest('.live-gagnant').remove()" title="Retirer">✕</button>` : ""}</div>
    <div class="live-gagnant-champs">
      <input type="text" class="lg-nom" value="${proEscape(g.nom || "")}" placeholder="Nom ou pseudo TikTok" />
      <input type="tel" class="lg-tel" inputmode="tel" value="${proEscape(g.tel || "")}" placeholder="Téléphone" />
      ${donne
        ? `<div class="testeur-produit">🎁 ${proEscape(g.parfum)} <small>(déjà retiré du stock)</small></div>`
        : `<select class="lg-parfum"><option value="">🎁 Parfum : pas encore choisi</option>${produitsEnStock.map((p) =>
            `<option value="${p.id}">${proEscape(p.name)} (stock ${p.stock})</option>`).join("")}</select>`}
    </div>`;
  d.dataset.parfum = g.parfum || "";
  d.dataset.productId = g.productId || "";
  d.dataset.le = g.le || "";
  box.appendChild(d);
}

async function liveValiderFin(id, box, pendant = false) {
  const l = liveParId(id);
  if (!l) return;
  const $ = (i) => document.getElementById(i);
  const err = (m) => { $("lf-erreur").textContent = m; $("lf-erreur").classList.remove("hidden"); };
  const likesTxt = $("lf-likes").value.trim();
  const likes = likesTxt === "" ? "" : Math.max(0, Math.round(liveNum(likesTxt)));
  const nbPaliers = liveNbPaliers(likes);
  const principale = $("lf-principale").value.trim();
  if (!principale) return err("Nom de la liveuse principale obligatoire.");

  // lecture des gagnants
  const nouveauxCadeaux = [];
  const gagnants = [];
  for (const d of document.querySelectorAll("#lf-gagnants .live-gagnant")) {
    const nom = d.querySelector(".lg-nom").value.trim();
    const telBrut = d.querySelector(".lg-tel").value.trim();
    const tel = telBrut ? (typeof formatClientPhone === "function" ? formatClientPhone(telBrut) : telBrut) : "";
    const sel = d.querySelector(".lg-parfum");
    const produit = sel && sel.value ? (products || []).find((p) => String(p.id) === String(sel.value)) : null;
    const palier = Number(d.dataset.palier) || 0;
    if (!nom && !produit && !d.dataset.donne) continue; // ligne vide : ignorée
    if (!nom) return err(`Indique le nom du gagnant (${livePalierTexte(palier)}).`);
    const g = { palier, nom, tel, parfum: d.dataset.parfum || "", productId: d.dataset.productId || "", le: d.dataset.le || "" };
    if (produit) {
      g.parfum = produit.name;
      g.productId = produit.id;
      g.le = new Date().toISOString();
      nouveauxCadeaux.push({ produit, g });
    }
    gagnants.push(g);
  }

  if (!pendant && l["Statut"] === "En cours" && likes === "" && !confirm("Les likes ne sont pas notés. Terminer quand même ? (tu pourras les ajouter plus tard dans l'historique)")) return;
  if (nouveauxCadeaux.length) {
    if (!stockPret()) return;
    // stock suffisant, même si le même parfum est donné à plusieurs gagnants
    const besoin = {};
    nouveauxCadeaux.forEach(({ produit }) => { besoin[produit.id] = (besoin[produit.id] || 0) + 1; });
    for (const pid of Object.keys(besoin)) {
      const p = products.find((x) => String(x.id) === pid);
      if ((Number(p.stock) || 0) < besoin[pid]) return err(`Pas assez de stock pour ${p.name} (reste ${p.stock}, demandé ${besoin[pid]}).`);
    }
    const totalCadeaux = gagnants.filter((g) => g.parfum).length;
    if (totalCadeaux > nbPaliers && !confirm(`${totalCadeaux} parfum(s) offert(s) pour ${nbPaliers} palier(s) atteint(s) (${fmt(liveR("objectifLikes"))} likes chacun). Continuer quand même ?`)) return;
    if (!confirm(`Retirer du stock :\n${nouveauxCadeaux.map(({ produit, g }) => `• ${produit.name} → ${g.nom}`).join("\n")}`)) return;
  }

  const avecParfum = gagnants.filter((g) => g.parfum);
  const champs = {
    "Principale": principale,
    "Assistante": $("lf-assistante").value.trim(),
    "Likes": likes,
    "Objectif atteint": likes === "" ? "" : (nbPaliers ? `Oui (${nbPaliers} palier${nbPaliers > 1 ? "s" : ""})` : "Non"),
    "Gagnants": JSON.stringify(gagnants),
    // colonnes lisibles dans Google Sheets
    "Gagnant": gagnants.map((g) => g.nom).join(", "),
    "Téléphone gagnant": gagnants.map((g) => g.tel).filter(Boolean).join(", "),
    "Parfum offert": avecParfum.map((g) => g.parfum).join(", "),
    "Note": $("lf-note").value.trim()
  };

  $("lf-ok").disabled = true;
  $("lf-ok").textContent = "⏳ Enregistrement…";
  try {
    await liveApi("terminer", { id, fin: new Date().toISOString(), champs, garderOuvert: pendant });
  } catch (e) {
    $("lf-ok").disabled = false;
    $("lf-ok").textContent = "Réessayer";
    return err("⚠️ " + e.message);
  }

  // 🎁 parfums offerts : retirés du stock (une seule fois chacun)
  if (nouveauxCadeaux.length) {
    nouveauxCadeaux.forEach(({ produit, g }) => {
      const old = Number(produit.stock) || 0;
      produit.stock = Math.max(0, old - 1);
      const change = {
        date: new Date().toISOString(), productId: produit.id, productName: produit.name,
        oldStock: old, newStock: produit.stock, delta: -1,
        reason: `[LIVE] Cadeau ${id} (${livePalierTexte(g.palier)}) – gagnant : ${g.nom}`
      };
      logStockChangeToSheet(change);
      if (Array.isArray(stockHistory)) stockHistory.push(change);
    });
    saveProducts(products);
    sendStockToSheet(products);
    renderProductsForSale();
    if (typeof renderProductsTable === "function") renderProductsTable();
    updateNavBadges();
    refreshProIfVisible();
  }

  box.remove();
  await liveCharger(true);
  const aPrevenir = nouveauxCadeaux.filter(({ g }) => g.tel);
  if (pendant) {
    if (aPrevenir.length) alert(`🎁 Enregistré. Pour prévenir le gagnant sur WhatsApp, touche « 💬 » à côté de son nom dans « Live du soir ».`);
  } else if (aPrevenir.length) {
    alert(`🎁 ${aPrevenir.length} gagnant(s) à prévenir : utilise les boutons « 💬 » dans l'historique du live pour leur envoyer le message WhatsApp.`);
    liveNav("historique");
  }
}

function liveMessageGagnant(l, g) {
  return `Bonjour ${g.nom} 🎉\nFélicitations ! Tu as gagné le tirage au sort du live TikTok BSK du ${liveJour(l["Date"])}${g.palier ? ` (palier ${fmt(g.palier)} likes)` : ""} 🎁\nTon cadeau : ${g.parfum || "un parfum BSK"}.\nPasse le récupérer à la boutique (ou dis-nous si tu préfères être livré).\nMerci de nous suivre ! 🧡`;
}
function liveWhatsappGagnant(id, index) {
  const l = liveParId(id);
  const g = l && liveGagnants(l)[index];
  if (!g) return;
  const k = String(g.tel || "").replace(/\D/g, "");
  if (k.length < 9) return alert("Numéro du gagnant manquant.");
  window.open(`https://wa.me/221${k.slice(-9)}?text=${encodeURIComponent(liveMessageGagnant(l, g))}`, "_blank");
}

// =====================================================================
// HISTORIQUE
// =====================================================================
function liveCarte(l) {
  const st = liveStats(l["ID"]);
  const enCours = l["Statut"] === "En cours";
  const id = liveJs(l["ID"]);
  const nb = liveNbPaliers(l["Likes"]);
  const gagnants = liveGagnants(l);
  const likes = l["Likes"] === "" ? `<span class="badge warn">likes à noter</span>`
    : `<span class="badge ${nb ? "pos" : "neutral"}">❤️ ${fmt(l["Likes"])}${nb ? ` ✅ ×${nb}` : ""}</span>`;
  const manquants = Math.max(0, nb - gagnants.filter((g) => g.parfum).length);
  return `<div class="liv-card ${enCours ? "liv-b-route" : "liv-b-livree"}">
    <div class="liv-top">
      <div>
        <div class="help-text" style="margin:0">${proEscape(l["ID"])} • ${liveHeure(l["Début"])}${l["Fin"] ? " → " + liveHeure(l["Fin"]) : ""}${l["Fin"] ? " (" + liveDuree(l["Début"], l["Fin"]) + ")" : ""}</div>
        <div class="liv-nom">${proEscape(liveMaj(liveJour(l["Date"])))}</div>
        <div class="liv-mut">🎤 ${proEscape(l["Principale"])}${l["Assistante"] ? " • 🤝 " + proEscape(l["Assistante"]) : ""}</div>
        ${gagnants.map((g, i) => `<div class="liv-mut">🏆 ${proEscape(g.nom)}${g.palier ? ` <small>(${fmt(g.palier)})</small>` : ""} • ${g.parfum ? "🎁 " + proEscape(g.parfum) : "🎁 parfum à choisir"}
          ${g.tel ? `<button class="secondary-btn small-btn" onclick="liveWhatsappGagnant(${id}, ${i})">💬</button>` : ""}</div>`).join("")}
        ${!enCours && manquants ? `<div class="liv-mut text-neg">⚠️ ${manquants} parfum(s) encore à attribuer</div>` : ""}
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
        : `<button class="secondary-btn small-btn" onclick="liveOuvrirFin(${id})">✏️ Likes / gagnants</button>`}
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
  if (liveGagnants(l).some((g) => g.parfum)) return alert("Impossible : des parfums ont été offerts (retirés du stock) pour ce live.");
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
  const lives = live.lives.filter((l) => liveMoisDe(l["Date"]) === mois)
    .sort((a, b) => String(a["Date"]).localeCompare(String(b["Date"])));
  const parLive = lives.map((l) => ({ l, st: liveStats(l["ID"]) }));
  // ✅ commandes « Live » prises sans live démarré : comptent aussi pour les primes du mois
  const stHors = liveStats(LIVE_HORS, mois);
  if (stHors.nbVentesLiees || stHors.nbCommandes) {
    parLive.push({ l: { ID: LIVE_HORS, Date: mois + "-01", Principale: "", Assistante: "", Likes: "", Statut: "" }, st: stHors, hors: true });
  }
  const ca = parLive.reduce((s, x) => s + x.st.ca, 0);
  const cout = parLive.reduce((s, x) => s + x.st.cout, 0);
  const attente = parLive.reduce((s, x) => s + x.st.montantAttente, 0);
  const millions = Math.max(0, Math.floor(ca / 1000000));
  const prime = millions * liveR("primeParMillion");
  const part = Math.min(100, Math.max(0, liveR("partPrincipale")));
  const primePrincipale = Math.round((prime * part) / 100);
  const primeAssistante = prime - primePrincipale;
  const cadeaux = lives.flatMap((l) => liveGagnants(l).filter((g) => g.parfum));
  const coutCadeaux = cadeaux.reduce((s, g) => s + (getUnitCost(g.parfum) || 0), 0);
  const salaires = lives.length ? liveR("salairePrincipale") + liveR("salaireAssistante") : 0;
  return {
    lives, parLive, ca, cout, attente, millions, prime, primePrincipale, primeAssistante,
    cadeaux, coutCadeaux, salaires,
    resteProchainMillion: (millions + 1) * 1000000 - ca,
    resultat: ca - cout - salaires - prime - coutCadeaux,
    paliers: lives.reduce((s, l) => s + liveNbPaliers(l["Likes"]), 0)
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
  const sansCout = [...new Set(r.cadeaux.map((g) => g.parfum).filter((n) => getUnitCost(n) === null))];

  box.innerHTML = `
    <div class="dashboard-filters">
      <div>
        <label>Mois : <input type="month" id="live-mois" value="${live.mois}" onchange="liveSetMois(this.value)" /></label>
        <button class="secondary-btn" onclick="liveSetMois(todayLocalStr().slice(0, 7))">Ce mois</button>
        <button class="secondary-btn" onclick="lockPro();liveRendre()">🔒 Verrouiller</button>
      </div>
    </div>

    <h3>💰 Primes de ${proEscape(nomMois)}</h3>
    ${LIVE_MOIS_EXCEPTIONS[live.mois] ? `<p class="conditions-rappel">📌 Exceptionnellement, ce mois compte aussi les lives et ventes live depuis le ${proEscape(new Date(LIVE_MOIS_EXCEPTIONS[live.mois] + "T12:00:00").toLocaleDateString("fr-FR", { day: "numeric", month: "long" }))}.</p>` : ""}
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
        Seules les ventes <strong>encaissées</strong> comptent (commandes de source « Live » livrées, même sans live démarré, ventes caisse cochées « live », moins les remboursements). Les primes repartent de zéro chaque mois.</p>
    </div>

    <h3>📈 Le live est-il rentable ?</h3>
    <div class="dashboard-summary">
      ${liveCard("Marge sur les ventes", fmt(r.ca - r.cout) + " F", "ventes − coût des produits (onglet Pro)")}
      ${liveCard("Salaires", fmt(r.salaires) + " F")}
      ${liveCard("Primes", fmt(r.prime) + " F")}
      ${liveCard("🎁 Parfums offerts", fmt(r.cadeaux.length), `coût ${fmt(r.coutCadeaux)} F • ${r.paliers} palier(s) atteint(s)`)}
      <div class="card pro-net ${r.resultat >= 0 ? "pos" : "neg"}"><div class="label">Ce que rapporte le live</div><div class="value">${fmt(r.resultat)} FCFA</div><div class="sub">marge − salaires − primes − cadeaux</div></div>
    </div>
    ${sansCout.length ? `<p class="help-text">⚠️ Coût de revient manquant (compté 0) : ${sansCout.map(proEscape).join(", ")}. À remplir dans Pro → Résultat.</p>` : ""}
    <p class="help-text">Les salaires et primes des liveuses ne sont pas déduits automatiquement du résultat de Pro : ajoute « Liveuses » dans les charges fixes de Pro si ce n'est pas déjà dans « Salaires ». Le coût des parfums offerts, lui, est déjà compté dans Pro.</p>

    <h3>Détail par live</h3>
    <table class="cards-mobile">
      <thead><tr><th>Date</th><th>Équipe</th><th>Likes</th><th>Gagnants</th><th>Commandes</th><th>Ventes</th><th>À livrer</th></tr></thead>
      <tbody>${r.parLive.length ? r.parLive.map(({ l, st, hors }) => hors ? `<tr>
        <td data-label="Date"><strong>📦 Commandes « Live » sans live choisi</strong><br><small class="help-text">tout le mois</small></td>
        <td data-label="Équipe">—</td><td data-label="Likes">—</td><td data-label="Gagnants">—</td>
        <td data-label="Commandes">${st.nbCommandes}</td>
        <td data-label="Ventes"><strong>${fmt(st.ca)} F</strong>${st.remboursements ? `<br><small class="text-neg">dont −${fmt(st.remboursements)} remb.</small>` : ""}</td>
        <td data-label="À livrer">${st.montantAttente ? fmt(st.montantAttente) + " F" : "—"}</td>
      </tr>` : `<tr>
        <td data-label="Date">${proEscape(liveMaj(liveJour(l["Date"])))}<br><small class="help-text">${proEscape(l["ID"])}</small></td>
        <td data-label="Équipe">${proEscape(l["Principale"])}${l["Assistante"] ? "<br><small>" + proEscape(l["Assistante"]) + "</small>" : ""}</td>
        <td data-label="Likes">${l["Likes"] === "" ? "—" : fmt(l["Likes"]) + (liveNbPaliers(l["Likes"]) ? ` ✅ ×${liveNbPaliers(l["Likes"])}` : "")}</td>
        <td data-label="Gagnants">${liveGagnants(l).map((g) => `${proEscape(g.nom)}${g.parfum ? "<br><small>🎁 " + proEscape(g.parfum) + "</small>" : ""}`).join("<br>") || "—"}</td>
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
    </details>

    <details class="payment-section" style="margin-top:12px;" ${live.reglages.codePrincipaleDefini || live.reglages.codeAssistanteDefini ? "" : "open"}>
      <summary style="cursor:pointer; font-weight:600;">🔗 Page de l'équipe live (code personnel pour chacune)</summary>
      <p class="help-text">Chaque liveuse ouvre ce lien sur son téléphone et entre <strong>son code</strong> : elle voit les ventes des lives, les paliers, les gagnants et <strong>uniquement sa propre paie</strong>. Aucune action possible sur la caisse, pas de marge ni de coûts.</p>
      <div class="live-lien-equipe">
        <input type="text" readonly id="live-lien-equipe" value="${proEscape(liveLienEquipe())}" onclick="this.select()" />
        <button class="secondary-btn small-btn" onclick="liveCopierLienEquipe()">📋 Copier</button>
      </div>
      <div class="form-grid" style="margin-top:10px;">
        <label>🎤 Code de la principale ${live.reglages.codePrincipaleDefini ? `<span class="badge pos">✅ défini</span>` : `<span class="badge warn">pas encore défini</span>`}
          <input type="text" id="live-code-principale" inputmode="numeric" maxlength="12" autocomplete="off" placeholder="${live.reglages.codePrincipaleDefini ? "laisser vide pour garder l'actuel" : "ex : 4 chiffres"}" /></label>
        <label>🤝 Code de l'assistante ${live.reglages.codeAssistanteDefini ? `<span class="badge pos">✅ défini</span>` : `<span class="badge warn">pas encore défini</span>`}
          <input type="text" id="live-code-assistante" inputmode="numeric" maxlength="12" autocomplete="off" placeholder="${live.reglages.codeAssistanteDefini ? "laisser vide pour garder l'actuel" : "ex : 4 chiffres"}" /></label>
      </div>
      <button class="primary-btn" onclick="liveEnregistrerCodes()">💾 Enregistrer les codes</button>
      <p class="help-text">Au moins 4 caractères, un code différent pour chacune (et différent de 0507). Pour retirer l'accès à quelqu'un, donne-lui simplement un nouveau code.</p>
    </details>`;
}

// ---------- Page de l'équipe live (equipe-live.html) ----------
function liveLienEquipe() {
  return new URL("equipe-live.html", window.location.href).href.split("#")[0];
}
function liveCopierLienEquipe() {
  const lien = liveLienEquipe();
  const fini = () => alert("✅ Lien copié :\n" + lien + "\n\nEnvoie-le à l'équipe avec le code personnel de chacune.");
  if (navigator.clipboard?.writeText) navigator.clipboard.writeText(lien).then(fini).catch(() => prompt("Copie ce lien :", lien));
  else prompt("Copie ce lien :", lien);
}
async function liveEnregistrerCodes() {
  const cP = document.getElementById("live-code-principale").value.trim();
  const cA = document.getElementById("live-code-assistante").value.trim();
  if (!cP && !cA) return alert("Tape au moins un code.");
  for (const c of [cP, cA].filter(Boolean)) {
    if (c.length < 4) return alert("Un code doit avoir au moins 4 caractères.");
    if (c === PRO_PASSWORD) return alert("Choisis un code différent du code de la caisse (0507).");
  }
  if (cP && cA && cP === cA) return alert("La principale et l'assistante doivent avoir des codes différents.");
  const valeurs = {};
  if (cP) valeurs.codePrincipale = cP;
  if (cA) valeurs.codeAssistante = cA;
  try {
    live.reglages = await liveApi("reglages", { code: PRO_PASSWORD, valeurs });
    liveEcrireCache();
    liveRendre();
    alert("✅ Code(s) enregistré(s).\n\n" + (cP ? `🎤 Principale : ${cP}\n` : "") + (cA ? `🤝 Assistante : ${cA}\n` : "") + "\nNote-les : ils ne seront plus affichés.");
  } catch (e) { alert("⚠️ " + e.message); }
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
